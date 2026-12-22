// Email sign-in with one-time codes, sessions, and email changes.
//
// Flow: POST /api/auth/request {email} -> a 6-digit code is emailed.
//       POST /api/auth/verify {email, code}   -> session cookie.
// The code is stored only as a keyed hash, expires after 10 minutes, allows 5 tries,
// and only works in the browser that asked for it (the __Host-cotw_l cookie).

import {
  json, error, now, addDays, addMinutes, newId, newToken, sha256, hmac, safeEqual,
  getCookie, cookie, EMAIL_RE, normEmail, readJson, deviceLabel, cleanSource,
} from './util.js';
import { sendEmail } from './email.js';
import { sendWelcome } from './welcome.js';

export const SESSION_COOKIE = '__Host-cotw_s';
export const LOGIN_COOKIE = '__Host-cotw_l';
const SESSION_DAYS = 30;
export const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const MAX_CODES_PER_15_MIN = 3;

// Key for hashing emails and codes. Uses the AUTH_SECRET secret when it is 32+ characters;
// otherwise a random key is made once and kept in the database, so sign-in works with no setup.
let cachedKey = null;
async function secret(env) {
  if (env.AUTH_SECRET && env.AUTH_SECRET.length >= 32) return env.AUTH_SECRET;
  if (cachedKey) return cachedKey;
  const fresh = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES ('auth_key', ?1, ?2)`)
    .bind(fresh, now()).run();
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'auth_key'`).first();
  cachedKey = row.value;
  return cachedKey;
}
const emailHash = async (env, email) => hmac(await secret(env), `email:${email}`);
const codeHash = async (env, id, code) => hmac(await secret(env), `code:${id}:${code}`);

const sixDigits = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0');

// Per-IP limit using the Workers rate-limiting binding, when it is configured.
async function ipAllowed(request, env) {
  if (!env.LOGIN_LIMITER) return true;
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const { success } = await env.LOGIN_LIMITER.limit({ key: ip });
  return success;
}

export async function issueCode(env, { email, purpose, accountId = null, newEmail = null }) {
  const eh = await emailHash(env, email);
  const since = new Date(Date.now() - 15 * 6e4).toISOString();
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM login_codes WHERE email_hash = ?1 AND created_at > ?2'
  ).bind(eh, since).first();
  if (recent.n >= MAX_CODES_PER_15_MIN) return { limited: true };

  const id = newId();
  const code = sixDigits();
  const binding = newToken();
  await env.DB.prepare(
    `INSERT INTO login_codes (id, email_hash, purpose, account_id, new_email, code_hash, binding_hash, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
  ).bind(id, eh, purpose, accountId, newEmail, await codeHash(env, id, code), await sha256(binding),
    now(), addMinutes(CODE_MINUTES)).run();
  return { code, binding };
}

// Finds the newest live code for this email and browser, and checks the typed code.
export async function checkCode(env, request, email, purpose, typed) {
  const binding = getCookie(request, LOGIN_COOKIE);
  if (!binding) return { error: 'This code was requested in another browser. Ask for a new code here.' };
  const eh = await emailHash(env, email);
  const row = await env.DB.prepare(
    `SELECT * FROM login_codes WHERE email_hash = ?1 AND purpose = ?2 AND binding_hash = ?3 AND expires_at > ?4
     ORDER BY created_at DESC LIMIT 1`
  ).bind(eh, purpose, await sha256(binding), now()).first();
  if (!row) return { error: 'That code has expired. Ask for a new one.' };
  if (row.attempts >= MAX_ATTEMPTS) return { error: 'Too many wrong tries. Ask for a new code.' };

  const ok = safeEqual(await codeHash(env, row.id, String(typed || '').replace(/\D/g, '')), row.code_hash);
  if (!ok) {
    await env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?1').bind(row.id).run();
    const left = MAX_ATTEMPTS - row.attempts - 1;
    return { error: left > 0 ? `That code isn't right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong tries. Ask for a new code.' };
  }
  await env.DB.prepare('DELETE FROM login_codes WHERE email_hash = ?1').bind(eh).run();
  return { row };
}

