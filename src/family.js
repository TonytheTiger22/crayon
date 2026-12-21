// Family sharing: the owner of a collection invites people by email. Each invited person signs in
// with their own email (code or one-tap link, as usual) and then sees and adds to the owner's
// collection instead of their own. Their own drawings, if they had any, stay saved and come back
// if they leave the family. Only the owner can invite or remove people.

import { json, error, now, addDays, newToken, sha256, EMAIL_RE, normEmail, readJson } from './util.js';
import { sendEmail } from './email.js';

const MAX_MEMBERS = 6;
// The one-tap sign-in link in an invite works for this many days, once.
const INVITE_LINK_DAYS = 7;

const inviteHtml = (from, link) => `<!doctype html><html><body style="margin:0;background:#fdf8f4;font-family:Helvetica,Arial,sans-serif;color:#2e2a3d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#ffffff;border-radius:18px;padding:32px">
<tr><td style="font-size:22px;font-weight:bold;padding-bottom:8px">Your family collection is ready</td></tr>
<tr><td style="font-size:16px;color:#5e5873;padding-bottom:24px">${from} added you to their Crayons on the Wall collection. Tap the button to open it. You can see every drawing and add your own. No password needed.</td></tr>
<tr><td align="center" style="padding-bottom:24px"><a href="${link}" style="display:inline-block;background:#c94f6d;color:#ffffff;text-decoration:none;font-size:18px;font-weight:bold;padding:16px 32px;border-radius:999px">Open the collection</a></td></tr>
<tr><td style="font-size:13px;color:#8a8499">The button works once, for ${INVITE_LINK_DAYS} days. After that, sign in at crayonsonthewall.com/app with this email address. If you weren't expecting this, you can ignore this email.<br><br>Crayons on the Wall · crayonsonthewall.com</td></tr>
</table></td></tr></table></body></html>`;

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The people this collection is shared with. A member sees who shared it with them instead.
export async function listFamily(env, ctx, extra = {}) {
  if (ctx.coll.shared) return json({ owner: ctx.coll.email, members: [] });
  const { results } = await env.DB.prepare(
    `SELECT fm.email, fm.invited_at, (a.id IS NOT NULL) AS joined
     FROM family_members fm LEFT JOIN accounts a ON a.email = fm.email
     WHERE fm.owner_id = ?1 ORDER BY fm.invited_at`
  ).bind(ctx.account.id).all();
  return json({ owner: ctx.account.email, members: results.map((m) => ({ ...m, joined: !!m.joined })), max: MAX_MEMBERS, ...extra });
}

export async function invite(request, env, ctx) {
  if (ctx.coll.shared) return error(403, 'Only the person who shared this collection can invite others.');
  const d = await readJson(request);
  const email = normEmail(d && d.email);
  if (!EMAIL_RE.test(email)) return error(400, 'Please enter a valid email address.');
  if (email === ctx.account.email) return error(400, "That's your own email address.");

  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM family_members WHERE owner_id = ?1').bind(ctx.account.id).first();
  if (n.n >= MAX_MEMBERS) return error(400, `You can share with up to ${MAX_MEMBERS} people.`);
  const existing = await env.DB.prepare('SELECT owner_id FROM family_members WHERE email = ?1').bind(email).first();
  if (existing) {
    return error(400, existing.owner_id === ctx.account.id
      ? 'This collection is already shared with that address.'
      : 'That address is already part of another family collection.');
  }
  // Someone who shares their own collection can't also join another one.
  const sharing = await env.DB.prepare(
    'SELECT 1 FROM family_members fm JOIN accounts a ON a.id = fm.owner_id WHERE a.email = ?1 LIMIT 1'
  ).bind(email).first();
  if (sharing) return error(400, 'That person already shares their own collection with others.');

  await env.DB.prepare('INSERT INTO family_members (email, owner_id, invited_at) VALUES (?1, ?2, ?3)')
    .bind(email, ctx.account.id, now()).run();
  const sent = await sendInvite(request, env, ctx, email);
  return listFamily(env, ctx, { email_sent: sent });
}

// Sends the invite email again, for someone already invited.
export async function resend(request, env, ctx) {
  if (ctx.coll.shared) return error(403, 'Only the person who shared this collection can invite others.');
  const d = await readJson(request);
  const email = normEmail(d && d.email);
  const row = await env.DB.prepare('SELECT 1 FROM family_members WHERE email = ?1 AND owner_id = ?2').bind(email, ctx.account.id).first();
  if (!row) return error(404, "That address isn't in your family any more.");
  const sent = await sendInvite(request, env, ctx, email);
  return listFamily(env, ctx, { email_sent: sent });
}

// Emails the invite with a one-tap sign-in link. Returns false if the email could not be sent;
// the invite still stands, and they can sign in at /app/ with their email.
async function sendInvite(request, env, ctx, email) {
  const token = newToken();
  await env.DB.prepare('INSERT INTO login_links (token_hash, email, expires_at, source) VALUES (?1, ?2, ?3, ?4)')
    .bind(await sha256(token), email, addDays(INVITE_LINK_DAYS), JSON.stringify({ source: 'family-invite' })).run();
  const link = `${new URL(request.url).origin}/app/#/link/${token}`;
  const from = ctx.account.email;
  try {
    await sendEmail(env, {
      to: email,
      // Kept plain, like the sign-in email: an address in the subject looks like spam to mail filters.
      subject: 'Your family collection on Crayons on the Wall',
      text: `${from} added you to their Crayons on the Wall collection. You can see every drawing and add your own.

Tap to open it (no password needed):
${link}

The link works once, for ${INVITE_LINK_DAYS} days. After that, sign in at https://crayonsonthewall.com/app/ with this email address (${email}).

If you weren't expecting this, you can ignore this email.

Crayons on the Wall
https://crayonsonthewall.com`,
      html: inviteHtml(escapeHtml(from), escapeHtml(link)),
    });
    return true;
  } catch (e) {
    console.error('family invite email failed', e && e.message);
    return false;
  }
}

// The owner stops sharing with someone. Their own account stays, with its own collection.
export async function removeMember(request, env, ctx) {
  if (ctx.coll.shared) return error(403, 'Only the person who shared this collection can remove people.');
  const d = await readJson(request);
  const email = normEmail(d && d.email);
  await env.DB.prepare('DELETE FROM family_members WHERE email = ?1 AND owner_id = ?2').bind(email, ctx.account.id).run();
  return listFamily(env, ctx);
}

// A member leaves the shared collection and goes back to their own.
export async function leave(env, ctx) {
  await env.DB.prepare('DELETE FROM family_members WHERE email = ?1').bind(ctx.account.email).run();
  return json({ ok: true });
}
