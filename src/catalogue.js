// Folders, events and drawings. Every query is scoped to the signed-in account
// (ctx.coll.id from the session), never to an id taken from the request alone.

import { json, error, now, newId, sha256, text, readJson, cookie } from './util.js';
import { stripJpeg } from './jpeg.js';
import { zipStream } from './zip.js';
import { sendEmail } from './email.js';
import { SESSION_COOKIE } from './auth.js';

// Drawings each plan keeps; null = unlimited. Paid plans are set by hand from the admin page until billing exists.
export const PLAN_LIMITS = { free: 20, archive: null, family: null };
export const COLOURS = ['sun', 'pink', 'sky', 'mint', 'purple', 'wall'];
// Safety cap only: the app scales photos to 10 MP before upload, which lands well under this.
const MAX_ORIGINAL = 25 * 1024 * 1024;
const MAX_PREVIEW = 2 * 1024 * 1024;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const limitFor = (plan) => (plan in PLAN_LIMITS ? PLAN_LIMITS[plan] : PLAN_LIMITS.free);
const originalKey = (accountId, id) => `${accountId}/${id}/original.jpg`;
const previewKey = (accountId, id) => `${accountId}/${id}/preview.jpg`;
// The photo as first uploaded, kept when a picture is cleaned up so it can be restored.
const rawKey = (accountId, id) => `${accountId}/${id}/raw.jpg`;

const validDate = (v) => {
  if (v == null || v === '') return null;
  if (!DATE_RE.test(v) || Number.isNaN(Date.parse(v))) return undefined;
  return v;
};

async function countDrawings(env, accountId) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM drawings WHERE account_id = ?1').bind(accountId).first();
  return r.n;
}

export async function me(env, ctx) {
  const count = await countDrawings(env, ctx.coll.id);
  return json({
    email: ctx.account.email,
    // Set when this person sees a collection shared with them: the owner's email.
    shared_by: ctx.coll.shared ? ctx.coll.email : null,
    plan: ctx.coll.plan,
    plan_until: ctx.coll.plan_until,
    limit: limitFor(ctx.coll.plan),
    count,
    created_at: ctx.account.created_at,
  });
}

// ---- folders ----

export async function listFolders(env, ctx) {
  const { results } = await env.DB.prepare(
    `SELECT f.id, f.name, f.colour, f.created_at,
       (SELECT COUNT(*) FROM drawings d WHERE d.folder_id = f.id AND d.account_id = f.account_id) AS count,
       (SELECT d.id FROM drawings d WHERE d.folder_id = f.id AND d.account_id = f.account_id ORDER BY d.created_at DESC LIMIT 1) AS cover
     FROM folders f WHERE f.account_id = ?1 ORDER BY f.name COLLATE NOCASE`
  ).bind(ctx.coll.id).all();
  const unsorted = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM drawings WHERE account_id = ?1 AND folder_id IS NULL'
  ).bind(ctx.coll.id).first();
  return json({ folders: results, unsorted: unsorted.n });
}

