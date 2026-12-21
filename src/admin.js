// Admin API for the owner, at /api/admin/*, used by the page at /admin/.
//
// Two ways to sign in: a one-time code emailed to the owner's address (the ADMIN_EMAIL
// secret), or the ADMIN_PASSWORD secret. With neither set, admin is off.
// Wrong passwords are limited to 5 per IP per 15 minutes. An admin session lasts 12 hours.
//
// Privacy: admin sees accounts, counts and storage, never the drawings or their names,
// folders or events. Every change made here is written to the admin_audit table.

import {
  json, error, now, newId, newToken, sha256, hmac, safeEqual, getCookie, readJson, EMAIL_RE, normEmail,
  cookie, addDays, deviceLabel,
} from './util.js';
import { SESSION_COOKIE, LOGIN_COOKIE, CODE_MINUTES, issueCode, checkCode, codeEmail } from './auth.js';
import { PLAN_LIMITS, deleteAccountData } from './catalogue.js';
import { sendEmail } from './email.js';
import { sendSmtp } from './smtp.js';
import { visitStats, countryStats, sourceStats } from './visits.js';
import { listCoupons, createCoupon, setCouponDisabled, normCode } from './coupons.js';

const ADMIN_COOKIE = '__Host-cotw_admin';
const ADMIN_HOURS = 12;
const MAX_FAILS = 5;