export const codeEmail = (code, intro) => `${intro}

Your code is: ${code}

It works for ${CODE_MINUTES} minutes, in the browser where you asked for it.
If you didn't ask for this, you can ignore this email.

Crayons on the Wall
https://crayonsonthewall.com`;

const loginHtml = (link, code) => `<!doctype html><html><body style="margin:0;background:#fdf8f4;font-family:Helvetica,Arial,sans-serif;color:#2e2a3d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#ffffff;border-radius:18px;padding:32px">
<tr><td style="font-size:22px;font-weight:bold;padding-bottom:8px">Your collection is ready</td></tr>
<tr><td style="font-size:16px;color:#5e5873;padding-bottom:24px">Tap the button to sign in. No password needed.</td></tr>
<tr><td align="center" style="padding-bottom:24px"><a href="${link}" style="display:inline-block;background:#c94f6d;color:#ffffff;text-decoration:none;font-size:18px;font-weight:bold;padding:16px 32px;border-radius:999px">Open my collection</a></td></tr>
<tr><td style="font-size:15px;color:#5e5873;padding-bottom:6px">Or type this code:</td></tr>
<tr><td style="font-size:30px;font-weight:bold;letter-spacing:6px;padding-bottom:24px">${code}</td></tr>
<tr><td style="font-size:13px;color:#8a8499">Both work for ${CODE_MINUTES} minutes. If you didn't ask for this, you can ignore this email.<br><br>Crayons on the Wall · crayonsonthewall.com</td></tr>
</table></td></tr></table></body></html>`;

// Signs in with the one-tap link from the sign-in email.
export async function verifyLink(request, env, exec) {
  const d = await readJson(request);
  const token = String((d && d.token) || '');
  if (!/^[0-9a-f]{64}$/.test(token)) return error(400, 'This sign-in link is not valid. Ask for a new one.');
  if (!(await ipAllowed(request, env))) return error(429, 'Too many tries. Please wait a minute.');
  const row = await env.DB.prepare('SELECT email, expires_at, source FROM login_links WHERE token_hash = ?1')
    .bind(await sha256(token)).first();
  if (!row) return error(400, 'This sign-in link was already used or is not valid. Ask for a new one.');
  await env.DB.prepare('DELETE FROM login_links WHERE email = ?1').bind(row.email).run();
  if (row.expires_at < now()) return error(400, 'This sign-in link has expired. Ask for a new one.');
  await env.DB.prepare('DELETE FROM login_codes WHERE email_hash = ?1').bind(await emailHash(env, row.email)).run();
  let src = null;
  try { src = cleanSource(JSON.parse(row.source || 'null')); } catch { /* no source */ }
  return startSession(request, env, row.email, {}, src, exec);
}

