// Crayons on the Wall collection dashboard. Plain JavaScript, no third-party code.
// All text the parent typed is put on the page with textContent, never as HTML.
'use strict';

const main = document.getElementById('main');
const topnav = document.getElementById('topnav');
const COLOURS = ['sun', 'pink', 'sky', 'mint', 'purple', 'wall'];
let me = null;

// ---------- helpers ----------

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'style') el.style.cssText = v; // CSSOM, allowed by the page's CSP
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function render(...nodes) {
  main.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false));
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

let toastTimer;
function toast(msg, ms = 3000) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

class ApiError extends Error {
  constructor(status, body) { super(body.error || 'Something went wrong.'); this.status = status; this.body = body; }
}

// fetch with a time limit, so a stuck request shows an error instead of loading forever.
async function fetchWithin(path, opts, ms = 20000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(path, { ...opts, signal: ac.signal }); }
  catch (x) {
    const e = new Error(x.name === 'AbortError'
      ? `The server took more than ${ms / 1000} seconds to answer (${path}).`
      : `Couldn't reach the server (${path}). Check your connection, or turn off browser shields or ad blockers for this site.`);
    e.status = 0; e.body = {}; throw e;
  } finally { clearTimeout(t); }
}

// Shown instead of an endless "Loading…" when the first request fails.
function showLoadError(x) {
  const preview = x && x.status === 503 && location.hostname !== 'crayonsonthewall.com';
  const status = x && x.status && !preview ? ` (error ${x.status})` : '';
  render(h('div', { class: 'narrow card' },
    h('h1', null, preview ? 'This is a test link' : 'This page could not load'),
    h('p', null, ((x && x.message) || 'Something went wrong.') + status),
    preview
      ? h('a', { class: 'btn', href: 'https://crayonsonthewall.com/app/' }, 'Open my collection')
      : h('button', { type: 'button', class: 'btn', onclick: () => location.reload() }, 'Try again')));
}

async function api(path, { method = 'GET', body, form } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (form) opts.body = form;
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
  const res = await fetchWithin(path, opts, form ? 300000 : 20000);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth/')) { me = null; showSignIn(inviteEmail()); throw new ApiError(401, data); }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const fmtDate = (iso) => iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso)
  .toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const preview = (id) => `/api/drawings/${id}/preview`;

// A button that asks for a second tap instead of a pop-up dialog.
function confirmButton(label, confirmLabel, action, cls = 'btn danger small') {
  let armed = false, timer;
  const b = h('button', { type: 'button', class: cls }, label);
  b.addEventListener('click', async () => {
    if (!armed) {
      armed = true; b.textContent = confirmLabel;
      timer = setTimeout(() => { armed = false; b.textContent = label; }, 4000);
      return;
    }
    clearTimeout(timer); b.disabled = true;
    try { await action(); } catch (e) { toast(e.message); b.disabled = false; armed = false; b.textContent = label; }
  });
  return b;
}

function tile(d) {
  const sub = [d.event_name, d.drawn_on ? fmtDate(d.drawn_on) : null].filter(Boolean).join(' · ') || d.folder_name || 'Unsorted';
  return h('a', { class: 'tile', href: `#/drawing/${d.id}` },
    h('img', { src: preview(d.id), alt: d.name, loading: 'lazy', width: 150, height: 150 }),
    h('b', null, d.name), h('span', null, sub));
}

function grid(drawings, emptyText) {
  if (!drawings.length) return h('p', { class: 'empty' }, emptyText);
  return h('div', { class: 'grid' }, drawings.map(tile));
}

function meter() {
  if (!me || me.limit == null) return null;
  const pct = Math.min(100, Math.round((me.count / me.limit) * 100));
  return h('div', { class: `meter${me.count >= me.limit ? ' full' : ''}` },
    h('div', { class: 'small-text' }, `${me.count} of ${me.limit} drawings on the free plan`),
    h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': me.limit, 'aria-valuenow': me.count, 'aria-label': 'Drawings stored' },
      h('span', { style: `width:${pct}%` })));
}

async function refreshMe() { me = await api('/api/me'); return me; }

// ---------- sign in ----------

// The ad or website that brought this visitor (set by /src.js), so a new account is credited to it.
function signupSource() {
  try { return JSON.parse(sessionStorage.getItem('cotw_src') || 'null') || undefined; } catch { return undefined; }
}

// The page to open after signing in, such as "make/card" from the homepage, or '' for the collection.
// It goes into the emailed link too, which may open in another browser.
const nextPage = () => (/^#\/(make(?:\/[a-z]+)?|patterns)(?:\?|$)/.exec(location.hash) || [])[1] || '';

// A family invite links to /app/?email=..., so the invited address is already filled in.
function inviteEmail() {
  return new URLSearchParams(location.search).get('email') || '';
}

function showSignIn(prefill = '') {
  topnav.hidden = true;
  const err = h('p', { class: 'err', role: 'alert' });
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'email', required: true, value: prefill });
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Continue with email');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true;
      try {
        const r = await api('/api/auth/request', { method: 'POST', body: { email: email.value, source: signupSource(), next: nextPage() } });
        if (r.signed_in) { await refreshMe(); if (!nextPage()) location.hash = '#/'; route(); }
        else showCode(email.value.trim().toLowerCase());
      } catch (x) { err.textContent = x.message; btn.disabled = false; }
    },
  },
  h('label', null, 'Your email address', email),
  err, btn);

  render(h('div', { class: 'narrow card' },
    h('h1', null, 'Sign in or create your account'),
    h('ul', { class: 'perks', style: 'margin-top:16px' },
      h('li', null, 'Snap and keep every drawing in one private place')),
    form,
    h('p', { class: 'muted small-text', style: 'margin-top:12px' }, "Your collection is linked to your email address, so there's no password to remember. Pop it in and we'll send you a code. New here? We'll set up your family's collection the moment you sign in."),
    h('p', { class: 'muted small-text' }, 'We never ask for details about your children. ', h('a', { href: '/privacy', target: '_blank' }, 'Privacy notice'), '.')));
  email.focus();
}

