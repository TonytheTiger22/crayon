// Coupons give an account a plan for free: for a number of days, or for good.
// The owner creates them on the admin page; a parent redeems one in the archive's settings.

import { json, error, now, readJson, text } from './util.js';
import { PLAN_LIMITS } from './catalogue.js';

const PAID_PLANS = Object.keys(PLAN_LIMITS).filter((p) => p !== 'free');
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const CODE_RE = /^[A-Z0-9-]{4,32}$/;

export const normCode = (v) => String(v || '').trim().toUpperCase().replace(/\s+/g, '');

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return `CRAYON-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

const posInt = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 100000 ? n : undefined;
};

// ---- admin ----

export async function listCoupons(env) {
  const { results } = await env.DB.prepare('SELECT * FROM coupons ORDER BY created_at DESC').all();
  return json({ coupons: results, plans: PAID_PLANS });
}

export async function createCoupon(request, env, audit) {
  const d = await readJson(request);
  if (!d) return error(400, 'bad request');
  const code = d.code ? normCode(d.code) : randomCode();
  if (!CODE_RE.test(code)) return error(400, 'Codes use 4 to 32 letters, numbers or dashes.');
  if (!PAID_PLANS.includes(d.plan)) return error(400, 'Pick a plan.');
  const days = posInt(d.days);
  const maxUses = posInt(d.max_uses);
  if (days === undefined) return error(400, 'Days must be a whole number, or empty for no end.');
  if (maxUses === undefined) return error(400, 'Uses must be a whole number, or empty for unlimited.');
  let expiresAt = null;
  if (d.expires_on) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.expires_on)) return error(400, 'That expiry date is not valid.');
    expiresAt = `${d.expires_on}T23:59:59.999Z`;
  }
  const note = text(d.note, 120);
  try {
    await env.DB.prepare(
      `INSERT INTO coupons (code, plan, days, max_uses, expires_at, note, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
    ).bind(code, d.plan, days, maxUses, expiresAt, note, now()).run();
  } catch {
    return error(400, 'A coupon with that code already exists.');
  }
  await audit(env, 'coupon.create', code, `${d.plan}, ${days ? `${days} days` : 'no end'}, ${maxUses ? `${maxUses} uses` : 'unlimited uses'}`);
  return json({ code }, 201);
}

export async function setCouponDisabled(request, env, code, audit) {
  const d = await readJson(request);
  const disabled = d && d.disabled ? 1 : 0;
  const r = await env.DB.prepare('UPDATE coupons SET disabled = ?1 WHERE code = ?2').bind(disabled, code).run();
  if (!r.meta.changes) return error(404, 'Coupon not found.');
  await audit(env, disabled ? 'coupon.disable' : 'coupon.enable', code);
  return json({ ok: true });
}

// ---- redeeming (signed-in parent) ----

export async function redeemCoupon(request, env, ctx) {
  if (env.LOGIN_LIMITER) {
    const { success } = await env.LOGIN_LIMITER.limit({ key: `coupon:${request.headers.get('cf-connecting-ip') || 'local'}` });
    if (!success) return error(429, 'Too many tries. Please wait a minute.');
  }
  const d = await readJson(request);
  const code = normCode(d && d.code);
  const c = code && CODE_RE.test(code)
    ? await env.DB.prepare('SELECT * FROM coupons WHERE code = ?1').bind(code).first() : null;
  const invalid = () => error(400, "That coupon code isn't valid.");
  if (!c || c.disabled) return invalid();
  if (c.expires_at && c.expires_at <= now()) return error(400, 'That coupon has expired.');

  const used = await env.DB.prepare('SELECT 1 FROM coupon_redemptions WHERE code = ?1 AND account_id = ?2')
    .bind(code, ctx.account.id).first();
  if (used) return error(400, "You've already used this coupon.");

  // Count the use only while uses remain, so a coupon can't be used more often than allowed.
  const take = await env.DB.prepare(
    'UPDATE coupons SET uses = uses + 1 WHERE code = ?1 AND disabled = 0 AND (max_uses IS NULL OR uses < max_uses)'
  ).bind(code).run();
  if (!take.meta.changes) return error(400, 'That coupon has been fully used.');

  // A timed coupon adds its days to any time left on the same plan.
  let until = null;
  if (c.days) {
    const acc = ctx.account;
    const base = acc.plan === c.plan && acc.plan_until && acc.plan_until > now() ? Date.parse(acc.plan_until) : Date.now();
    until = new Date(base + c.days * 864e5).toISOString();
  }
  // Never shorten a plan the account already has for good.
  const keepForever = ctx.account.plan !== 'free' && !ctx.account.plan_until && until;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO coupon_redemptions (code, account_id, redeemed_at) VALUES (?1, ?2, ?3)').bind(code, ctx.account.id, now()),
    keepForever
      ? env.DB.prepare('SELECT 1')
      : env.DB.prepare('UPDATE accounts SET plan = ?1, plan_until = ?2 WHERE id = ?3').bind(c.plan, until, ctx.account.id),
  ]);
  return json({ ok: true, plan: keepForever ? ctx.account.plan : c.plan, plan_until: keepForever ? null : until });
}
