// Cloudflare Pages Function: POST /api/join
// Saves a waitlist sign-up into the D1 database bound as WAITLIST.

const ROLES = ['Parent', 'Grandparent', 'Other relative or friend', 'Teacher or carer'];
const INTERESTS = ['whatsapp', 'books', 'gifts'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export async function onRequestPost({ request, env }) {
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

export const onRequest = () => json({ error: 'method not allowed' }, 405);