const adminCookie = (value, maxAge) =>
  `${ADMIN_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;

const passwordOn = (env) => typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length > 0;
const adminEmail = (env) => (EMAIL_RE.test(normEmail(env.ADMIN_EMAIL)) ? normEmail(env.ADMIN_EMAIL) : null);
const enabled = (env) => passwordOn(env) || !!adminEmail(env);
// Key for hashing IPs of failed logins; AUTH_SECRET is always set where sign-in works.
const ipKey = (env) => env.ADMIN_PASSWORD || env.AUTH_SECRET || 'admin';

async function audit(env, action, target = null, detail = null) {
  await env.DB.prepare('INSERT INTO admin_audit (id, action, target, detail, created_at) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(newId(), action, target, detail, now()).run();
}

async function ipHash(request, env) {
  return hmac(ipKey(env), `ip:${request.headers.get('cf-connecting-ip') || 'local'}`);
}

async function startAdminSession(env, how) {
  const token = newToken();
  await env.DB.prepare('INSERT INTO admin_sessions (id, token_hash, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(newId(), await sha256(token), now(), new Date(Date.now() + ADMIN_HOURS * 36e5).toISOString()).run();
  await audit(env, 'admin.login', null, how);
  const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' });
  headers.append('set-cookie', adminCookie(token, ADMIN_HOURS * 3600));
  headers.append('set-cookie', cookie(LOGIN_COOKIE, '', 0));
  return new Response(JSON.stringify({ ok: true }), { headers });
}

// Emails a one-time code to the owner's address. The answer never shows the address.
async function requestAdminCode(request, env) {
  const email = adminEmail(env);
  if (!email) return error(400, 'Code sign-in needs the ADMIN_EMAIL secret.');
  if (env.LOGIN_LIMITER) {
    const { success } = await env.LOGIN_LIMITER.limit({ key: `admin:${request.headers.get('cf-connecting-ip') || 'local'}` });
    if (!success) return error(429, 'Too many tries. Please wait a minute.');
  }
  const issued = await issueCode(env, { email, purpose: 'admin' });
  if (issued.limited) return error(429, 'We sent a few codes already. Please wait 15 minutes, or use the newest code.');
  await sendEmail(env, {
    to: email,
    subject: `${issued.code} is your Crayons on the Wall admin code`,
    text: codeEmail(issued.code, 'Here is your code to sign in to the Crayons on the Wall admin page.'),
  });
  return json({ ok: true }, 200, { 'set-cookie': cookie(LOGIN_COOKIE, issued.binding, CODE_MINUTES * 60) });
}

async function verifyAdminCode(request, env) {
  const email = adminEmail(env);
  if (!email) return error(400, 'Code sign-in needs the ADMIN_EMAIL secret.');
  const d = await readJson(request);
  const result = await checkCode(env, request, email, 'admin', d && d.code);
  if (result.error) return error(400, result.error);
  return startAdminSession(env, 'email code');
}

async function login(request, env) {
  if (!passwordOn(env)) return error(400, 'Password sign-in is off. Use an emailed code.');
  const d = await readJson(request);
  const ih = await ipHash(request, env);
  const since = new Date(Date.now() - 15 * 6e4).toISOString();
  const fails = await env.DB.prepare('SELECT COUNT(*) AS n FROM admin_attempts WHERE ip_hash = ?1 AND created_at > ?2')
    .bind(ih, since).first();
  if (fails.n >= MAX_FAILS) return error(429, 'Too many wrong passwords. Try again in 15 minutes.');

  // Compare keyed hashes so the comparison takes the same time whatever was typed.
  const given = await hmac(env.ADMIN_PASSWORD, `pw:${String((d && d.password) || '')}`);
  const expected = await hmac(env.ADMIN_PASSWORD, `pw:${env.ADMIN_PASSWORD}`);
  if (!safeEqual(given, expected)) {
    await env.DB.prepare('INSERT INTO admin_attempts (ip_hash, created_at) VALUES (?1, ?2)').bind(ih, now()).run();
    return error(401, 'That password is not right.');
  }

  return startAdminSession(env, 'password');
}

async function adminSession(request, env) {
  const token = getCookie(request, ADMIN_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  return env.DB.prepare('SELECT id FROM admin_sessions WHERE token_hash = ?1 AND expires_at > ?2')
    .bind(await sha256(token), now()).first();
}

async function stats(env) {
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
  const monthAgo = new Date(Date.now() - 30 * 864e5).toISOString();
  const one = (sql, ...b) => env.DB.prepare(sql).bind(...b).first();
  const [accounts, newWeek, newMonth, active, drawings, atCap, plans] = await Promise.all([
    one('SELECT COUNT(*) AS n FROM accounts'),
    one('SELECT COUNT(*) AS n FROM accounts WHERE created_at > ?1', weekAgo),
    one('SELECT COUNT(*) AS n FROM accounts WHERE created_at > ?1', monthAgo),
    one('SELECT COUNT(DISTINCT account_id) AS n FROM sessions WHERE last_seen_at > ?1', weekAgo),
    one('SELECT COUNT(*) AS n, COALESCE(SUM(bytes + preview_bytes), 0) AS bytes FROM drawings'),
    one(`SELECT COUNT(*) AS n FROM (SELECT a.id FROM accounts a JOIN drawings d ON d.account_id = a.id
         WHERE a.plan = 'free' OR a.plan_until <= ?2 GROUP BY a.id HAVING COUNT(*) >= ?1)`, PLAN_LIMITS.free, now()),
    env.DB.prepare(`SELECT CASE WHEN plan_until <= ?1 THEN 'free' ELSE plan END AS plan, COUNT(*) AS n
      FROM accounts GROUP BY 1 ORDER BY 1`).bind(now()).all(),
  ]);
  const signups = (await env.DB.prepare(
    'SELECT email, created_at, source, medium, campaign, content FROM accounts ORDER BY created_at DESC LIMIT 50'
  ).all()).results;
  let visits = [], countries = [], sources = [];
  try { [visits, countries, sources] = await Promise.all([visitStats(env), countryStats(env), sourceStats(env)]); } catch { /* no visits yet */ }
  return json({
    visits, countries, signups, sources,
    accounts: accounts.n, new_7d: newWeek.n, new_30d: newMonth.n, active_7d: active.n,
    drawings: drawings.n, storage_bytes: drawings.bytes, at_free_limit: atCap.n,
    plans: plans.results,
  });
}

async function listAccounts(url, env) {
  const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.email, CASE WHEN a.plan_until <= ?3 THEN 'free' ELSE a.plan END AS plan,
       CASE WHEN a.plan_until <= ?3 THEN NULL ELSE a.plan_until END AS plan_until, a.created_at,
       a.source, a.medium, a.campaign, a.content,
       (SELECT COUNT(*) FROM drawings d WHERE d.account_id = a.id) AS drawings,
       (SELECT COALESCE(SUM(d.bytes + d.preview_bytes), 0) FROM drawings d WHERE d.account_id = a.id) AS bytes,
       (SELECT COUNT(*) FROM folders f WHERE f.account_id = a.id) AS folders,
       (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.account_id = a.id) AS last_seen_at,
       (SELECT COUNT(*) FROM sessions s WHERE s.account_id = a.id AND s.expires_at > ?3) AS devices
     FROM accounts a WHERE ?1 = '' OR a.email LIKE ?2
     ORDER BY a.created_at DESC LIMIT 1000`
  ).bind(q, `%${q}%`, now()).all();
  return json({ accounts: results, plans: Object.keys(PLAN_LIMITS) });
}

async function accountById(env, id) {
  return env.DB.prepare('SELECT id, email, plan FROM accounts WHERE id = ?1').bind(id).first();
}

async function setPlan(request, env, id) {
  const d = await readJson(request);
  if (!d || !(d.plan in PLAN_LIMITS)) return error(400, 'Unknown plan.');
  const acc = await accountById(env, id);
  if (!acc) return error(404, 'Account not found.');
  // A plan set by hand has no end date.
  await env.DB.prepare('UPDATE accounts SET plan = ?1, plan_until = NULL WHERE id = ?2').bind(d.plan, id).run();
  await audit(env, 'account.plan', acc.email, `${acc.plan} -> ${d.plan}`);
  return json({ ok: true });
}

async function signOutAccount(env, id) {
  const acc = await accountById(env, id);
  if (!acc) return error(404, 'Account not found.');
  await env.DB.prepare('DELETE FROM sessions WHERE account_id = ?1').bind(id).run();
  await audit(env, 'account.sign_out', acc.email);
  return json({ ok: true });
}

async function deleteAccountAdmin(request, env, id) {
  const d = await readJson(request);
  const acc = await accountById(env, id);
  if (!acc) return error(404, 'Account not found.');
  if (normEmail(d && d.confirm) !== acc.email) return error(400, "Type the account's email address to confirm.");
  await deleteAccountData(env, id, acc.email);
  await audit(env, 'account.delete', acc.email);
  return json({ ok: true });
}

