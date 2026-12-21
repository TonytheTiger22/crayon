// Small helpers shared by the API: responses, ids, hashing and cookies.

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

export const error = (status, message, extra = {}) => json({ error: message, ...extra }, status);

export const now = () => new Date().toISOString();
export const addDays = (days) => new Date(Date.now() + days * 864e5).toISOString();
export const addMinutes = (min) => new Date(Date.now() + min * 6e4).toISOString();

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

// Random, unguessable ids for every record and file (128 bits).
export const newId = () => hex(crypto.getRandomValues(new Uint8Array(16)));

// Session and browser-binding tokens (256 bits).
export const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));

export async function sha256(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

// Keyed hash, so a leaked database alone cannot be used to test guesses.
export async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
}

export function safeEqual(a, b) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(x, y);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export function getCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// __Host- cookies: Secure, path /, no Domain, so they never reach another subdomain.
export const cookie = (name, value, maxAgeSeconds) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const normEmail = (v) => String(v || '').trim().toLowerCase().slice(0, 254);

// Trim free text the parent types; returns null when empty.
export const text = (v, max) => {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  return s || null;
};

export async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

// A coarse device label for the signed-in devices list; the full user agent is not stored.
export function deviceLabel(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Android/.test(ua) ? 'Android'
    : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'unknown device';
  return `${browser} on ${os}`;
}

// Where a new account came from: the ad's UTM tags, or the site that linked here.
// The page sends {source, medium, campaign, content}; each is cut to a short, safe label.
const tag = (v) => String(v || '').toLowerCase().trim().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || null;
export function cleanSource(s) {
  if (!s || typeof s !== 'object') return null;
  const out = { source: tag(s.source), medium: tag(s.medium), campaign: tag(s.campaign), content: tag(s.content) };
  return out.source ? out : null;
}