function showCode(email) {
  const err = h('p', { class: 'err', role: 'alert' });
  const code = h('input', { class: 'code', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6}', maxlength: 6, required: true, 'aria-label': '6-digit code' });
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Sign in');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true;
      try {
        await api('/api/auth/verify', { method: 'POST', body: { email, code: code.value, source: signupSource() } });
        await start();
      } catch (x) { err.textContent = x.message; btn.disabled = false; code.select(); }
    },
  }, code, err, btn);
  // Signs in by itself once all 6 digits are in (typed, pasted or filled in by the phone).
  code.addEventListener('input', () => {
    code.value = code.value.replace(/\D/g, '').slice(0, 6);
    if (code.value.length === 6 && !btn.disabled) form.requestSubmit();
  });

  render(h('div', { class: 'narrow card' },
    h('h1', null, 'Check your email'),
    h('p', { class: 'muted' }, `We sent an email to ${email}. Tap the button in it, or type the 6-digit code here. After that, this device stays signed in for 30 days.`),
    form,
    h('div', { class: 'row' },
      h('button', { class: 'btn link', type: 'button', onclick: () => showSignIn(email) }, 'Use a different email'),
      h('button', {
        class: 'btn link', type: 'button', onclick: async (e) => {
          e.target.disabled = true;
          try { await api('/api/auth/request', { method: 'POST', body: { email, source: signupSource(), next: nextPage() } }); toast('New code sent.'); }
          catch (x) { toast(x.message); }
          setTimeout(() => { e.target.disabled = false; }, 30000);
        },
      }, 'Send a new code'))));
  code.focus();
}

// ---------- home ----------

async function folderData() {
  const [{ folders, unsorted }, { events }] = await Promise.all([api('/api/folders'), api('/api/events')]);
  return { folders, unsorted, events };
}

function newFolderCard(onCreated) {
  const card = h('button', { type: 'button', class: 'folder new' }, '+ New folder');
  card.addEventListener('click', () => {
    const input = h('input', { 'aria-label': 'Folder name', maxlength: 60, placeholder: 'Folder name', required: true });
    const form = h('form', {
      class: 'folder c-unsorted',
      onsubmit: async (e) => {
        e.preventDefault();
        try { const f = await api('/api/folders', { method: 'POST', body: { name: input.value } }); onCreated(f); }
        catch (x) { toast(x.message); }
      },
    }, input, h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'submit' }, 'Create')));
    card.replaceWith(form);
    input.focus();
  });
  return card;
}

async function showHome() {
  const [{ folders, unsorted, events }, recent] = await Promise.all([
    folderData(), api('/api/drawings?limit=12'), refreshMe()]);

  const folderCards = h('div', { class: 'folders' },
    unsorted ? h('a', { class: 'folder c-unsorted', href: '#/folder/unsorted' }, h('b', null, 'Unsorted'), h('span', null, plural(unsorted, 'drawing', 'drawings'))) : null,
    folders.map((f) => h('a', { class: `folder c-${f.colour}`, href: `#/folder/${f.id}` },
      f.cover ? h('img', { src: preview(f.cover), alt: '' }) : null,
      h('b', null, f.name), h('span', null, plural(f.count, 'drawing', 'drawings')))),
    newFolderCard((f) => { location.hash = `#/folder/${f.id}`; }));

  render(
    h('h1', null, me.shared_by ? 'Family collection' : 'Your collection'),
    me.shared_by ? h('p', { class: 'muted small-text' }, `Shared with you by ${me.shared_by}.`) : null,
    h('a', { class: 'add-hero', href: '#/add' },
      h('span', { class: 'add-plus', 'aria-hidden': 'true' }, '+'),
      h('b', null, 'Add photos'),
      h('span', null, 'Snap a drawing or pick photos from your phone. Folders are optional.')),
    meter(),
    h('h2', null, 'Folders'),
    h('p', { class: 'muted small-text' }, 'Name folders however you like. We never ask what they mean.'),
    folderCards,
    events.length ? [h('h2', null, 'Events'),
      h('ul', { class: 'chips' }, events.map((e) => h('li', null, h('a', { class: 'chip', href: `#/event/${e.id}` }, e.name, ' ', h('small', null, e.count)))))] : null,
    h('h2', null, 'Recently added'),
    grid(recent.drawings, 'No drawings yet. Add your first one to start your collection.'));
}

// ---------- folder and event pages ----------

async function showFolder(id) {
  const unsortedView = id === 'unsorted';
  const [{ folders }, { drawings }] = await Promise.all([api('/api/folders'), api(`/api/drawings?folder=${id}`)]);
  const folder = unsortedView ? { id: 'unsorted', name: 'Unsorted', colour: 'unsorted' } : folders.find((f) => f.id === id);
  if (!folder) { render(h('p', { class: 'empty' }, 'This folder no longer exists. ', h('a', { href: '#/' }, 'Back to your collection'))); return; }

  // Filter by event, within this folder.
  const eventNames = new Map();
  for (const d of drawings) if (d.event_id) eventNames.set(d.event_id, d.event_name);
  let filter = null;
  const gridBox = h('div');
  const draw = () => gridBox.replaceChildren(grid(filter ? drawings.filter((d) => d.event_id === filter) : drawings,
    unsortedView ? 'Nothing to sort. New drawings without a folder land here.' : 'No drawings in this folder yet.'));
  const chips = eventNames.size ? h('ul', { class: 'chips', 'aria-label': 'Filter by event' },
    [['', 'All'], ...eventNames].map(([eid, name]) => {
      const c = h('button', { type: 'button', class: 'chip', 'aria-pressed': String((filter || '') === eid) }, name);
      c.addEventListener('click', () => {
        filter = eid || null;
        chips.querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', 'false'));
        c.setAttribute('aria-pressed', 'true'); draw();
      });
      return h('li', null, c);
    })) : null;
  draw();

  const title = h('h1', null, folder.name);
  const tools = unsortedView ? null : folderTools(folder, title);
  render(
    h('p', null, h('a', { href: '#/' }, '← Your collection')),
    h('div', { class: 'row spread' }, title,
      h('div', { class: 'row' },
        drawings.length ? h('a', { class: 'btn ghost small', href: `#/book?folder=${folder.id}` }, '📖 Make a storybook') : null,
        h('a', { class: 'btn small', href: `#/add?folder=${folder.id}` }, 'Add to this folder'))),
    h('p', { class: 'muted' }, plural(drawings.length, 'drawing', 'drawings')),
    chips, h('div', { style: 'height:14px' }), gridBox, tools);
}

