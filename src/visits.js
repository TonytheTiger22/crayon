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
  ctx.waitUntil(record(request, env, ua).catch(() => {}));
}

async function record(request, env, ua) {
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