// Signs the browser in as this email, creating the account on first sign-in.
// src (from cleanSource) records where a new account came from; existing accounts keep theirs.
// exec is passed only when the email address was proven (code or link): a new account then gets the
// welcome email, sent after the reply so signing in never waits for it.
async function startSession(request, env, email, extra = {}, src = null, exec = null) {
  let account = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?1').bind(email).first();
  if (!account) {
    account = { id: newId() };
    await env.DB.prepare(
      `INSERT INTO accounts (id, email, plan, created_at, source, medium, campaign, content)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
    ).bind(account.id, email, 'free', now(), src && src.source, src && src.medium, src && src.campaign, src && src.content).run();
    if (exec) exec.waitUntil(sendWelcome(env, email));
  }

  const token = newToken();
  await env.DB.prepare(
    `INSERT INTO sessions (id, token_hash, account_id, device, created_at, last_seen_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)`
  ).bind(newId(), await sha256(token), account.id, deviceLabel(request.headers.get('user-agent') || ''),
    now(), addDays(SESSION_DAYS)).run();

  const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' });
  headers.append('set-cookie', cookie(SESSION_COOKIE, token, SESSION_DAYS * 86400));
  headers.append('set-cookie', cookie(LOGIN_COOKIE, '', 0));
  return new Response(JSON.stringify({ ok: true, ...extra }), { headers });
}

// EMAIL_CODES "off" (wrangler.jsonc): no code, the email alone signs in. Set it to "on" to bring codes back.
const codesOn = (env) => String(env.EMAIL_CODES || 'on').toLowerCase() !== 'off';

// Pages the emailed link may open after signing in, such as "make/card"; anything else opens the collection.
const cleanNext = (next) => (/^(make(\/[a-z]{1,20})?|patterns)$/.test(String(next || '')) ? next : '');

export async function requestCode(request, env) {
  const d = await readJson(request);
  if (!d) return error(400, 'bad request');
  const email = normEmail(d.email);
  if (!EMAIL_RE.test(email)) return error(400, 'Please enter a valid email address.');
  if (!(await ipAllowed(request, env))) return error(429, 'Too many tries. Please wait a minute.');
  const src = cleanSource(d.source);
  if (!codesOn(env)) return startSession(request, env, email, { signed_in: true }, src);

  const issued = await issueCode(env, { email, purpose: 'login' });
  if (issued.limited) return error(429, 'We sent a few codes already. Please wait 15 minutes, or use the newest code.');
  // A one-tap sign-in link as well as the code. It works in any browser, once, for the same 10 minutes.
  // The token sits after "#", so it never reaches server logs; the page posts it to /api/auth/link.
  const token = newToken();
  // The source goes with the link, so it counts even when the email opens in another browser.
  await env.DB.prepare('INSERT INTO login_links (token_hash, email, expires_at, source) VALUES (?1, ?2, ?3, ?4)')
    .bind(await sha256(token), email, addMinutes(CODE_MINUTES), src ? JSON.stringify(src) : null).run();
  const next = cleanNext(d.next);
  const link = `${new URL(request.url).origin}/app/#/link/${token}${next && `/${next}`}`;
  await sendEmail(env, {
    to: email,
    subject: `${issued.code} is your Crayons on the Wall code`,
    text: `Tap to open your collection:\n${link}\n\nOr type this code: ${issued.code}\n\nBoth work for ${CODE_MINUTES} minutes. If you didn't ask for this, you can ignore this email.\n\nCrayons on the Wall\nhttps://crayonsonthewall.com`,
    html: loginHtml(link, issued.code),
  });
  return json({ ok: true }, 200, { 'set-cookie': cookie(LOGIN_COOKIE, issued.binding, CODE_MINUTES * 60) });
}

export async function verifyCode(request, env, exec) {
  const d = await readJson(request);
  if (!d) return error(400, 'bad request');
  const email = normEmail(d.email);
  if (!(await ipAllowed(request, env))) return error(429, 'Too many tries. Please wait a minute.');
  const result = await checkCode(env, request, email, 'login', d.code);
  if (result.error) return error(400, result.error);

  return startSession(request, env, email, {}, cleanSource(d.source), exec);
}

// Returns {account, session} for a valid session cookie, or null.
export async function currentSession(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.last_seen_at, a.id, a.email, a.plan, a.plan_until, a.created_at,
       o.id AS owner_id, o.email AS owner_email, o.plan AS owner_plan, o.plan_until AS owner_plan_until
     FROM sessions s JOIN accounts a ON a.id = s.account_id
     LEFT JOIN family_members fm ON fm.email = a.email
     LEFT JOIN accounts o ON o.id = fm.owner_id AND o.id != a.id
     WHERE s.token_hash = ?1 AND s.expires_at > ?2`
  ).bind(await sha256(token), now()).first();
  if (!row) return null;
  // Sliding expiry: refresh at most once a day.
  if (Date.now() - Date.parse(row.last_seen_at) > 864e5) {
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ?1, expires_at = ?2 WHERE id = ?3')
      .bind(now(), addDays(SESSION_DAYS), row.session_id).run();
  }
  // A plan from a coupon ends at plan_until; after that the account is back on free.
  const planOf = (plan, until) => (until && until <= now() ? { plan: 'free', plan_until: null } : { plan, plan_until: until });
  const account = { id: row.id, email: row.email, created_at: row.created_at, ...planOf(row.plan, row.plan_until) };
  // The collection this person sees: their own, or the one a family member shared with them.
  const coll = row.owner_id
    ? { id: row.owner_id, email: row.owner_email, shared: true, ...planOf(row.owner_plan, row.owner_plan_until) }
    : { id: account.id, email: account.email, shared: false, plan: account.plan, plan_until: account.plan_until };
  return {
    account,
    coll,
    sessionId: row.session_id,
  };
}

export async function logout(env, ctx) {
  await env.DB.prepare('DELETE FROM sessions WHERE id = ?1').bind(ctx.sessionId).run();
  return json({ ok: true }, 200, { 'set-cookie': cookie(SESSION_COOKIE, '', 0) });
}

export async function listSessions(env, ctx) {
  const { results } = await env.DB.prepare(
    'SELECT id, device, created_at, last_seen_at FROM sessions WHERE account_id = ?1 AND expires_at > ?2 ORDER BY last_seen_at DESC'
  ).bind(ctx.account.id, now()).all();
  return json({ sessions: results.map((s) => ({ ...s, current: s.id === ctx.sessionId })) });
}

export async function endSession(env, ctx, id) {
  await env.DB.prepare('DELETE FROM sessions WHERE id = ?1 AND account_id = ?2').bind(id, ctx.account.id).run();
  return json({ ok: true });
}

// Changing email: a code goes to the new address and must be typed in this browser.
export async function requestEmailChange(request, env, ctx) {
  const d = await readJson(request);
  const email = normEmail(d && d.email);
  if (!EMAIL_RE.test(email)) return error(400, 'Please enter a valid email address.');
  if (email === ctx.account.email) return error(400, 'That is already your email address.');
  const taken = await env.DB.prepare('SELECT 1 FROM accounts WHERE email = ?1').bind(email).first();
  if (taken) return error(400, 'That email address is already used by another account.');
  if (!(await ipAllowed(request, env))) return error(429, 'Too many tries. Please wait a minute.');

  const issued = await issueCode(env, { email, purpose: 'change_email', accountId: ctx.account.id, newEmail: email });
  if (issued.limited) return error(429, 'We sent a few codes already. Please wait 15 minutes.');
  await sendEmail(env, {
    to: email,
    subject: `${issued.code} confirms your new Crayons on the Wall email`,
    text: codeEmail(issued.code, 'Use this code to make this your Crayons on the Wall email address.'),
  });
  return json({ ok: true }, 200, { 'set-cookie': cookie(LOGIN_COOKIE, issued.binding, CODE_MINUTES * 60) });
}

export async function verifyEmailChange(request, env, ctx) {
  const d = await readJson(request);
  const email = normEmail(d && d.email);
  const result = await checkCode(env, request, email, 'change_email', d && d.code);
  if (result.error) return error(400, result.error);
  if (result.row.account_id !== ctx.account.id) return error(400, 'That code is for another account.');
  try {
    await env.DB.batch([
      env.DB.prepare('UPDATE accounts SET email = ?1 WHERE id = ?2').bind(email, ctx.account.id),
      // A family member keeps their place in the family under their new address.
      env.DB.prepare('DELETE FROM family_members WHERE email = ?1').bind(email),
      env.DB.prepare('UPDATE family_members SET email = ?1 WHERE email = ?2').bind(email, ctx.account.email),
    ]);
  } catch {
    return error(400, 'That email address is already used by another account.');
  }
  await sendEmail(env, {
    to: ctx.account.email,
    subject: 'Your Crayons on the Wall email was changed',
    text: `The email address for your Crayons on the Wall account was changed to ${email}.

If you didn't do this, reply to this email straight away.`,
  }).catch(() => {});
  return json({ ok: true }, 200, { 'set-cookie': cookie(LOGIN_COOKIE, '', 0) });
}

// Removes expired codes and sessions. Run from the daily cron trigger.
export async function cleanup(env) {
  const cutoff = new Date(Date.now() - 864e5).toISOString();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM login_codes WHERE expires_at < ?1').bind(cutoff),
    env.DB.prepare('DELETE FROM login_links WHERE expires_at < ?1').bind(now()),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?1').bind(now()),
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at < ?1').bind(now()),
    env.DB.prepare('DELETE FROM admin_attempts WHERE created_at < ?1').bind(cutoff),
  ]);
}