function folderTools(folder, title) {
  const name = h('input', { value: folder.name, maxlength: 60, 'aria-label': 'Folder name' });
  const swatches = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Colour' },
    COLOURS.map((c) => {
      const s = h('button', { type: 'button', class: `swatch c-${c}`, 'aria-label': c, 'aria-pressed': String(c === folder.colour) });
      s.addEventListener('click', async () => {
        await api(`/api/folders/${folder.id}`, { method: 'PATCH', body: { colour: c } });
        swatches.querySelectorAll('.swatch').forEach((x) => x.setAttribute('aria-pressed', 'false'));
        s.setAttribute('aria-pressed', 'true'); toast('Colour changed.');
      });
      return s;
    }));
  return h('section', { class: 'block card' },
    h('h2', { style: 'margin-top:0' }, 'Folder settings'),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        try { const f = await api(`/api/folders/${folder.id}`, { method: 'PATCH', body: { name: name.value } }); title.textContent = f.name; toast('Folder renamed.'); }
        catch (x) { toast(x.message); }
      },
    }, h('label', null, 'Name', h('div', { class: 'row' }, name, h('button', { class: 'btn small', type: 'submit' }, 'Rename')))),
    h('p', { style: 'margin-top:12px;font-weight:600' }, 'Colour'), swatches,
    h('p', { class: 'muted small-text', style: 'margin-top:16px' }, 'Deleting a folder keeps its drawings. They move to Unsorted.'),
    confirmButton('Delete folder', 'Tap again to delete', async () => {
      await api(`/api/folders/${folder.id}`, { method: 'DELETE' }); toast('Folder deleted.'); location.hash = '#/';
    }));
}

async function showEvent(id) {
  const [{ events }, { drawings }] = await Promise.all([api('/api/events'), api(`/api/drawings?event=${id}&sort=drawn`)]);
  const ev = events.find((e) => e.id === id);
  if (!ev) { render(h('p', { class: 'empty' }, 'This event no longer exists. ', h('a', { href: '#/' }, 'Back to your collection'))); return; }
  const title = h('h1', null, ev.name);
  const name = h('input', { value: ev.name, maxlength: 60, 'aria-label': 'Event name' });
  render(
    h('p', null, h('a', { href: '#/' }, '← Your collection')),
    h('div', { class: 'row spread' }, title,
      drawings.length ? h('a', { class: 'btn ghost small', href: `#/book?event=${id}` }, '📖 Make a storybook') : null),
    h('p', { class: 'muted' }, `${plural(drawings.length, 'drawing', 'drawings')}, from every folder`),
    grid(drawings, 'No drawings with this event.'),
    h('section', { class: 'block card' },
      h('h2', { style: 'margin-top:0' }, 'Event settings'),
      h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          try { const r = await api(`/api/events/${id}`, { method: 'PATCH', body: { name: name.value } }); title.textContent = r.name; toast('Event renamed.'); }
          catch (x) { toast(x.message); }
        },
      }, h('label', null, 'Name', h('div', { class: 'row' }, name, h('button', { class: 'btn small', type: 'submit' }, 'Rename')))),
      h('p', { class: 'muted small-text', style: 'margin-top:16px' }, 'Deleting an event keeps its drawings. They just lose this label.'),
      confirmButton('Delete event', 'Tap again to delete', async () => {
        await api(`/api/events/${id}`, { method: 'DELETE' }); toast('Event deleted.'); location.hash = '#/';
      })));
}

// ---------- shared fields: folder, event, date ----------

function folderSelect(folders, selected) {
  return h('select', { name: 'folder' },
    h('option', { value: '' }, 'Unsorted'),
    folders.map((f) => h('option', { value: f.id, selected: f.id === selected }, f.name)),
    h('option', { value: '__new' }, '+ New folder…'));
}

// Handles "+ New folder…" in a folder select: asks for a name inline and creates it.
function wireNewFolder(select, folders) {
  let last = select.value;
  select.addEventListener('change', () => {
    if (select.value !== '__new') { last = select.value; return; }
    const input = h('input', { maxlength: 60, placeholder: 'New folder name', 'aria-label': 'New folder name' });
    const create = h('button', { type: 'button', class: 'btn small' }, 'Create');
    const box = h('div', { class: 'row' }, input, create);
    select.after(box); select.value = last; input.focus();
    const go = async () => {
      try {
        const f = await api('/api/folders', { method: 'POST', body: { name: input.value } });
        folders.push(f);
        select.insertBefore(h('option', { value: f.id }, f.name), select.lastElementChild);
        select.value = f.id; last = f.id; box.remove();
      } catch (x) { toast(x.message); }
    };
    create.addEventListener('click', go);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  });
}

// Optional event: a dropdown of events used before, plus "+ New event…" to type a new one.
function eventPicker(events, value = '') {
  const select = h('select', { name: 'event' },
    h('option', { value: '' }, 'No event'),
    events.map((e) => h('option', { value: e.name, selected: e.name === value }, e.name)),
    h('option', { value: '__new' }, '+ New event…'));
  const input = h('input', { maxlength: 60, placeholder: 'e.g. Summer holiday 2026', 'aria-label': 'New event name', hidden: true });
  select.addEventListener('change', () => {
    input.hidden = select.value !== '__new';
    if (!input.hidden) input.focus();
  });
  return { el: h('div', { style: 'display:grid;gap:8px' }, select, input),
    value: () => (select.value === '__new' ? input.value.trim() : select.value) };
}

function eventInput(events, value = '') {
  const listId = 'events-list';
  const input = h('input', { name: 'event', list: listId, maxlength: 60, value, placeholder: 'e.g. Summer holiday 2026', autocomplete: 'off' });
  const list = h('datalist', { id: listId }, events.map((e) => h('option', { value: e.name })));
  return { input, list };
}

// ---------- drawing page ----------

