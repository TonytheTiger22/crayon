// Routes for the archive API used by the dashboard at /app/.

import { error } from './util.js';
import { ensureSchema } from './db.js';
import * as auth from './auth.js';
import * as cat from './catalogue.js';

const ID = '([0-9a-f]{32})';

export async function api(request, env, url) {
  const method = request.method;
  const path = url.pathname.replace(/\/+$/, '');

  // Requests that change something must come from this site (with SameSite cookies, a second CSRF guard).
  if (method !== 'GET' && method !== 'HEAD') {
    const origin = request.headers.get('origin');
    if (origin !== url.origin) return error(403, 'forbidden');
  }

  // Previews have no database or storage on purpose (see wrangler.jsonc).
  if (!env.DB || !env.DRAWINGS) return error(503, 'The archive is not available in this preview.');

  try {
    await ensureSchema(env.DB);

    if (path === '/api/auth/request' && method === 'POST') return await auth.requestCode(request, env);
    if (path === '/api/auth/verify' && method === 'POST') return await auth.verifyCode(request, env);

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
    if (path === '/api/export' && method === 'GET') return await cat.exportArchive(env, ctx);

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
    if ((m = path.match(`^/api/drawings/${ID}/(preview|original)$`)) && method === 'GET') {
      return await cat.serveImage(url, env, ctx, m[1], m[2]);
    }

    return error(404, 'not found');
  } catch (e) {
    // Log the error type only: never names, emails or other things the parent typed.
    console.error('api error', e && e.name, e && e.code);
    return error(500, 'Something went wrong. Please try again.');
  }
}
