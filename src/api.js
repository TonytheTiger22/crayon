// Routes for the archive API used by the dashboard at /app/.

import { error } from './util.js';
import { ensureSchema } from './db.js';
import * as auth from './auth.js';
import * as cat from './catalogue.js';
import { adminApi } from './admin.js';
import { EmailUnavailable } from './email.js';
import { redeemCoupon } from './coupons.js';
import * as family from './family.js';

const ID = '([0-9a-f]{32})';

// exec is the Worker's execution context: work passed to exec.waitUntil finishes after the reply is sent.
export async function api(request, env, url, exec) {
  const method = request.method;
  const path = url.pathname.replace(/\/+$/, '');

  // Requests that change something must come from this site (with SameSite cookies, a second CSRF guard).
  if (method !== 'GET' && method !== 'HEAD') {
    const origin = request.headers.get('origin');
    if (origin !== url.origin) return error(403, 'forbidden');
  }

  // Previews have no database or storage on purpose (see wrangler.jsonc).
  if (!env.DB || !env.DRAWINGS) return error(503, "Your collection can't be opened on this test link. It works on crayonsonthewall.com.");

  try {
    await ensureSchema(env.DB);

    if (path.startsWith('/api/admin/')) return await adminApi(request, env, url, path);

    if (path === '/api/auth/request' && method === 'POST') return await auth.requestCode(request, env);
    if (path === '/api/auth/verify' && method === 'POST') return await auth.verifyCode(request, env, exec);
    if (path === '/api/auth/link' && method === 'POST') return await auth.verifyLink(request, env, exec);

    const ctx = await auth.currentSession(request, env);
    if (!ctx) return error(401, 'Please sign in.');

    let m;
    if (path === '/api/me' && method === 'GET') return await cat.me(env, ctx);
    if (path === '/api/auth/logout' && method === 'POST') return await auth.logout(env, ctx);
    if (path === '/api/sessions' && method === 'GET') return await auth.listSessions(env, ctx);
    if ((m = path.match(`^/api/sessions/${ID}$`)) && method === 'DELETE') return await auth.endSession(env, ctx, m[1]);
    if (path === '/api/account/email' && method === 'POST') return await auth.requestEmailChange(request, env, ctx);
    if (path === '/api/account/email/verify' && method === 'POST') return await auth.verifyEmailChange(request, env, ctx);
    if (path === '/api/account' && method === 'DELETE') return await cat.deleteAccount(request, env, ctx);
    if (path === '/api/coupon' && method === 'POST') return await redeemCoupon(request, env, ctx);
    if (path === '/api/export' && method === 'GET') return await cat.exportArchive(env, ctx);

    if (path === '/api/family' && method === 'GET') return await family.listFamily(env, ctx);
    if (path === '/api/family' && method === 'POST') return await family.invite(request, env, ctx);
    if (path === '/api/family/resend' && method === 'POST') return await family.resend(request, env, ctx);
    if (path === '/api/family/remove' && method === 'POST') return await family.removeMember(request, env, ctx);
    if (path === '/api/family/leave' && method === 'POST') return await family.leave(env, ctx);

    if (path === '/api/folders' && method === 'GET') return await cat.listFolders(env, ctx);
    if (path === '/api/folders' && method === 'POST') return await cat.createFolder(request, env, ctx);
    if ((m = path.match(`^/api/folders/${ID}$`))) {
      if (method === 'PATCH') return await cat.updateFolder(request, env, ctx, m[1]);
      if (method === 'DELETE') return await cat.deleteFolder(env, ctx, m[1]);
    }

    if (path === '/api/events' && method === 'GET') return await cat.listEvents(env, ctx);
    if ((m = path.match(`^/api/events/${ID}$`))) {
      if (method === 'PATCH') return await cat.updateEvent(request, env, ctx, m[1]);
      if (method === 'DELETE') return await cat.deleteEvent(env, ctx, m[1]);
    }

    if (path === '/api/drawings' && method === 'GET') return await cat.listDrawings(url, env, ctx);
    if (path === '/api/drawings' && method === 'POST') return await cat.uploadDrawing(request, env, ctx);
    if ((m = path.match(`^/api/drawings/${ID}$`))) {
      if (method === 'GET') return await cat.showDrawing(env, ctx, m[1]);
      if (method === 'PATCH') return await cat.updateDrawing(request, env, ctx, m[1]);
      if (method === 'DELETE') return await cat.deleteDrawing(env, ctx, m[1]);
    }
    if ((m = path.match(`^/api/drawings/${ID}/image$`)) && method === 'PUT') return await cat.replaceImage(request, env, ctx, m[1]);
    if ((m = path.match(`^/api/drawings/${ID}/restore$`)) && method === 'POST') return await cat.restoreImage(request, env, ctx, m[1]);
    if ((m = path.match(`^/api/drawings/${ID}/(preview|original|raw)$`)) && method === 'GET') {
      return await cat.serveImage(url, env, ctx, m[1], m[2]);
    }

    return error(404, 'not found');
  } catch (e) {
    if (e instanceof EmailUnavailable) {
      return error(503, "We can't send emails yet, so sign-in codes can't be sent. Please try again later.");
    }
    // Log the error type only: never names, emails or other things the parent typed.
    console.error('api error', e && e.name, e && e.code, e && String(e.message).slice(0, 200));
    // Say what failed (the error's own text, not anything the parent typed) so a stuck page can show why.
    const why = e && e.message ? String(e.message).replace(/\s+/g, ' ').slice(0, 160) : 'unknown error';
    return error(500, `Something went wrong on our side (${why}). Please try again.`);
  }
}