async function showDrawing(id) {
  let d;
  try { d = await api(`/api/drawings/${id}`); }
  catch (x) { if (x.status === 404) { render(h('p', { class: 'empty' }, 'This drawing no longer exists. ', h('a', { href: '#/' }, 'Back to your collection'))); return; } throw x; }
  const { folders, events } = await folderData();

  const name = h('input', { name: 'name', value: d.name, maxlength: 80, required: true });
  const folder = folderSelect(folders, d.folder_id);
  wireNewFolder(folder, folders);
  const ev = eventPicker(events, d.event_name || '');
  const date = h('input', { type: 'date', name: 'drawn_on', value: d.drawn_on || '', max: new Date().toISOString().slice(0, 10) });
  const save = h('button', { class: 'btn', type: 'submit' }, 'Save');
  const back = d.folder_id ? `#/folder/${d.folder_id}` : '#/folder/unsorted';

  render(
    h('p', null, h('a', { href: back }, `← ${d.folder_name || 'Unsorted'}`)),
    h('div', { class: 'detail' },
      h('a', { href: `/api/drawings/${d.id}/original`, target: '_blank', title: 'Open full size' },
        h('img', { src: preview(d.id), alt: d.name, width: d.width, height: d.height })),
      h('div', null,
        h('form', {
          onsubmit: async (e) => {
            e.preventDefault(); save.disabled = true;
            try {
              await api(`/api/drawings/${d.id}`, { method: 'PATCH', body: {
                name: name.value, folder_id: folder.value || null, event: ev.value(), drawn_on: date.value || null,
              } });
              toast('Saved.');
            } catch (x) { toast(x.message); }
            save.disabled = false;
          },
        },
        h('label', null, 'Name', name),
        h('label', null, 'Event', h('span', { class: 'hint' }, 'Optional.'), ev.el),
        h('label', null, 'Folder', folder),
        h('label', null, 'Date', date),
        save),
        h('p', { class: 'muted small-text', style: 'margin-top:16px' },
          `Added ${fmtDate(d.created_at)}${d.width ? ` · ${d.width} × ${d.height}` : ''}`),
        h('div', { class: 'row', style: 'margin-top:8px' },
          h('a', { class: 'btn small', href: `#/drawing/${d.id}/clean` }, '✨ Clean up'),
          h('a', { class: 'btn small', href: `#/drawing/${d.id}/poster` }, '🖨 Photo poster'),
          h('a', { class: 'btn small', href: `#/make/poster?d=${d.id}` }, '🎨 Posters, cards and patterns'),
          d.has_raw ? h('button', {
            type: 'button', class: 'btn ghost small',
            onclick: async (e) => {
              e.target.disabled = true;
              try {
                const blob = await (await fetch(`/api/drawings/${d.id}/raw`)).blob();
                const bmp = await createImageBitmap(blob);
                const form = new FormData();
                form.append('preview', await toJpeg(bmp, PREVIEW_EDGE, 0.82), 'preview.jpg');
                await api(`/api/drawings/${d.id}/restore`, { method: 'POST', form });
                toast('Original photo restored.'); showDrawing(d.id);
              } catch (x) { toast(x.message); e.target.disabled = false; }
            },
          }, 'Restore original') : null,
          h('a', { class: 'btn ghost small', href: `/api/drawings/${d.id}/original?download=1` }, 'Download'),
          confirmButton('Delete', 'Tap again to delete', async () => {
            await api(`/api/drawings/${d.id}`, { method: 'DELETE' });
            toast('Drawing deleted.'); location.hash = back;
          })))));
}

// ---------- adding drawings ----------

// Originals are capped at 10 megapixels (free plan, for now): bigger photos are scaled down
// on the device, keeping their shape, instead of being turned away.
const MAX_EDGE = 6000, MAX_PIXELS = 10e6, PREVIEW_EDGE = 900;

const fitScale = (w, h, maxEdge, maxPixels = Infinity) =>
  Math.min(1, maxEdge / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));

function toJpeg(bitmap, maxEdge, quality, maxPixels) {
  const scale = fitScale(bitmap.width, bitmap.height, maxEdge, maxPixels);
  const w = Math.max(1, Math.floor(bitmap.width * scale)), hgt = Math.max(1, Math.floor(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = hgt;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, hgt); // transparent PNGs get a paper-white background
  g.drawImage(bitmap, 0, 0, w, hgt);
  return new Promise((resolve, reject) => canvas.toBlob((b) => b ? resolve(b) : reject(new Error('Could not read this picture.')), 'image/jpeg', quality));
}

// Re-drawing the photo on a canvas keeps only the pixels: location, camera and date
// metadata never leave the device.
async function prepare(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('This browser cannot read that picture. Try a JPEG or PNG.'); }
  const [original, small] = await Promise.all([toJpeg(bitmap, MAX_EDGE, 0.92, MAX_PIXELS), toJpeg(bitmap, PREVIEW_EDGE, 0.82)]);
  bitmap.close && bitmap.close();
  return { original, small };
}