export async function createFolder(request, env, ctx) {
  const d = await readJson(request);
  const name = text(d && d.name, 60);
  if (!name) return error(400, 'Give the folder a name.');
  let colour = d.colour;
  if (!COLOURS.includes(colour)) {
    // Each new folder takes the next colour in turn.
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM folders WHERE account_id = ?1').bind(ctx.coll.id).first();
    colour = COLOURS[n.n % COLOURS.length];
  }
  const id = newId();
  await env.DB.prepare('INSERT INTO folders (id, account_id, name, colour, created_at) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(id, ctx.coll.id, name, colour, now()).run();
  return json({ id, name, colour, count: 0 }, 201);
}

export async function updateFolder(request, env, ctx, id) {
  const d = await readJson(request);
  if (!d) return error(400, 'bad request');
  const folder = await env.DB.prepare('SELECT * FROM folders WHERE id = ?1 AND account_id = ?2').bind(id, ctx.coll.id).first();
  if (!folder) return error(404, 'Folder not found.');
  const name = d.name !== undefined ? text(d.name, 60) : folder.name;
  if (!name) return error(400, 'Give the folder a name.');
  const colour = COLOURS.includes(d.colour) ? d.colour : folder.colour;
  await env.DB.prepare('UPDATE folders SET name = ?1, colour = ?2 WHERE id = ?3 AND account_id = ?4')
    .bind(name, colour, id, ctx.coll.id).run();
  return json({ id, name, colour });
}

// Deleting a folder keeps its drawings: they move to Unsorted.
export async function deleteFolder(env, ctx, id) {
  await env.DB.batch([
    env.DB.prepare('UPDATE drawings SET folder_id = NULL WHERE folder_id = ?1 AND account_id = ?2').bind(id, ctx.coll.id),
    env.DB.prepare('DELETE FROM folders WHERE id = ?1 AND account_id = ?2').bind(id, ctx.coll.id),
  ]);
  return json({ ok: true });
}

// ---- events ----

export async function listEvents(env, ctx) {
  const { results } = await env.DB.prepare(
    `SELECT e.id, e.name, e.created_at,
       (SELECT COUNT(*) FROM drawings d WHERE d.event_id = e.id AND d.account_id = e.account_id) AS count
     FROM events e WHERE e.account_id = ?1 ORDER BY e.name COLLATE NOCASE`
  ).bind(ctx.coll.id).all();
  return json({ events: results });
}

// Finds an event by name (case-insensitive) or creates it. Returns its id, or null for no event.
async function eventIdFor(env, accountId, rawName) {
  const name = text(rawName, 60);
  if (!name) return null;
  const found = await env.DB.prepare('SELECT id FROM events WHERE account_id = ?1 AND name = ?2 COLLATE NOCASE')
    .bind(accountId, name).first();
  if (found) return found.id;
  const id = newId();
  await env.DB.prepare('INSERT OR IGNORE INTO events (id, account_id, name, created_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(id, accountId, name, now()).run();
  const row = await env.DB.prepare('SELECT id FROM events WHERE account_id = ?1 AND name = ?2 COLLATE NOCASE')
    .bind(accountId, name).first();
  return row.id;
}

export async function updateEvent(request, env, ctx, id) {
  const d = await readJson(request);
  const name = text(d && d.name, 60);
  if (!name) return error(400, 'Give the event a name.');
  const clash = await env.DB.prepare('SELECT id FROM events WHERE account_id = ?1 AND name = ?2 COLLATE NOCASE AND id != ?3')
    .bind(ctx.coll.id, name, id).first();
  if (clash) return error(400, 'You already have an event with that name.');
  const r = await env.DB.prepare('UPDATE events SET name = ?1 WHERE id = ?2 AND account_id = ?3').bind(name, id, ctx.coll.id).run();
  if (!r.meta.changes) return error(404, 'Event not found.');
  return json({ id, name });
}

// Deleting an event keeps its drawings; they just lose the event label.
export async function deleteEvent(env, ctx, id) {
  await env.DB.batch([
    env.DB.prepare('UPDATE drawings SET event_id = NULL WHERE event_id = ?1 AND account_id = ?2').bind(id, ctx.coll.id),
    env.DB.prepare('DELETE FROM events WHERE id = ?1 AND account_id = ?2').bind(id, ctx.coll.id),
  ]);
  return json({ ok: true });
}

// ---- drawings ----

const DRAWING_COLUMNS = `d.id, d.name, d.drawn_on, d.source, d.width, d.height, d.bytes, d.created_at,
  d.folder_id, f.name AS folder_name, d.event_id, e.name AS event_name`;
const DRAWING_FROM = `FROM drawings d
  LEFT JOIN folders f ON f.id = d.folder_id AND f.account_id = d.account_id
  LEFT JOIN events e ON e.id = d.event_id AND e.account_id = d.account_id`;

export async function listDrawings(url, env, ctx) {
  const where = ['d.account_id = ?1'];
  const binds = [ctx.coll.id];
  const folder = url.searchParams.get('folder');
  const event = url.searchParams.get('event');
  const q = text(url.searchParams.get('q'), 60);
  if (folder === 'unsorted') where.push('d.folder_id IS NULL');
  else if (folder) { binds.push(folder); where.push(`d.folder_id = ?${binds.length}`); }
  if (event) { binds.push(event); where.push(`d.event_id = ?${binds.length}`); }
  if (q) {
    binds.push(`%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`);
    const p = `?${binds.length}`;
    where.push(`(d.name LIKE ${p} ESCAPE '\\' OR e.name LIKE ${p} ESCAPE '\\' OR f.name LIKE ${p} ESCAPE '\\')`);
  }
  const order = url.searchParams.get('sort') === 'drawn'
    ? 'COALESCE(d.drawn_on, substr(d.created_at, 1, 10)) DESC, d.created_at DESC'
    : 'd.created_at DESC';
  const limit = Math.min(Number(url.searchParams.get('limit')) || 500, 500);
  const { results } = await env.DB.prepare(
    `SELECT ${DRAWING_COLUMNS} ${DRAWING_FROM} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${limit}`
  ).bind(...binds).all();
  return json({ drawings: results });
}

async function getDrawing(env, ctx, id) {
  return env.DB.prepare(`SELECT ${DRAWING_COLUMNS} ${DRAWING_FROM} WHERE d.id = ?1 AND d.account_id = ?2`)
    .bind(id, ctx.coll.id).first();
}

export async function showDrawing(env, ctx, id) {
  const d = await getDrawing(env, ctx, id);
  return d ? json({ ...d, has_raw: await hasRaw(env, ctx, id) }) : error(404, 'Drawing not found.');
}

async function folderBelongs(env, ctx, folderId) {
  if (!folderId) return true;
  return !!(await env.DB.prepare('SELECT 1 FROM folders WHERE id = ?1 AND account_id = ?2').bind(folderId, ctx.coll.id).first());
}

export async function uploadDrawing(request, env, ctx) {
  const type = request.headers.get('content-type') || '';
  if (!type.startsWith('multipart/form-data')) return error(400, 'Expected a file upload.');
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_ORIGINAL + MAX_PREVIEW + 64 * 1024) return error(413, 'That picture is too large (25 MB at most).');

  const limit = limitFor(ctx.coll.plan);
  if (limit !== null && (await countDrawings(env, ctx.coll.id)) >= limit) {
    return error(403, `The free plan keeps ${limit} drawings. Export or delete some to add more.`, { code: 'limit' });
  }

  let form;
  try { form = await request.formData(); } catch { return error(400, 'Could not read the upload.'); }
  const original = form.get('original');
  const preview = form.get('preview');
  if (!(original instanceof File) || !(preview instanceof File)) return error(400, 'Missing picture.');
  if (original.size > MAX_ORIGINAL || preview.size > MAX_PREVIEW) return error(413, 'That picture is too large (25 MB at most).');

  // Check the file content, not its name: only JPEG is accepted (the browser converts every photo to JPEG).
  let orig, prev;
  try {
    orig = stripJpeg(new Uint8Array(await original.arrayBuffer()));
    prev = stripJpeg(new Uint8Array(await preview.arrayBuffer()));
  } catch {
    return error(415, 'That file is not a picture we can read.');
  }
  if (orig.width > 12000 || orig.height > 12000) return error(413, 'That picture is too large.');

  const folderId = text(form.get('folder_id'), 64);
  if (!(await folderBelongs(env, ctx, folderId))) return error(400, 'Folder not found.');
  const drawnOn = validDate(form.get('drawn_on'));
  if (drawnOn === undefined) return error(400, 'That date is not valid.');
  const name = text(form.get('name'), 80) || 'Untitled';

  const hash = await sha256(orig.bytes);
  const dupe = await env.DB.prepare('SELECT id FROM drawings WHERE account_id = ?1 AND sha256 = ?2').bind(ctx.coll.id, hash).first();
  if (dupe) return error(409, 'This drawing is already in your collection.', { code: 'duplicate', id: dupe.id });

  const eventId = await eventIdFor(env, ctx.coll.id, form.get('event'));
  const id = newId();
  const meta = { httpMetadata: { contentType: 'image/jpeg' } };
  await Promise.all([
    env.DRAWINGS.put(originalKey(ctx.coll.id, id), orig.bytes, meta),
    env.DRAWINGS.put(previewKey(ctx.coll.id, id), prev.bytes, meta),
  ]);

  // Insert only while the account is under its limit, so parallel uploads cannot pass it.
  const r = await env.DB.prepare(
    `INSERT INTO drawings (id, account_id, folder_id, event_id, name, drawn_on, source, width, height, bytes, preview_bytes, sha256, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'web', ?7, ?8, ?9, ?10, ?11, ?12
     WHERE ?13 IS NULL OR (SELECT COUNT(*) FROM drawings WHERE account_id = ?2) < ?13`
  ).bind(id, ctx.coll.id, folderId, eventId, name, drawnOn, orig.width, orig.height,
    orig.bytes.length, prev.bytes.length, hash, now(), limit).run();
  if (!r.meta.changes) {
    await env.DRAWINGS.delete([originalKey(ctx.coll.id, id), previewKey(ctx.coll.id, id)]);
    return error(403, `The free plan keeps ${limit} drawings. Export or delete some to add more.`, { code: 'limit' });
  }
  return json(await getDrawing(env, ctx, id), 201);
}

export async function updateDrawing(request, env, ctx, id) {
  const d = await readJson(request);
  if (!d) return error(400, 'bad request');
  const current = await getDrawing(env, ctx, id);
  if (!current) return error(404, 'Drawing not found.');

  const name = d.name !== undefined ? text(d.name, 80) || 'Untitled' : current.name;
  let folderId = current.folder_id;
  if (d.folder_id !== undefined) {
    folderId = text(d.folder_id, 64);
    if (!(await folderBelongs(env, ctx, folderId))) return error(400, 'Folder not found.');
  }
  let drawnOn = current.drawn_on;
  if (d.drawn_on !== undefined) {
    drawnOn = validDate(d.drawn_on);
    if (drawnOn === undefined) return error(400, 'That date is not valid.');
  }
  const eventId = d.event !== undefined ? await eventIdFor(env, ctx.coll.id, d.event) : current.event_id;

  await env.DB.prepare(
    'UPDATE drawings SET name = ?1, folder_id = ?2, event_id = ?3, drawn_on = ?4 WHERE id = ?5 AND account_id = ?6'
  ).bind(name, folderId, eventId, drawnOn, id, ctx.coll.id).run();
  return json(await getDrawing(env, ctx, id));
}

// Deletes the files as well as the row.
export async function deleteDrawing(env, ctx, id) {
  const r = await env.DB.prepare('DELETE FROM drawings WHERE id = ?1 AND account_id = ?2').bind(id, ctx.coll.id).run();
  if (!r.meta.changes) return error(404, 'Drawing not found.');
  await env.DRAWINGS.delete([originalKey(ctx.coll.id, id), previewKey(ctx.coll.id, id), rawKey(ctx.coll.id, id)]);
  return json({ ok: true });
}

// Replaces a drawing's picture with a cleaned-up version made in the browser.
// The first time, the uploaded photo is kept so "Restore original" can bring it back.
export async function replaceImage(request, env, ctx, id) {
  const d = await getDrawing(env, ctx, id);
  if (!d) return error(404, 'Drawing not found.');
  let form;
  try { form = await request.formData(); } catch { return error(400, 'Could not read the upload.'); }
  const original = form.get('original');
  const preview = form.get('preview');
  if (!(original instanceof File) || !(preview instanceof File)) return error(400, 'Missing picture.');
  if (original.size > MAX_ORIGINAL || preview.size > MAX_PREVIEW) return error(413, 'That picture is too large (25 MB at most).');
  let orig, prev;
  try {
    orig = stripJpeg(new Uint8Array(await original.arrayBuffer()));
    prev = stripJpeg(new Uint8Array(await preview.arrayBuffer()));
  } catch {
    return error(415, 'That file is not a picture we can read.');
  }
  if (orig.width > 12000 || orig.height > 12000) return error(413, 'That picture is too large.');

  const acc = ctx.coll.id;
  if (!(await env.DRAWINGS.head(rawKey(acc, id)))) {
    const current = await env.DRAWINGS.get(originalKey(acc, id));
    if (current) await env.DRAWINGS.put(rawKey(acc, id), await current.arrayBuffer(), { httpMetadata: { contentType: 'image/jpeg' } });
  }
  return storeImage(env, ctx, id, orig, prev);
}

async function storeImage(env, ctx, id, orig, prev) {
  const acc = ctx.coll.id;
  const meta = { httpMetadata: { contentType: 'image/jpeg' } };
  await Promise.all([
    env.DRAWINGS.put(originalKey(acc, id), orig.bytes, meta),
    env.DRAWINGS.put(previewKey(acc, id), prev.bytes, meta),
  ]);
  await env.DB.prepare(
    'UPDATE drawings SET width = ?1, height = ?2, bytes = ?3, preview_bytes = ?4, sha256 = ?5 WHERE id = ?6 AND account_id = ?7'
  ).bind(orig.width, orig.height, orig.bytes.length, prev.bytes.length, await sha256(orig.bytes), id, acc).run();
  return json(await getDrawing(env, ctx, id));
}

// Brings back the photo as first uploaded. The browser sends a fresh preview made from it.
export async function restoreImage(request, env, ctx, id) {
  const d = await getDrawing(env, ctx, id);
  if (!d) return error(404, 'Drawing not found.');
  const acc = ctx.coll.id;
  const raw = await env.DRAWINGS.get(rawKey(acc, id));
  if (!raw) return error(404, 'There is no earlier version of this picture.');
  let form;
  try { form = await request.formData(); } catch { return error(400, 'Could not read the upload.'); }
  const preview = form.get('preview');
  if (!(preview instanceof File) || preview.size > MAX_PREVIEW) return error(400, 'Missing preview.');
  let orig, prev;
  try {
    orig = stripJpeg(new Uint8Array(await raw.arrayBuffer()));
    prev = stripJpeg(new Uint8Array(await preview.arrayBuffer()));
  } catch {
    return error(415, 'That file is not a picture we can read.');
  }
  const res = await storeImage(env, ctx, id, orig, prev);
  await env.DRAWINGS.delete(rawKey(acc, id));
  return res;
}

// Whether a cleaned-up drawing still has its first upload kept.
export async function hasRaw(env, ctx, id) {
  return !!(await env.DRAWINGS.head(rawKey(ctx.coll.id, id)));
}

const fileName = (s) => String(s || 'Untitled').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled';

export async function serveImage(url, env, ctx, id, size) {
  const d = await getDrawing(env, ctx, id);
  if (!d) return error(404, 'Drawing not found.');
  const key = size === 'original' ? originalKey(ctx.coll.id, id)
    : size === 'raw' ? rawKey(ctx.coll.id, id) : previewKey(ctx.coll.id, id);
  const obj = await env.DRAWINGS.get(key);
  if (!obj) return error(404, 'Picture not found.');
  const headers = new Headers({
    'content-type': 'image/jpeg',
    // Private: never stored by shared caches. Revalidated each time, so a cleaned-up picture shows at once.
    'cache-control': 'private, no-cache',
    etag: obj.httpEtag,
    'x-content-type-options': 'nosniff',
  });
  if (url.searchParams.get('download') === '1') {
    const name = `${fileName(d.name)}.jpg`;
    headers.set('content-disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  }
  return new Response(obj.body, { headers });
}

// ---- export and account deletion ----

const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formulas
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Streams a ZIP with every original, filed by folder, plus the catalogue as CSV and JSON.
export async function exportArchive(env, ctx) {
  const { results } = await env.DB.prepare(
    `SELECT ${DRAWING_COLUMNS} ${DRAWING_FROM} WHERE d.account_id = ?1 ORDER BY d.created_at`
  ).bind(ctx.coll.id).all();

  const used = new Set();
  const rows = results.map((d) => {
    const folder = fileName(d.folder_name || 'Unsorted');
    let base = `${folder}/${fileName(d.name)}`;
    let path = `${base}.jpg`;
    for (let n = 2; used.has(path.toLowerCase()); n++) path = `${base} (${n}).jpg`;
    used.add(path.toLowerCase());
    return { ...d, file: path };
  });

  const catalogue = rows.map((d) => ({
    file: d.file, name: d.name, folder: d.folder_name, event: d.event_name,
    drawn_on: d.drawn_on, added_at: d.created_at, width: d.width, height: d.height,
  }));
  const header = ['file', 'name', 'folder', 'event', 'drawn_on', 'added_at', 'width', 'height'];
  const csv = [header.join(','), ...catalogue.map((c) => header.map((h) => csvCell(c[h])).join(','))].join('\r\n');
  const enc = new TextEncoder();
  const accountId = ctx.coll.id;

  async function* files() {
    yield { name: 'catalogue.csv', data: enc.encode('\ufeff' + csv) };
    yield { name: 'catalogue.json', data: enc.encode(JSON.stringify({ exported_at: now(), drawings: catalogue }, null, 2)) };
    for (const d of rows) {
      const obj = await env.DRAWINGS.get(originalKey(accountId, d.id));
      if (obj) yield { name: d.file, data: obj.body };
    }
  }

  const date = now().slice(0, 10);
  return new Response(zipStream(files()), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="crayons-on-the-wall-${date}.zip"`,
      'cache-control': 'no-store',
    },
  });
}

async function deleteAllFiles(env, accountId) {
  let cursor;
  do {
    const list = await env.DRAWINGS.list({ prefix: `${accountId}/`, cursor, limit: 1000 });
    if (list.objects.length) await env.DRAWINGS.delete(list.objects.map((o) => o.key));
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
}

// Deletes the account, its catalogue, its sessions and every stored file, straight away.
export async function deleteAccount(request, env, ctx) {
  const d = await readJson(request);
  if (!d || String(d.confirm || '').trim().toLowerCase() !== ctx.account.email) {
    return error(400, 'Type your email address to confirm.');
  }
  await deleteAccountData(env, ctx.account.id, ctx.account.email);
  return json({ ok: true }, 200, { 'set-cookie': cookie(SESSION_COOKIE, '', 0) });
}

// Deletes an account, its catalogue, its sessions and every stored file, and tells the owner.
export async function deleteAccountData(env, id, email) {
  await deleteAllFiles(env, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM drawings WHERE account_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM folders WHERE account_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM events WHERE account_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM sessions WHERE account_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM login_codes WHERE account_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM accounts WHERE id = ?1').bind(id),
    // Ends family sharing both ways: the people this account shared with, and its own place in a family.
    env.DB.prepare('DELETE FROM family_members WHERE owner_id = ?1 OR email = ?2').bind(id, email),
  ]);
  await sendEmail(env, {
    to: email,
    subject: 'Your Crayons on the Wall account is deleted',
    text: `Your Crayons on the Wall account, its drawings and its folders have been deleted.

Thank you for trying Crayons on the Wall.`,
  }).catch(() => {});
}
