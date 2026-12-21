// Cloudflare Worker: serves the static site from ./public, handles
// POST /api/join (waitlist sign-ups, D1 database WAITLIST), and runs the archive API
// under /api/* (src/api.js) for the dashboard at /app/.

import { api } from './api.js';
import { ensureSchema } from './db.js';
import { cleanup } from './auth.js';
import { countVisit, cleanupVisits } from './visits.js';

const ROLES = ['Parent', 'Grandparent', 'Other relative or friend', 'Teacher or carer'];
const INTERESTS = ['whatsapp', 'books', 'gifts'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const SCHEMA = `CREATE TABLE IF NOT EXISTS signups (
  email TEXT PRIMARY KEY, name TEXT, role TEXT, country TEXT,
  interests TEXT, source TEXT, created_at TEXT NOT NULL)`;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function join(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: 'bad request' }, 400); }

  // Honeypot: real visitors never fill this hidden field.
  if (d.company) return json({ ok: true });

  const email = String(d.email || '').trim().toLowerCase().slice(0, 254);
  if (!EMAIL.test(email)) return json({ error: 'invalid email' }, 400);

  const name = String(d.name || '').trim().slice(0, 80) || null;
  const role = ROLES.includes(d.role) ? d.role : null;
  const country = String(d.country || '').trim().slice(0, 40) || null;
  const interests = Array.isArray(d.interests) ? d.interests.filter(i => INTERESTS.includes(i)).join(',') : '';
  const source = d.source === 'join' ? 'join' : 'hero';

  // Creates the table on first use, so no manual database setup is needed.
  await env.WAITLIST.prepare(SCHEMA).run();
  // A repeat sign-up adds any new details but keeps the first sign-up time.
  await env.WAITLIST.prepare(
    `INSERT INTO signups (email, name, role, country, interests, source, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(email) DO UPDATE SET
       name = COALESCE(excluded.name, name),
       role = COALESCE(excluded.role, role),
       country = COALESCE(excluded.country, country),
       interests = CASE WHEN excluded.interests <> '' THEN excluded.interests ELSE interests END`
  ).bind(email, name, role, country, interests, source, new Date().toISOString()).run();

  return json({ ok: true });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // Always use https (phones show "Not secure" on plain http). Local dev stays on http.
    if (url.protocol === 'http:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    // One address for search engines: www.crayonsonthewall.com → crayonsonthewall.com.
    if (url.hostname === 'www.crayonsonthewall.com') {
      url.hostname = 'crayonsonthewall.com';
      return Response.redirect(url.toString(), 301);
    }
    countVisit(request, env, ctx, url);
    if (url.pathname === '/api/join') {
      if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
      if (!env.WAITLIST) return json({ error: 'not available in this preview' }, 503);
      return join(request, env);
    }
    // The visitor's country, so the landing page can show local prices.
    if (url.pathname === '/api/geo') {
      return json({ country: (request.cf && request.cf.country) || null });
    }
    if (url.pathname.startsWith('/api/')) return api(request, env, url);
    return env.ASSETS.fetch(request);
  },

  // Daily clean-up of expired login codes and sessions (cron trigger in wrangler.jsonc).
  async scheduled(event, env) {
    if (!env.DB) return;
    await ensureSchema(env.DB);
    await cleanup(env);
    await cleanupVisits(env);
  },
};