const localToday = () => { const t = new Date(); return new Date(t - t.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const defaultName = () => `Drawing, ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;

async function showAdd(params) {
  const [{ folders, events }] = await Promise.all([folderData(), refreshMe()]);
  const room = me.limit == null ? Infinity : Math.max(0, me.limit - me.count);

  if (room === 0) {
    render(h('h1', null, 'Add photos'), meter(),
      h('div', { class: 'card', style: 'margin-top:16px' },
        h('p', null, `Your free collection holds ${me.limit} drawings, and it's full.`),
        h('p', { class: 'muted' }, 'You can download your collection and delete some drawings to make room. Paid plans with unlimited drawings are coming soon.'),
        h('a', { class: 'btn ghost', href: '#/settings' }, 'Go to export')));
    return;
  }

  // Step 1: photos upload as soon as they are picked, into Unsorted.
  // Step 2: tag them (name, folder, event, date) afterwards, or skip and sort later.
  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true });
  const list = h('div', { class: 'uploads' });
  const note = h('p', { class: 'muted small-text' });
  const tagBox = h('div');
  const saved = [];
  let queue = Promise.resolve(), pending = 0, used = 0, stopped = false;

  const showTagStep = () => {
    if (pending || !saved.length) { tagBox.replaceChildren(); return; }
    const folder = folderSelect(folders, params.get('folder') || '');
    wireNewFolder(folder, folders);
    const ev = eventPicker(events);
    const today = localToday();
    const date = h('input', { type: 'date', name: 'drawn_on', value: today, max: today });
    const err = h('p', { class: 'err', role: 'alert' });
    const btn = h('button', { class: 'btn', type: 'button' }, 'Done');
    btn.addEventListener('click', async () => {
      btn.disabled = true; err.textContent = '';
      try {
        for (const item of saved) {
          const body = { name: item.name.value };
          if (folder.value && folder.value !== '__new') body.folder_id = folder.value;
          if (ev.value()) body.event = ev.value();
          body.drawn_on = date.value || null;
          await api(`/api/drawings/${item.id}`, { method: 'PATCH', body });
        }
        toast(`${plural(saved.length, 'photo', 'photos')} saved.`);
        location.hash = folder.value && folder.value !== '__new' ? `#/folder/${folder.value}` : '#/folder/unsorted';
      } catch (x) { err.textContent = x.message; btn.disabled = false; }
    });
    tagBox.replaceChildren(h('div', { class: 'card', style: 'margin-top:16px;display:grid;gap:14px' },
      h('h2', { style: 'margin:0' }, `✓ ${plural(saved.length, 'photo', 'photos')} saved`),
      h('p', { class: 'muted', style: 'margin:0' }, 'Your photos are already safe. Add details if you like, then tap Done. Everything here is optional.'),
      h('label', null, 'Folder', folder),
      h('label', null, 'Event', ev.el),
      h('label', null, 'Date', date),
      err,
      h('div', { class: 'row' }, btn, h('button', { type: 'button', class: 'btn ghost', onclick: () => fileInput.click() }, 'Add more photos'))));
  };

  const upload = async (item) => {
    const p = await item.ready;
    if (!p || stopped) { pending--; showTagStep(); return; }
    item.status.textContent = 'Uploading…';
    const form = new FormData();
    form.append('original', p.original, 'original.jpg');
    form.append('preview', p.small, 'preview.jpg');
    form.append('name', item.name.value);
    form.append('folder_id', params.get('folder') || '');
    form.append('drawn_on', localToday());
    try {
      const d = await api('/api/drawings', { method: 'POST', form });
      item.id = d.id; saved.push(item); item.row.classList.add('done');
      item.status.textContent = 'Saved';
    } catch (x) {
      item.row.classList.add('failed');
      item.status.textContent = x.message;
      if (x.body && x.body.code === 'limit') stopped = true;
    }
    pending--; showTagStep();
  };

  fileInput.addEventListener('change', () => {
    const files = [...fileInput.files];
    const take = files.slice(0, Math.max(0, room - used));
    used += take.length;
    note.textContent = files.length > take.length
      ? `Only ${plural(take.length, 'more photo fits', 'more photos fit')} on the free plan, so the rest were left out.` : '';
    for (const file of take) {
      const name = h('input', { value: defaultName(), maxlength: 80, 'aria-label': 'Photo name' });
      const status = h('span', { class: 'status' }, 'Preparing…');
      const img = h('img', { alt: '' });
      const row = h('div', { class: 'upload' }, img, h('div', { style: 'display:grid;gap:6px' }, name, status));
      const item = { name, status, row };
      item.ready = prepare(file).then((p) => { img.src = URL.createObjectURL(p.small); return p; },
        (e) => { status.textContent = e.message; row.classList.add('failed'); return null; });
      list.append(row);
      pending++;
      queue = queue.then(() => upload(item));
    }
    fileInput.value = '';
    showTagStep();
  });

  render(
    h('p', null, h('a', { href: '#/' }, '← Your collection')),
    h('h1', null, 'Add photos'),
    meter(),
    h('label', { class: 'drop big', style: 'margin-top:16px;position:relative' },
      fileInput,
      h('span', { class: 'add-plus', 'aria-hidden': 'true' }, '+'),
      h('b', null, 'Take a photo or choose pictures'),
      h('span', { class: 'muted small-text' }, 'They upload straight away. You can tag them after. Location and camera details are removed on your device first.')),
    note, list, tagBox);
}

// ---------- clean up a photo ----------
// Everything runs on the device: rotate, straighten, crop, and whiten the paper so the
// drawing looks scanned. Saving replaces the picture; the first upload is kept to restore.

function paperStats(data) {
  // Luminance histogram, then the colour of the brightest 15% (the paper) and the darkest 1% (ink).
  const hist = new Uint32Array(256);
  const n = data.length / 4;
  for (let i = 0; i < data.length; i += 4) hist[(data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8]++;
  const at = (p) => { let c = 0; for (let v = 0; v < 256; v++) { c += hist[v]; if (c >= n * p) return v; } return 255; };
  const lo = at(0.01), hi = at(0.85);
  let r = 0, g = 0, b = 0, k = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (((data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8) >= hi) { r += data[i]; g += data[i + 1]; b += data[i + 2]; k++; }
  }
  return { lo, paper: k ? [r / k, g / k, b / k] : [255, 255, 255] };
}

function adjust(img, stats, opt) {
  const d = img.data;
  const lut = [0, 1, 2].map((ch) => {
    const t = new Uint8ClampedArray(256);
    const white = opt.whiten ? Math.max(stats.paper[ch], stats.lo + 20) : 255;
    const black = opt.whiten ? stats.lo * 0.8 : 0;
    const c = 1 + opt.contrast / 100, br = opt.brightness * 1.5;
    for (let v = 0; v < 256; v++) {
      let x = ((v - black) / (white - black)) * 255;
      x = (x - 128) * c + 128 + br;
      t[v] = x;
    }
    return t;
  });
  for (let i = 0; i < d.length; i += 4) { d[i] = lut[0][d[i]]; d[i + 1] = lut[1][d[i + 1]]; d[i + 2] = lut[2][d[i + 2]]; }
  return img;
}

// Draws the source rotated (quarter turns + straighten angle) and cropped, at the given scale.
function compose(src, opt, scale) {
  const q = ((opt.turns % 4) + 4) % 4;
  const rw = q % 2 ? src.height : src.width, rh = q % 2 ? src.width : src.height;
  const a = (opt.angle * Math.PI) / 180;
  // Zoom in just enough that straightening leaves no empty corners.
  const fill = Math.abs(Math.cos(a)) + Math.abs(Math.sin(a)) * Math.max(rw / rh, rh / rw);
  const cw = Math.max(1, Math.round(rw * scale * opt.crop.w)), chh = Math.max(1, Math.round(rh * scale * opt.crop.h));
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = chh;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cw, chh);
  g.translate(-opt.crop.x * rw * scale, -opt.crop.y * rh * scale);
  g.translate((rw * scale) / 2, (rh * scale) / 2);
  g.rotate(q * Math.PI / 2 + a);
  g.scale(scale * fill, scale * fill);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  return canvas;
}

