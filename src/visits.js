// Daily visitor counts for the admin overview. No cookies and nothing stored per person:
// each page view is counted, and a visitor is told apart only by a hash of their IP and
// browser that is salted per day and deleted after two days. Only the daily totals stay.

import { ensureSchema } from './db.js';
import { sha256 } from './util.js';

const BOT = /bot|crawl|spider|slurp|preview|fetch|monitor|curl|wget|python|headless|lighthouse/i;

export function countVisit(request, env, ctx, url) {
  if (!env.DB || request.method !== 'GET') return;
  const p = url.pathname;
  if (p.startsWith('/admin') || p.startsWith('/app')) return; // count the public site only
  const dest = request.headers.get('sec-fetch-dest');
  const isPage = dest ? dest === 'document' : (request.headers.get('accept') || '').includes('text/html');
  if (!isPage) return;
  if (p !== '/' && /\.[a-z0-9]+$/i.test(p) && !p.endsWith('.html')) return;
  const ua = request.headers.get('user-agent') || '';
  if (!ua || BOT.test(ua)) return;
  ctx.waitUntil(record(request, env, ua, adSource(url)).catch(() => {}));
}

const tag = (v) => String(v || '').toLowerCase().trim().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

// The ad or tagged link a visit came from: utm_source, or fbclid/gclid when there are no tags.
function adSource(url) {
  const p = url.searchParams;
  const source = tag(p.get('utm_source')) || (p.has('fbclid') ? 'facebook' : p.has('gclid') ? 'google' : '');
  if (!source) return null;
  return { source, campaign: tag(p.get('utm_campaign')), content: tag(p.get('utm_content')) };
}

async function record(request, env, ua, src) {
  await ensureSchema(env.DB);
  const day = new Date().toISOString().slice(0, 10);
  const ip = request.headers.get('cf-connecting-ip') || '';
  const salt = env.AUTH_SECRET || env.ADMIN_PASSWORD || 'visits';
  const hash = (await sha256(`${day}|${salt}|${ip}|${ua}`)).slice(0, 32);
  const seen = await env.DB.prepare('INSERT OR IGNORE INTO visit_hashes (day, hash) VALUES (?1, ?2)')
    .bind(day, hash).run();
  const isNew = seen.meta && seen.meta.changes > 0 ? 1 : 0;
  await env.DB.prepare(
    `INSERT INTO visits_daily (day, visitors, views) VALUES (?1, ?2, 1)
     ON CONFLICT(day) DO UPDATE SET visitors = visitors + ?2, views = views + 1`
  ).bind(day, isNew).run();
  // Country only, from Cloudflare (XX is unknown, T1 is Tor).
  const country = request.cf && request.cf.country;
  if (country && /^[A-Z]{2}$/.test(country) && country !== 'XX' && country !== 'T1') {
    await env.DB.prepare(
      `INSERT INTO visits_country (day, country, visitors, views) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT(day, country) DO UPDATE SET visitors = visitors + ?3, views = views + 1`
    ).bind(day, country, isNew).run();
  }
  if (src) {
    // A visitor counts once per day for each ad they arrive from.
    const once = await env.DB.prepare('INSERT OR IGNORE INTO visit_hashes (day, hash) VALUES (?1, ?2)')
      .bind(day, `${hash}|${src.source}|${src.campaign}|${src.content}`).run();
    const fresh = once.meta && once.meta.changes > 0 ? 1 : 0;
    await env.DB.prepare(
      `INSERT INTO visits_source (day, source, campaign, content, visitors, views) VALUES (?1, ?2, ?3, ?4, ?5, 1)
       ON CONFLICT(day, source, campaign, content) DO UPDATE SET visitors = visitors + ?5, views = views + 1`
    ).bind(day, src.source, src.campaign, src.content, fresh).run();
  }
}

// Visitors and sign-ups for each ad or tagged link over the last `days` days.
export async function sourceStats(env, days = 30) {
  const from = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
  const [v, a] = await Promise.all([
    env.DB.prepare(
      `SELECT source, campaign, content, SUM(visitors) AS visitors FROM visits_source
       WHERE day >= ?1 GROUP BY source, campaign, content`
    ).bind(from).all(),
    env.DB.prepare(
      `SELECT COALESCE(source, '') AS source, COALESCE(campaign, '') AS campaign, COALESCE(content, '') AS content,
         COUNT(*) AS signups FROM accounts WHERE created_at >= ?1 GROUP BY 1, 2, 3`
    ).bind(from).all(),
  ]);
  const rows = new Map();
  const row = (r) => {
    const k = `${r.source}|${r.campaign}|${r.content}`;
    if (!rows.has(k)) rows.set(k, { source: r.source, campaign: r.campaign, content: r.content, visitors: 0, signups: 0 });
    return rows.get(k);
  };
  for (const r of v.results) row(r).visitors += r.visitors;
  for (const r of a.results) row(r).signups += r.signups;
  return [...rows.values()].sort((x, y) => y.signups - x.signups || y.visitors - x.visitors);
}

export async function visitStats(env, days = 30) {
  const from = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    'SELECT day, visitors, views FROM visits_daily WHERE day >= ?1 ORDER BY day DESC'
  ).bind(from).all();
  return results;
}

export async function countryStats(env, days = 30) {
  const from = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT country, SUM(visitors) AS visitors, SUM(views) AS views FROM visits_country
     WHERE day >= ?1 GROUP BY country ORDER BY visitors DESC, views DESC`
  ).bind(from).all();
  return results;
}

export async function cleanupVisits(env) {
  const keep = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  await env.DB.prepare('DELETE FROM visit_hashes WHERE day < ?1').bind(keep).run();
}
