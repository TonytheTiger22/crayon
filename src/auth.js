// Email sign-in with one-time codes, sessions, and email changes.
//
// Flow: POST /api/auth/request {email, adult} -> a 6-digit code is emailed.
//       POST /api/auth/verify {email, code}   -> session cookie.
// The code is stored only as a keyed hash, expires after 10 minutes, allows 5 tries,
// and only works in the browser that asked for it (the __Host-cotw_l cookie).

import {
  json, error, now, addDays, addMinutes, newId, newToken, sha256, hmac, safeEqual,
  getCookie, cookie, EMAIL_RE, normEmail, readJson, deviceLabel,
} from './util.js';
import { sendEmail } from './email.js';
import { getSetting } from './db.js';

export const SESSION_COOKIE = '__Host-cotw_s';
export const LOGIN_COOKIE = '__Host-cotw_l';
const SESSION_DAYS = 30;
export const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const MAX_CODES_PER_15_MIN = 3;

const secret = (env) => {
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) throw new Error('AUTH_SECRET is not set');
  return env.AUTH_SECRET;
};
const emailHash = (env, email) => hmac(secret(env), `email:${email}`);
const codeHash = (env, id, code) => hmac(secret(env), `code:${id}:${code}`);

const sixDigits = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0');

// Per-IP limit using the Workers rate-limiting binding, when it is configured.
async function ipAllowed(request, env) {
  if (!env.LOGIN_LIMITER) return true;
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const { success } = await env.LOGIN_LIMITER.limit({ key: ip });
  return success;
}

// Who may create a new account. "waitlist" (the default) lets in only emails that are
// on the waitlist; "open" lets anyone in. Existing accounts can always sign in.
async function mayCreateAccount(env, email) {
  // The owner's own address (the ADMIN_EMAIL secret) never needs to be on the waitlist.
  if (env.ADMIN_EMAIL && normEmail(env.ADMIN_EMAIL) === email) return true;
  if ((await getSetting(env, 'signup_mode', env.SIGNUP_MODE || 'waitlist')) === 'open') return true;
  if (!env.WAITLIST) return false;
  try {
    const row = await env.WAITLIST.prepare('SELECT 1 FROM signups WHERE email = ?1').bind(email).first();
    return !!row;
  } catch {
    return false;
  }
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

export async function requestCode(request, env) {
  const d = await readJson(request);
  if (!d) return error(400, 'bad request');
  const email = normEmail(d.email);
  if (!EMAIL_RE.test(email)) return error(400, 'Please enter a valid email address.');
  if (d.adult !== true) return error(400, 'Accounts are for adults. Please confirm you are 18 or older.');
  if (!(await ipAllowed(request, env))) return error(429, 'Too many tries. Please wait a minute.');

  const account = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?1').bind(email).first();
  if (!account && !(await mayCreateAccount(env, email))) {
    // Same answer as a normal request, so the page never reveals who has an account.
    // The email explains how to get in instead of carrying a code.
    await sendEmail(env, {
      to: email,
      subject: 'Crayons on the Wall is invite-only for now',
      text: `Someone (hopefully you) tried to sign in to Crayons on the Wall with this address.

We're opening the archive to families on our waitlist first. Join it at https://crayonsonthewall.com and we'll invite you soon.

If you didn't ask for this, you can ignore this email.`,
    });
    return json({ ok: true });
  }

  const issued = await issueCode(env, { email, purpose: 'login' });
  if (issued.limited) return error(429, 'We sent a few codes already. Please wait 15 minutes, or use the newest code.');
  await sendEmail(env, {
    to: email,
    subject: `${issued.code} is your Crayons on the Wall code`,
    text: codeEmail(issued.code, 'Here is your sign-in code for Crayons on the Wall.'),
  });
  return json({ ok: true }, 200, { 'set-cookie': cookie(LOGIN_COOKIE, issued.binding, CODE_MINUTES * 60) });
}

export async function verifyCode(request, env) {
  const d = await readJson(request);
  if (!d) return error(400, 'bad request');
  const email = normEmail(d.email);
  if (!(await ipAllowed(request, env))) return error(429, 'Too many tries. Please wait a minute.');
  const result = await checkCode(env, request, email, 'login', d.code);
  if (result.error) return error(400, result.error);

  let account = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?1').bind(email).first();
  if (!account) {
    if (!(await mayCreateAccount(env, email))) return error(403, 'not allowed');
    account = { id: newId() };
    await env.DB.prepare('INSERT INTO accounts (id, email, plan, created_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(account.id, email, 'free', now()).run();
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
  return new Response(JSON.stringify({ ok: true }), { headers });
}

// Returns {account, session} for a valid session cookie, or null.
export async function currentSession(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.last_seen_at, a.id, a.email, a.plan, a.plan_until, a.created_at
     FROM sessions s JOIN accounts a ON a.id = s.account_id
     WHERE s.token_hash = ?1 AND s.expires_at > ?2`
  ).bind(await sha256(token), now()).first();
  if (!row) return null;
  // Sliding expiry: refresh at most once a day.
  if (Date.now() - Date.parse(row.last_seen_at) > 864e5) {
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ?1, expires_at = ?2 WHERE id = ?3')
      .bind(now(), addDays(SESSION_DAYS), row.session_id).run();
  }
  // A plan from a coupon ends at plan_until; after that the account is back on free.
  const lapsed = row.plan_until && row.plan_until <= now();
  return {
    account: {
      id: row.id, email: row.email, created_at: row.created_at,
      plan: lapsed ? 'free' : row.plan, plan_until: lapsed ? null : row.plan_until,
    },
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
    await env.DB.prepare('UPDATE accounts SET email = ?1 WHERE id = ?2').bind(email, ctx.account.id).run();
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
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?1').bind(now()),
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at < ?1').bind(now()),
    env.DB.prepare('DELETE FROM admin_attempts WHERE created_at < ?1').bind(cutoff),
  ]);
}