async function showCleanup(id) {
  const d = await api(`/api/drawings/${id}`);
  render(h('p', { class: 'muted' }, 'Opening the photo…'));
  // Start from the first upload if there is one, so cleaning twice doesn't stack.
  const blob = await (await fetch(`/api/drawings/${id}/${d.has_raw ? 'raw' : 'original'}`)).blob();
  const full = await createImageBitmap(blob);
  const small = await createImageBitmap(full, { resizeWidth: Math.round(full.width * Math.min(1, 1000 / Math.max(full.width, full.height))) });

  const opt = { turns: 0, angle: 0, whiten: true, brightness: 0, contrast: 10, crop: { x: 0, y: 0, w: 1, h: 1 } };
  let stats = null;
  const view = h('canvas', { class: 'clean-canvas' });
  const box = h('div', { class: 'crop-box' }, ...['nw', 'ne', 'sw', 'se'].map((k) => h('span', { class: `handle ${k}`, 'data-h': k })));
  const stage = h('div', { class: 'clean-stage' }, view, box);

  // The preview shows the whole rotated photo with the crop box on top; the crop is applied on save.
  const draw = () => {
    const full1 = { ...opt, crop: { x: 0, y: 0, w: 1, h: 1 } };
    const c = compose(small, full1, 1);
    const g = c.getContext('2d');
    const img = g.getImageData(0, 0, c.width, c.height);
    if (!stats) stats = paperStats(img.data);
    g.putImageData(adjust(img, stats, opt), 0, 0);
    view.width = c.width; view.height = c.height;
    view.getContext('2d').drawImage(c, 0, 0);
    placeBox();
  };
  const placeBox = () => {
    Object.assign(box.style, { left: `${opt.crop.x * 100}%`, top: `${opt.crop.y * 100}%`, width: `${opt.crop.w * 100}%`, height: `${opt.crop.h * 100}%` });
  };

  // Drag the box to move it, or a corner to resize it.
  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    box.setPointerCapture(e.pointerId);
    drag = { h: e.target.dataset.h || 'move', x: e.clientX, y: e.clientY, c: { ...opt.crop } };
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = view.getBoundingClientRect();
    const dx = (e.clientX - drag.x) / r.width, dy = (e.clientY - drag.y) / r.height;
    const c = { ...drag.c }, min = 0.1;
    if (drag.h === 'move') {
      c.x = Math.min(1 - c.w, Math.max(0, c.x + dx)); c.y = Math.min(1 - c.h, Math.max(0, c.y + dy));
    } else {
      if (drag.h.includes('w')) { const nx = Math.min(c.x + c.w - min, Math.max(0, c.x + dx)); c.w += c.x - nx; c.x = nx; }
      if (drag.h.includes('e')) c.w = Math.min(1 - c.x, Math.max(min, c.w + dx));
      if (drag.h.includes('n')) { const ny = Math.min(c.y + c.h - min, Math.max(0, c.y + dy)); c.h += c.y - ny; c.y = ny; }
      if (drag.h.includes('s')) c.h = Math.min(1 - c.y, Math.max(min, c.h + dy));
    }
    opt.crop = c; placeBox();
  });
  box.addEventListener('pointerup', () => { drag = null; });

  const slider = (label, key, min, max) => {
    const input = h('input', { type: 'range', min, max, step: key === 'angle' ? 0.5 : 1, value: opt[key] });
    input.addEventListener('input', () => { opt[key] = Number(input.value); if (key === 'angle') stats = null; draw(); });
    return h('label', null, label, input);
  };
  const whiten = h('input', { type: 'checkbox', checked: true });
  whiten.addEventListener('change', () => { opt.whiten = whiten.checked; draw(); });
  const turn = (n) => h('button', { type: 'button', class: 'btn ghost small', onclick: () => {
    opt.turns += n; opt.crop = { x: 0, y: 0, w: 1, h: 1 }; stats = null; draw();
  } }, n < 0 ? '↺ Rotate left' : '↻ Rotate right');
  const err = h('p', { class: 'err', role: 'alert' });
  const save = h('button', { type: 'button', class: 'btn' }, 'Save cleaned photo');
  save.addEventListener('click', async () => {
    save.disabled = true; save.textContent = 'Saving…'; err.textContent = '';
    try {
      const scale = fitScale(full.width, full.height, MAX_EDGE, MAX_PIXELS);
      const c = compose(full, opt, scale);
      const g = c.getContext('2d');
      g.putImageData(adjust(g.getImageData(0, 0, c.width, c.height), stats, opt), 0, 0);
      const form = new FormData();
      form.append('original', await toJpeg(c, MAX_EDGE, 0.92, MAX_PIXELS), 'original.jpg');
      form.append('preview', await toJpeg(c, PREVIEW_EDGE, 0.82), 'preview.jpg');
      await api(`/api/drawings/${id}/image`, { method: 'PUT', form });
      toast('Photo cleaned up.');
      location.hash = `#/drawing/${id}`;
    } catch (x) { err.textContent = x.message; save.disabled = false; save.textContent = 'Save cleaned photo'; }
  });

  render(
    h('p', null, h('a', { href: `#/drawing/${id}` }, `← ${d.name}`)),
    h('h1', null, 'Clean up'),
    h('div', { class: 'detail', style: 'margin-top:16px' },
      stage,
      h('div', { class: 'card', style: 'display:grid;gap:14px' },
        h('p', { class: 'muted', style: 'margin:0' }, 'Drag the corners to crop. Everything happens on your device.'),
        h('div', { class: 'row' }, turn(-1), turn(1)),
        slider('Straighten', 'angle', -15, 15),
        h('label', { class: 'check' }, whiten, h('span', null, 'Whiten the paper')),
        slider('Brightness', 'brightness', -40, 40),
        slider('Contrast', 'contrast', -30, 60),
        err,
        h('div', { class: 'row' }, save, h('a', { class: 'btn ghost', href: `#/drawing/${id}` }, 'Cancel')),
        h('p', { class: 'muted small-text', style: 'margin:0' }, 'Your first photo is kept, so you can restore it any time.'))));
  draw();
}

// ---------- search ----------

async function showSearch(params) {
  const q = params.get('q') || '';
  const input = h('input', { type: 'search', value: q, placeholder: 'Name, event or folder', 'aria-label': 'Search' });
  const results = h('div');
  render(
    h('h1', null, 'Search'),
    h('form', {
      style: 'margin:16px 0;max-width:520px',
      onsubmit: (e) => { e.preventDefault(); location.hash = `#/search?q=${encodeURIComponent(input.value)}`; },
    }, h('div', { class: 'row' }, input, h('button', { class: 'btn', type: 'submit' }, 'Search'))),
    results);
  input.focus();
  if (q.trim()) {
    const { drawings } = await api(`/api/drawings?q=${encodeURIComponent(q)}`);
    results.replaceChildren(h('p', { class: 'muted' }, plural(drawings.length, 'drawing', 'drawings')), grid(drawings, 'Nothing matches that.'));
  }
}