async function getSettings(env) {
  return json({ own_email_set: EMAIL_RE.test(normEmail(env.ADMIN_EMAIL)) });
}

// Sends a test email and returns the mail server's replies, to see why mail isn't arriving.
async function testEmail(request, env) {
  const d = await readJson(request);
  const to = normEmail(d && d.to);
  if (!EMAIL_RE.test(to)) return error(400, 'Enter an email address to send the test to.');
  if (!env.SMTP_PASSWORD) return json({ ok: false, log: ['The Worker has no SMTP_PASSWORD secret, so it cannot send through the mailbox.'] });
  const log = [];
  try {
    await sendSmtp(env, {
      from: env.MAIL_FROM || 'Crayons on the Wall <hello@crayonsonthewall.com>',
      to, subject: 'Test email from Crayons on the Wall',
      text: 'This is a test email from the Crayons on the Wall admin page. If you can read this, sign-in codes can reach this address.',
    }, log);
    await audit(env, 'email.test', to);
    return json({ ok: true, log });
  } catch (e) {
    log.push(`failed: ${e && e.message}`);
    return json({ ok: false, log });
  }
}

async function listAudit(env) {
  const { results } = await env.DB.prepare('SELECT action, target, detail, created_at FROM admin_audit ORDER BY created_at DESC LIMIT 200').all();
  return json({ entries: results });
}

// Signs this browser in to the archive as the owner's own account (the ADMIN_EMAIL secret),
// without an emailed code. Only that one address can be used, so admin can never open
// a family's archive this way.
async function openOwnArchive(request, env) {
  const email = normEmail(env.ADMIN_EMAIL);
  if (!EMAIL_RE.test(email)) return error(400, 'Set the ADMIN_EMAIL secret to your own email address first.');
  let acc = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?1').bind(email).first();
  if (!acc) {
    acc = { id: newId() };
    await env.DB.prepare('INSERT INTO accounts (id, email, plan, created_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(acc.id, email, 'free', now()).run();
  }
  const token = newToken();
  await env.DB.prepare(
    `INSERT INTO sessions (id, token_hash, account_id, device, created_at, last_seen_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)`
  ).bind(newId(), await sha256(token), acc.id, deviceLabel(request.headers.get('user-agent') || ''), now(), addDays(30)).run();
  await audit(env, 'admin.open_own_archive', email);
  return json({ ok: true }, 200, { 'set-cookie': cookie(SESSION_COOKIE, token, 30 * 86400) });
}

export async function adminApi(request, env, url, path) {
  const method = request.method;
  if (!enabled(env)) {
    return error(503, "The Worker can't see an ADMIN_PASSWORD or ADMIN_EMAIL secret. Add one under the Worker's Settings, Variables and Secrets, with the type Secret (a plain variable is removed by the next deploy).");
  }

  if (path === '/api/admin/methods' && method === 'GET') return json({ code: !!adminEmail(env), password: passwordOn(env) });
  if (path === '/api/admin/code' && method === 'POST') return requestAdminCode(request, env);
  if (path === '/api/admin/code/verify' && method === 'POST') return verifyAdminCode(request, env);
  if (path === '/api/admin/login' && method === 'POST') return login(request, env);

  const session = await adminSession(request, env);
  if (!session) return error(401, 'Please sign in.');

  if (path === '/api/admin/logout' && method === 'POST') {
    await env.DB.prepare('DELETE FROM admin_sessions WHERE id = ?1').bind(session.id).run();
    return json({ ok: true }, 200, { 'set-cookie': adminCookie('', 0) });
  }
  if (path === '/api/admin/stats' && method === 'GET') return stats(env);
  if (path === '/api/admin/accounts' && method === 'GET') return listAccounts(url, env);
  let m;
  if ((m = path.match(/^\/api\/admin\/accounts\/([0-9a-f]{32})(\/plan|\/sessions)?$/))) {
    if (m[2] === '/plan' && method === 'POST') return setPlan(request, env, m[1]);
    if (m[2] === '/sessions' && method === 'DELETE') return signOutAccount(env, m[1]);
    if (!m[2] && method === 'DELETE') return deleteAccountAdmin(request, env, m[1]);
  }
  if (path === '/api/admin/open-archive' && method === 'POST') return openOwnArchive(request, env);
  if (path === '/api/admin/coupons' && method === 'GET') return listCoupons(env);
  if (path === '/api/admin/coupons' && method === 'POST') return createCoupon(request, env, audit);
  if ((m = path.match(/^\/api\/admin\/coupons\/([A-Za-z0-9-]{4,32})$/)) && method === 'POST') {
    return setCouponDisabled(request, env, normCode(m[1]), audit);
  }
  if (path === '/api/admin/settings' && method === 'GET') return getSettings(env);
  if (path === '/api/admin/audit' && method === 'GET') return listAudit(env);
  if (path === '/api/admin/test-email' && method === 'POST') return testEmail(request, env);
  return error(404, 'not found');
}
