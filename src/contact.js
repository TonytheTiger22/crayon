// POST /api/contact: the contact form on /contact. Each message is stored in the WAITLIST
// database (table `messages`) and emailed to ADMIN_EMAIL, or to hello@crayonsonthewall.com
// when that secret is not set. If the email fails the message is still kept, so nothing is lost:
// Cloudflare dashboard → D1 → crayons-waitlist → Console: SELECT * FROM messages ORDER BY created_at DESC;

import { sendEmail } from './email.js';
import { json, EMAIL_RE, normEmail, readJson } from './util.js';

const TOPICS = {
  question: 'A question',
  bespoke: 'Bespoke work',
  account: 'Help with my account',
  press: 'Press or partnership',
  other: 'Something else',
};

const SCHEMA = `CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL,
  topic TEXT NOT NULL, message TEXT NOT NULL, source TEXT, country TEXT, created_at TEXT NOT NULL)`;

// One line of free text: control characters out, trimmed, capped.
const line = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
// The message keeps its line breaks.
const body = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);

export async function contact(request, env) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!env.WAITLIST) return json({ error: 'not available in this preview' }, 503);
  if (env.LOGIN_LIMITER) {
    const { success } = await env.LOGIN_LIMITER.limit({ key: `contact:${request.headers.get('cf-connecting-ip') || 'local'}` });
    if (!success) return json({ error: 'too many messages' }, 429);
  }
  const d = await readJson(request);
  if (!d) return json({ error: 'bad request' }, 400);
  // Honeypot: real visitors never fill this hidden field.
  if (d.company) return json({ ok: true });

  const name = line(d.name, 80);
  const email = normEmail(d.email);
  const topic = TOPICS[d.topic] ? d.topic : 'other';
  const message = body(d.message, 4000);
  const source = line(d.source, 40) || null;
  const country = (request.cf && request.cf.country) || null;
  if (!name) return json({ error: 'name needed' }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: 'invalid email' }, 400);
  if (message.length < 5) return json({ error: 'message needed' }, 400);

  const created = new Date().toISOString();
  await env.WAITLIST.prepare(SCHEMA).run();
  await env.WAITLIST.prepare(
    'INSERT INTO messages (name, email, topic, message, source, country, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)'
  ).bind(name, email, topic, message, source, country, created).run();

  const to = EMAIL_RE.test(normEmail(env.ADMIN_EMAIL)) ? normEmail(env.ADMIN_EMAIL) : 'hello@crayonsonthewall.com';
  try {
    await sendEmail(env, {
      to,
      subject: `Contact form: ${TOPICS[topic]} from ${name}`,
      text: `${TOPICS[topic]}\n\nFrom: ${name} <${email}>\nCountry: ${country || 'unknown'}${source ? `\nCame from: ${source}` : ''}\nSent: ${created}\n\n${message}\n\nReply to ${email} to answer.`,
    });
  } catch { /* kept in the messages table */ }
  return json({ ok: true });
}