// ---------- settings ----------

// Says whether the invite email went out. If not, the invite still works: they sign in with that email.
function inviteToast(addr, r) {
  toast(r.email_sent === false
    ? `Added ${addr}, but the email couldn't be sent. Ask them to sign in at crayonsonthewall.com/app with ${addr}.`
    : `Invite sent to ${addr}. If it isn't in their inbox, ask them to check spam.`, 8000);
}

// Family sharing: the owner invites people by email; they sign in with that email and share the collection.
async function familySection() {
  const fam = await api('/api/family');
  const box = h('section', { class: 'block card' }, h('h2', { style: 'margin-top:0' }, 'Family sharing'));

  if (me.shared_by) {
    box.append(
      h('p', null, h('b', null, me.shared_by), ' shared this collection with you. You can see every drawing and add your own.'),
      h('div', { class: 'row' }, confirmButton('Leave this collection', 'Tap again to leave', async () => {
        await api('/api/family/leave', { method: 'POST' });
        toast('You left the shared collection.'); await refreshMe(); location.hash = '#/';
      }, 'btn ghost small')));
    return box;
  }

  const list = h('ul', { class: 'list' }, fam.members.map((m) => h('li', null,
    h('span', null, h('b', null, m.email), h('br'),
      h('span', { class: 'muted small-text' }, m.joined ? `Invited ${fmtDate(m.invited_at)}` : `Invited ${fmtDate(m.invited_at)}, not signed in yet`)),
    h('span', { class: 'row' },
      m.joined ? null : h('button', {
        class: 'btn ghost small', type: 'button',
        onclick: async (e) => {
          e.target.disabled = true;
          try { inviteToast(m.email, await api('/api/family/resend', { method: 'POST', body: { email: m.email } })); }
          catch (x) { toast(x.message); }
          e.target.disabled = false;
        },
      }, 'Resend'),
      confirmButton('Remove', 'Tap again to remove', async () => {
        await api('/api/family/remove', { method: 'POST', body: { email: m.email } });
        toast(`Stopped sharing with ${m.email}.`); showSettings();
      }, 'btn ghost small')))));

  const email = h('input', { type: 'email', autocomplete: 'off', 'aria-label': 'Their email address', placeholder: 'Their email address', required: true });
  const err = h('p', { class: 'err', role: 'alert' });
  const form = h('form', {
    style: 'margin-top:12px',
    onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      try {
        const r = await api('/api/family', { method: 'POST', body: { email: email.value } });
        await showSettings(); inviteToast(email.value.trim().toLowerCase(), r);
      } catch (x) { err.textContent = x.message; }
    },
  }, h('div', { class: 'row' }, email, h('button', { class: 'btn small', type: 'submit' }, 'Invite')), err);

  box.append(
    h('p', null, 'Share your collection with your partner or family. They sign in with their own email and can see every drawing and add new ones.'),
    fam.members.length ? list : null,
    fam.members.length < fam.max ? form : h('p', { class: 'muted small-text' }, `You can share with up to ${fam.max} people.`));
  return box;
}

const planName = (p) => ({ free: 'Free plan', archive: 'Archive plan', family: 'Family Pass' })[p] || p;

function couponForm() {
  const code = h('input', { 'aria-label': 'Coupon code', placeholder: 'Coupon code', autocomplete: 'off', autocapitalize: 'characters', maxlength: 32, required: true });
  const err = h('p', { class: 'err', role: 'alert' });
  return h('form', {
    style: 'margin-top:12px',
    onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      try {
        const r = await api('/api/coupon', { method: 'POST', body: { code: code.value } });
        toast(`Coupon applied: ${planName(r.plan)}.`); showSettings();
      } catch (x) { err.textContent = x.message; }
    },
  }, h('label', null, 'Have a coupon?', h('div', { class: 'row' }, code, h('button', { class: 'btn small', type: 'submit' }, 'Apply'))), err);
}

async function showSettings() {
  const [{ sessions }] = await Promise.all([api('/api/sessions'), refreshMe()]);

  // Change email: request a code for the new address, then confirm it.
  const emailErr = h('p', { class: 'err', role: 'alert' });
  const newEmail = h('input', { type: 'email', autocomplete: 'email', 'aria-label': 'New email address', placeholder: 'New email address', required: true });
  const emailBox = h('div');
  const emailForm = h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); emailErr.textContent = '';
      try {
        await api('/api/account/email', { method: 'POST', body: { email: newEmail.value } });
        const addr = newEmail.value.trim().toLowerCase();
        const code = h('input', { class: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, 'aria-label': '6-digit code', required: true });
        emailBox.replaceChildren(h('form', {
          onsubmit: async (ev) => {
            ev.preventDefault(); emailErr.textContent = '';
            try { await api('/api/account/email/verify', { method: 'POST', body: { email: addr, code: code.value } }); toast('Email changed.'); showSettings(); }
            catch (x) { emailErr.textContent = x.message; }
          },
        }, h('p', null, `Enter the code we sent to ${addr}.`), code, emailErr, h('div', null, h('button', { class: 'btn small', type: 'submit' }, 'Confirm'))));
        code.focus();
      } catch (x) { emailErr.textContent = x.message; }
    },
  }, h('div', { class: 'row' }, newEmail, h('button', { class: 'btn small', type: 'submit' }, 'Send code')), emailErr);
  emailBox.append(emailForm);

  const deviceList = h('ul', { class: 'list' }, sessions.map((s) => {
    const li = h('li', null,
      h('span', null, h('b', null, s.device || 'Browser'), h('br'),
        h('span', { class: 'muted small-text' }, s.current ? 'This device' : `Last used ${fmtDate(s.last_seen_at)}`)),
      s.current ? null : h('button', {
        class: 'btn ghost small', type: 'button',
        onclick: async () => { await api(`/api/sessions/${s.id}`, { method: 'DELETE' }); li.remove(); toast('Signed out that device.'); },
      }, 'Sign out'));
    return li;
  }));

  const confirmInput = h('input', { type: 'email', 'aria-label': 'Type your email address to confirm', placeholder: me.email, autocomplete: 'off' });
  const familyBox = await familySection();
  const delErr = h('p', { class: 'err', role: 'alert' });

  render(
    h('h1', null, 'Settings'),
    h('section', { class: 'block card' },
      h('h2', { style: 'margin-top:0' }, 'Email'),
      h('p', null, 'You sign in with ', h('b', null, me.email), '.'),
      emailBox),
    familyBox,
    h('section', { class: 'block card' },
      h('h2', { style: 'margin-top:0' }, 'Plan'),
      h('p', null, me.limit == null
        ? `${planName(me.plan)}: unlimited drawings${me.plan_until ? `, until ${fmtDate(me.plan_until)}` : ''}.`
        : `Free plan: up to ${me.limit} drawings.`),
      meter(),
      me.plan_until ? h('p', { class: 'muted small-text' }, 'After that you go back to the free plan. Nothing is deleted.') : null,
      me.shared_by ? h('p', { class: 'muted small-text' }, `The plan comes from ${me.shared_by}'s collection.`) : couponForm()),
    h('section', { class: 'block card' },
      h('h2', { style: 'margin-top:0' }, 'Signed-in devices'),
      deviceList,
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { await api('/api/auth/logout', { method: 'POST' }); me = null; showSignIn(); } }, 'Sign out of this device'))),
    h('section', { class: 'block card' },
      h('h2', { style: 'margin-top:0' }, 'Export everything'),
      h('p', null, 'Download a ZIP file with every original drawing, filed by folder, and a list of names, events and dates (CSV and JSON).'),
      h('a', { class: 'btn ghost small', href: '/api/export', download: '' }, 'Download my collection')),
    h('section', { class: 'block card' },
      h('h2', { style: 'margin-top:0' }, 'Delete account'),
      h('p', null, me.shared_by
        ? `This deletes your own account straight away. ${me.shared_by}'s shared collection and its drawings stay as they are.`
        : 'This deletes your account, every drawing and every folder straight away. It cannot be undone, so export first if you want to keep anything.'),
      h('form', {
        onsubmit: async (e) => {
          e.preventDefault(); delErr.textContent = '';
          try { await api('/api/account', { method: 'DELETE', body: { confirm: confirmInput.value } }); me = null; render(h('div', { class: 'narrow card' }, h('h1', null, 'Account deleted'), h('p', null, 'Your account and drawings are gone. Thank you for trying Crayons on the Wall.'), h('a', { href: '/' }, 'Back to the homepage'))); topnav.hidden = true; }
          catch (x) { delErr.textContent = x.message; }
        },
      }, h('label', null, 'Type your email address to confirm', confirmInput), delErr,
      h('div', null, h('button', { class: 'btn danger', type: 'submit' }, 'Delete my account')))),
    h('p', { class: 'muted small-text', style: 'margin-top:24px' }, h('a', { href: '/privacy', target: '_blank' }, 'Privacy notice')));
}

// ---------- patterns (premium, open to every plan for now) ----------

// The Pattern studio (patterns.js) with the family's own drawings; the examples until they have some.
async function showPatterns(params) {
  const { drawings } = await api('/api/drawings?limit=200');
  const sources = drawings.map((d) => ({ id: d.id, label: d.name, src: preview(d.id) }));
  window.CrayonPremium.mount(main, h, toast, {
    sources, start: params.get('d'),
    intro: sources.length
      ? 'Turn your child’s drawings into wallpaper, wrapping paper or fabric. Pick a drawing, a pattern and a size, then download a print-ready file. It all happens on this device.'
      : 'Turn drawings into wallpaper, wrapping paper or fabric. Add photos of your child’s drawings to use them here; until then, try it with our examples.',
  });
  main.querySelector('.pv-head').after(window.CrayonKeepsakes.switcher(h, 'patterns', params.get('d')));
}

// Posters, cards, gift tags, notebook covers and the scarf (keepsakes.js), with the family's own drawings.
async function showMake(product, params) {
  const { drawings } = await api('/api/drawings?limit=200');
  await window.CrayonKeepsakes.mount(main, h, toast, {
    product, start: params.get('d'),
    sources: drawings.map((d) => ({ id: d.id, label: d.name, src: preview(d.id), original: `/api/drawings/${d.id}/original` })),
  });
}

// ---------- router ----------

async function route() {
  if (!me) return;
  topnav.hidden = false;
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query || '');
  const parts = path.split('/').filter(Boolean);
  try {
    if (!parts.length) await showHome();
    else if (parts[0] === 'folder' && parts[1]) await showFolder(parts[1]);
    else if (parts[0] === 'event' && parts[1]) await showEvent(parts[1]);
    else if (parts[0] === 'drawing' && parts[1] && parts[2] === 'clean') await showCleanup(parts[1]);
    else if (parts[0] === 'drawing' && parts[1] && parts[2] === 'poster') await showPoster(parts[1]);
    else if (parts[0] === 'book') await showBook(params);
    else if (parts[0] === 'drawing' && parts[1]) await showDrawing(parts[1]);
    else if (parts[0] === 'add') await showAdd(params);
    else if (parts[0] === 'search') await showSearch(params);
    else if (parts[0] === 'settings') await showSettings();
    else if (parts[0] === 'patterns') await showPatterns(params);
    else if (parts[0] === 'make') await showMake(parts[1], params);
    else location.hash = '#/';
  } catch (x) {
    if (x.status !== 401) render(h('p', { class: 'empty' }, x.message, ' ', h('a', { href: '#/' }, 'Back to your collection')));
  }
}

// One-tap sign-in link from the email: /app/#/link/<token>, or /app/#/link/<token>/make/card to open that page.
async function signInWithLink(token, next = '') {
  render(h('p', { class: 'muted' }, 'Signing you in…'));
  try {
    await api('/api/auth/link', { method: 'POST', body: { token } });
    history.replaceState(null, '', `/app/#/${next}`);
  } catch (x) {
    history.replaceState(null, '', next ? `/app/#/${next}` : '/app/');
    showSignIn();
    toast(x.message);
    return false;
  }
  return true;
}

async function start() {
  const link = /^#\/link\/([0-9a-f]{64})(?:\/(make(?:\/[a-z]+)?|patterns))?$/.exec(location.hash);
  if (link && !(await signInWithLink(link[1], link[2]))) return;
  try { await refreshMe(); } catch (x) { if (x.status !== 401) showLoadError(x); return; }
  if (location.search) history.replaceState(null, '', '/app/' + location.hash);
  route();
}

window.addEventListener('hashchange', route);
start();
