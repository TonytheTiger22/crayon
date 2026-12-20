// Crayons on the Wall admin page. Shows accounts, counts and the waitlist;
// it never shows families' drawings or the names they gave them.
'use strict';

const main = document.getElementById('main');
const topnav = document.getElementById('topnav');
let signedIn = false;

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function render(...nodes) {
  main.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false));
  window.scrollTo(0, 0);
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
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
  const status = x && x.status ? ` (error ${x.status})` : '';
  render(h('div', { class: 'narrow card' },
    h('h1', null, 'This page could not load'),
    h('p', null, ((x && x.message) || 'Something went wrong.') + status),
    h('button', { type: 'button', class: 'btn', onclick: () => location.reload() }, 'Try again')));
}

async function api(path, { method = 'GET', body } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
  const res = await fetchWithin(path, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !['/api/admin/login', '/api/admin/code/verify'].includes(path)) { signedIn = false; showLogin(); throw new Error('Please sign in.'); }
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = res.status; throw e; }
  return data;
}

const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const fmtTime = (iso) => iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
function fmtBytes(n) {
  if (!n) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 1 ? 1 : 0)} ${units[i]}`;
}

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
    try { await action(); } catch (e) { toast(e.message); }
    b.disabled = false; armed = false; b.textContent = label;
  });
  return b;
}

// ---------- sign in ----------

let methods = null;

async function showLogin(message) {
  topnav.hidden = true;
  if (!methods) {
    try { methods = await api('/api/admin/methods'); }
    catch (x) { render(h('div', { class: 'narrow card' }, h('h1', null, 'Admin'), h('p', { class: 'err' }, x.message))); return; }
  }
  if (methods.code) showCodeLogin(message); else showPasswordLogin(message);
}

// Sign in with a one-time code emailed to the owner's address (ADMIN_EMAIL).
function showCodeLogin(message) {
  const err = h('p', { class: 'err', role: 'alert' }, message || '');
  const send = h('button', { class: 'btn', type: 'button' }, 'Email me a code');
  const codeBox = h('div');
  send.addEventListener('click', async () => {
    err.textContent = ''; send.disabled = true;
    try {
      await api('/api/admin/code', { method: 'POST' });
      const code = h('input', { class: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, required: true, 'aria-label': '6-digit code' });
      const go = h('button', { class: 'btn', type: 'submit' }, 'Sign in');
      codeBox.replaceChildren(h('form', {
        onsubmit: async (e) => {
          e.preventDefault(); err.textContent = ''; go.disabled = true;
          try { await api('/api/admin/code/verify', { method: 'POST', body: { code: code.value } }); signedIn = true; route(); }
          catch (x) { err.textContent = x.message; go.disabled = false; code.select(); }
        },
      }, h('p', null, 'We emailed a 6-digit code to your admin address. It works for 10 minutes, in this browser.'), code, go));
      send.textContent = 'Send a new code';
      setTimeout(() => { send.disabled = false; }, 30000);
      code.focus();
    } catch (x) { err.textContent = x.message; send.disabled = false; }
  });
  render(h('div', { class: 'narrow card' },
    h('h1', null, 'Admin'),
    h('p', { class: 'muted' }, 'Sign in with a one-time code sent to your admin email address.'),
    h('div', { style: 'display:grid;gap:12px' }, send, codeBox, err),
    methods.password ? h('p', { style: 'margin-top:16px' },
      h('button', { class: 'btn link', type: 'button', onclick: () => showPasswordLogin() }, 'Use the password instead')) : null));
  send.focus();
}

function showPasswordLogin(message) {
  const err = h('p', { class: 'err', role: 'alert' }, message || '');
  const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true, 'aria-label': 'Admin password' });
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Sign in');
  render(h('div', { class: 'narrow card' },
    h('h1', null, 'Admin'),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault(); err.textContent = ''; btn.disabled = true;
        try { await api('/api/admin/login', { method: 'POST', body: { password: pw.value } }); signedIn = true; route(); }
        catch (x) { err.textContent = x.message; btn.disabled = false; pw.select(); }
      },
    }, h('label', null, 'Password', pw), err, btn),
    methods && methods.code ? h('p', { style: 'margin-top:16px' },
      h('button', { class: 'btn link', type: 'button', onclick: () => showCodeLogin() }, 'Email me a code instead')) : null));
  pw.focus();
}

// ---------- overview ----------

async function showOverview() {
  const s = await api('/api/admin/stats');
  const stat = (n, label) => h('div', { class: 'stat' }, h('b', null, n ?? '–'), h('span', null, label));
  const visits = s.visits || [];
  const countries = s.countries || [];
  const globeBox = h('div', { class: 'globe' });
  const today = new Date().toISOString().slice(0, 10);
  const todayRow = visits.find((v) => v.day === today);
  const sum = (n) => visits.slice(0, n).reduce((t, v) => t + v.visitors, 0);
  const max = Math.max(1, ...visits.map((v) => v.visitors));
  render(
    h('h1', null, 'Overview'),
    h('div', { class: 'stats' },
      stat(todayRow ? todayRow.visitors : 0, 'visitors today'),
      stat(sum(7), 'visitors, last 7 days'),
      stat(sum(30), 'visitors, last 30 days'),
      stat(s.accounts, 'accounts'),
      stat(s.new_7d, 'new accounts, last 7 days'),
      stat(s.new_30d, 'new accounts, last 30 days'),
      stat(s.active_7d, 'active in the last 7 days'),
      stat(s.drawings, 'drawings stored'),
      stat(fmtBytes(s.storage_bytes), 'storage used'),
      stat(s.at_free_limit, 'free accounts at the 20-drawing limit'),
      stat(s.waitlist, 'on the waitlist'),
      stat(s.waitlist_7d, 'joined the waitlist, last 7 days')),
    h('h2', null, 'Daily visitors'),
    visits.length
      ? h('table', { class: 'visits' },
          h('thead', null, h('tr', null, h('th', null, 'Day'), h('th', null, 'Visitors'), h('th', null, 'Page views'), h('th'))),
          h('tbody', null, visits.map((v) => h('tr', null,
            h('td', null, new Date(v.day + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })),
            h('td', null, v.visitors),
            h('td', null, v.views),
            h('td', { class: 'bar-cell' }, h('span', { class: 'bar', style: `width:${Math.round((v.visitors / max) * 100)}%` }))))))
      : h('p', { class: 'muted' }, 'No visitors counted yet. Counting starts once this update is live.'),
    h('p', { class: 'muted small-text' }, 'Days run midnight to midnight UTC. Visitors are counted without cookies; bots are left out.'),
    h('h2', null, 'Where visitors come from'),
    h('div', { class: 'globe-row' },
      globeBox,
      countries.length
        ? h('ol', { class: 'countries' }, countries.slice(0, 15).map((c) =>
            h('li', null, h('span', null, countryName(c.country)), h('b', null, c.visitors))))
        : h('p', { class: 'muted' }, 'No countries yet.')),
    h('p', { class: 'muted small-text' }, 'Last 30 days. Countries glow brighter the more visitors they send. Drag to turn the globe.'),
    h('h2', null, 'Plans'),
    s.plans.length
      ? h('ul', { class: 'chips' }, s.plans.map((p) => h('li', null, h('span', { class: 'chip' }, p.plan, ' ', h('small', null, p.n)))))
      : h('p', { class: 'muted' }, 'No accounts yet.'),
    h('p', { class: 'muted small-text', style: 'margin-top:24px' },
      'Admin shows accounts and counts only. Families’ drawings, folder names and events are not visible here.'));
  if (window.CrayonGlobe) {
    CrayonGlobe.mount(globeBox, Object.fromEntries(countries.map((c) => [c.country, c.visitors])))
      .catch(() => globeBox.replaceChildren(h('p', { class: 'muted' }, 'The globe could not load.')));
  }
}

const regionNames = (() => { try { return new Intl.DisplayNames(undefined, { type: 'region' }); } catch { return null; } })();
const countryName = (code) => { try { return (regionNames && regionNames.of(code)) || code; } catch { return code; } };

// ---------- waitlist ----------

async function showWaitlist(params) {
  const q = params.get('q') || '';
  const { signups } = await api(`/api/admin/waitlist?q=${encodeURIComponent(q)}`);
  const search = h('input', { type: 'search', value: q, placeholder: 'Email, name or country', 'aria-label': 'Search the waitlist' });
  const rows = signups.map((s) => {
    const tr = h('tr', null,
      h('td', null, s.email),
      h('td', null, s.name || ''),
      h('td', null, s.role || ''),
      h('td', null, s.country || ''),
      h('td', null, (s.interests || '').split(',').filter(Boolean).join(', ')),
      h('td', null, fmtDate(s.created_at)),
      h('td', null, h('span', { class: `pill${s.has_account ? '' : ' no'}` }, s.has_account ? 'Has account' : 'Not yet')),
      h('td', null, h('div', { class: 'row' },
        s.has_account ? null : h('button', {
          type: 'button', class: 'btn ghost small',
          onclick: async (e) => {
            e.target.disabled = true;
            try { await api('/api/admin/invite', { method: 'POST', body: { email: s.email } }); toast(`Invite sent to ${s.email}.`); e.target.textContent = 'Invited'; }
            catch (x) { toast(x.message); e.target.disabled = false; }
          },
        }, 'Send invite'),
        confirmButton('Remove', 'Tap again', async () => {
          await api('/api/admin/waitlist', { method: 'DELETE', body: { email: s.email } });
          tr.remove(); toast('Removed from the waitlist.');
        }))));
    return tr;
  });
  render(
    h('div', { class: 'row spread' }, h('h1', null, 'Waitlist'),
      h('a', { class: 'btn ghost small', href: '/api/admin/waitlist.csv', download: '' }, 'Download CSV')),
    h('form', { style: 'margin-top:16px;max-width:520px', onsubmit: (e) => { e.preventDefault(); location.hash = `#/waitlist?q=${encodeURIComponent(search.value)}`; } },
      h('div', { class: 'row' }, search, h('button', { class: 'btn small', type: 'submit' }, 'Search'))),
    h('p', { class: 'muted', style: 'margin-top:12px' }, `${signups.length} ${signups.length === 1 ? 'person' : 'people'}`),
    signups.length ? h('div', { class: 'tablewrap' }, h('table', null,
      h('thead', null, h('tr', null, ['Email', 'Name', 'Role', 'Country', 'Interests', 'Joined', 'Archive', ''].map((t) => h('th', null, t)))),
      h('tbody', null, rows))) : h('p', { class: 'empty' }, 'Nobody here yet.'),
    h('p', { class: 'muted small-text', style: 'margin-top:12px' }, '“Send invite” emails them a link to sign in at /app/. Removing someone deletes their waitlist entry for good.'));
}

// ---------- accounts ----------

async function showAccounts(params) {
  const q = params.get('q') || '';
  const { accounts, plans } = await api(`/api/admin/accounts?q=${encodeURIComponent(q)}`);
  const search = h('input', { type: 'search', value: q, placeholder: 'Email', 'aria-label': 'Search accounts' });
  const rows = accounts.map((a) => {
    const plan = h('select', { 'aria-label': `Plan for ${a.email}` }, plans.map((p) => h('option', { value: p, selected: p === a.plan }, p)));
    plan.addEventListener('change', async () => {
      try { await api(`/api/admin/accounts/${a.id}/plan`, { method: 'POST', body: { plan: plan.value } }); toast(`${a.email} is now on ${plan.value}.`); a.plan = plan.value; }
      catch (x) { toast(x.message); plan.value = a.plan; }
    });
    const tr = h('tr', null,
      h('td', null, a.email),
      h('td', null, plan, a.plan_until ? h('div', { class: 'muted small-text' }, `until ${fmtDate(a.plan_until)}`) : null),
      h('td', { class: 'num' }, a.drawings),
      h('td', { class: 'num' }, a.folders),
      h('td', { class: 'num' }, fmtBytes(a.bytes)),
      h('td', null, fmtDate(a.created_at)),
      h('td', null, a.last_seen_at ? fmtDate(a.last_seen_at) : '–'),
      h('td', null, h('div', { class: 'row' },
        h('button', {
          type: 'button', class: 'btn ghost small', disabled: !a.devices,
          onclick: async (e) => { try { await api(`/api/admin/accounts/${a.id}/sessions`, { method: 'DELETE' }); e.target.disabled = true; toast(`Signed ${a.email} out everywhere.`); } catch (x) { toast(x.message); } },
        }, 'Sign out'),
        h('button', { type: 'button', class: 'btn danger small', onclick: () => deleteDialog(a, tr) }, 'Delete'))));
    return tr;
  });
  render(
    h('h1', null, 'Accounts'),
    h('form', { style: 'margin-top:16px;max-width:520px', onsubmit: (e) => { e.preventDefault(); location.hash = `#/accounts?q=${encodeURIComponent(search.value)}`; } },
      h('div', { class: 'row' }, search, h('button', { class: 'btn small', type: 'submit' }, 'Search'))),
    h('p', { class: 'muted', style: 'margin-top:12px' }, `${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'}`),
    accounts.length ? h('div', { class: 'tablewrap' }, h('table', null,
      h('thead', null, h('tr', null,
        h('th', null, 'Email'), h('th', null, 'Plan'), h('th', { class: 'num' }, 'Drawings'), h('th', { class: 'num' }, 'Folders'),
        h('th', { class: 'num' }, 'Storage'), h('th', null, 'Joined'), h('th', null, 'Last active'), h('th', null, ''))),
      h('tbody', null, rows))) : h('p', { class: 'empty' }, 'No accounts yet.'),
    h('p', { class: 'muted small-text', style: 'margin-top:12px' },
      'Plans: free keeps 20 drawings; archive and family are unlimited. Until payments exist, setting a paid plan here gives it for free.'));
}

function deleteDialog(a, tr) {
  const input = h('input', { type: 'email', placeholder: a.email, 'aria-label': 'Type the email address to confirm', autocomplete: 'off' });
  const err = h('p', { class: 'err', role: 'alert' });
  const cell = h('td', { colspan: 8 },
    h('form', {
      class: 'card', style: 'margin:4px 0',
      onsubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        try { await api(`/api/admin/accounts/${a.id}`, { method: 'DELETE', body: { confirm: input.value } }); box.remove(); tr.remove(); toast(`Deleted ${a.email}.`); }
        catch (x) { err.textContent = x.message; }
      },
    },
    h('p', null, h('b', null, `Delete ${a.email}?`), ` This deletes the account, its ${a.drawings} drawings and its folders straight away, and emails the owner. It cannot be undone.`),
    h('label', null, 'Type the email address to confirm', input), err,
    h('div', { class: 'row' }, h('button', { class: 'btn danger small', type: 'submit' }, 'Delete account'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => box.remove() }, 'Cancel'))));
  const box = h('tr', null, cell);
  tr.after(box); input.focus();
}

// ---------- coupons ----------

async function showCoupons() {
  const { coupons, plans } = await api('/api/admin/coupons');
  const code = h('input', { placeholder: 'Leave empty for a random code', maxlength: 32, autocomplete: 'off' });
  const plan = h('select', null, plans.map((p) => h('option', { value: p }, p)));
  const days = h('input', { type: 'number', min: 1, placeholder: 'Empty = no end' });
  const uses = h('input', { type: 'number', min: 1, placeholder: 'Empty = unlimited' });
  const expires = h('input', { type: 'date' });
  const note = h('input', { maxlength: 120, placeholder: 'e.g. Friends and family test' });
  const err = h('p', { class: 'err', role: 'alert' });

  const describe = (c) => [
    c.days ? `${c.days} days` : 'no end',
    c.max_uses ? `${c.uses} of ${c.max_uses} used` : `${c.uses} used`,
  ].join(' · ');
  const status = (c) => c.disabled ? 'Off' : c.expires_at && c.expires_at <= new Date().toISOString() ? 'Expired'
    : c.max_uses && c.uses >= c.max_uses ? 'Used up' : 'Active';

  render(
    h('h1', null, 'Coupons'),
    h('p', { class: 'muted' }, 'A coupon gives an account a plan for free. Parents enter the code in the archive under Settings.'),
    h('section', { class: 'block card' },
      h('h2', { style: 'margin-top:0' }, 'New coupon'),
      h('form', {
        onsubmit: async (e) => {
          e.preventDefault(); err.textContent = '';
          try {
            const r = await api('/api/admin/coupons', { method: 'POST', body: {
              code: code.value, plan: plan.value, days: days.value, max_uses: uses.value, expires_on: expires.value, note: note.value,
            } });
            toast(`Coupon ${r.code} created.`); showCoupons();
          } catch (x) { err.textContent = x.message; }
        },
      },
      h('div', { class: 'stats', style: 'margin-top:0' },
        h('label', null, 'Code', code),
        h('label', null, 'Plan it gives', plan),
        h('label', null, 'For how many days', days),
        h('label', null, 'How many accounts can use it', uses),
        h('label', null, 'Code stops working after', h('span', { class: 'hint' }, 'Optional.'), expires),
        h('label', null, 'Note', note)),
      err, h('div', null, h('button', { class: 'btn', type: 'submit' }, 'Create coupon')))),
    h('h2', null, 'All coupons'),
    coupons.length ? h('div', { class: 'tablewrap' }, h('table', null,
      h('thead', null, h('tr', null, ['Code', 'Plan', 'Terms', 'Stops working', 'Note', 'Status', ''].map((t) => h('th', null, t)))),
      h('tbody', null, coupons.map((c) => h('tr', null,
        h('td', null, h('b', null, c.code)),
        h('td', null, c.plan),
        h('td', null, describe(c)),
        h('td', null, c.expires_at ? fmtDate(c.expires_at) : '–'),
        h('td', null, c.note || ''),
        h('td', null, h('span', { class: `pill${status(c) === 'Active' ? '' : ' no'}` }, status(c))),
        h('td', null, h('div', { class: 'row' },
          h('button', {
            type: 'button', class: 'btn ghost small',
            onclick: async () => { await navigator.clipboard.writeText(c.code).then(() => toast('Code copied.'), () => toast(c.code)); },
          }, 'Copy'),
          h('button', {
            type: 'button', class: 'btn ghost small',
            onclick: async () => {
              try { await api(`/api/admin/coupons/${c.code}`, { method: 'POST', body: { disabled: !c.disabled } }); toast(c.disabled ? 'Coupon turned on.' : 'Coupon turned off.'); showCoupons(); }
              catch (x) { toast(x.message); }
            },
          }, c.disabled ? 'Turn on' : 'Turn off')))))))) : h('p', { class: 'empty' }, 'No coupons yet.'),
    h('p', { class: 'muted small-text', style: 'margin-top:12px' },
      'A coupon with days adds them to any time left on the same plan. When the days run out, the account goes back to the free plan; nothing is deleted.'));
}

// ---------- settings ----------

async function showSettings() {
  const [settings, { entries }] = await Promise.all([api('/api/admin/settings'), api('/api/admin/audit')]);
  const mode = (value, title, text) => {
    const input = h('input', { type: 'radio', name: 'mode', value, checked: settings.signup_mode === value });
    input.addEventListener('change', async () => {
      try { await api('/api/admin/settings', { method: 'POST', body: { signup_mode: value } }); toast('Saved.'); }
      catch (x) { toast(x.message); }
    });
    return h('label', { class: 'check' }, input, h('span', null, h('b', null, title), h('br'), h('span', { class: 'muted small-text' }, text)));
  };
  render(
    h('h1', null, 'Settings'),
    h('section', { class: 'block card' },
      h('h2', { style: 'margin-top:0' }, 'Who can create an account'),
      h('div', { style: 'display:grid;gap:12px' },
        mode('waitlist', 'Waitlist only', 'Only email addresses on the waitlist can create an account. Others get a “join the waitlist” email.'),
        mode('open', 'Anyone', 'Anyone with an email address can create an account at /app/.')),
      h('p', { class: 'muted small-text', style: 'margin-top:12px' }, 'People who already have an account can always sign in.')),
    h('section', { class: 'block card' },
      h('h2', { style: 'margin-top:0' }, 'Test the archive yourself'),
      h('p', null, 'Open the archive signed in as your own account, without an emailed code. This only works for the address in the ADMIN_EMAIL secret, never for anyone else.'),
      settings.own_email_set
        ? h('button', {
          type: 'button', class: 'btn small',
          onclick: async () => { try { await api('/api/admin/open-archive', { method: 'POST' }); location.href = '/app/'; } catch (x) { toast(x.message); } },
        }, 'Open my archive')
        : h('p', { class: 'muted' }, 'Set the ADMIN_EMAIL secret on the Worker to your own email address to use this.')),
    h('section', { class: 'block' },
      h('h2', null, 'Admin activity'),
      entries.length ? h('div', { class: 'tablewrap' }, h('table', null,
        h('thead', null, h('tr', null, ['When', 'Action', 'Who', 'Detail'].map((t) => h('th', null, t)))),
        h('tbody', null, entries.map((e) => h('tr', null,
          h('td', null, fmtTime(e.created_at)), h('td', null, e.action), h('td', null, e.target || ''), h('td', null, e.detail || ''))))))
        : h('p', { class: 'muted' }, 'Nothing yet.')));
}

// ---------- router ----------

async function route() {
  if (!signedIn) return;
  topnav.hidden = false;
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query || '');
  try {
    if (path === '/' || path === '') await showOverview();
    else if (path === '/waitlist') await showWaitlist(params);
    else if (path === '/accounts') await showAccounts(params);
    else if (path === '/coupons') await showCoupons();
    else if (path === '/settings') await showSettings();
    else location.hash = '#/';
  } catch (x) {
    if (x.status === 503) { topnav.hidden = true; render(h('div', { class: 'narrow card' }, h('h1', null, 'Admin is off'), h('p', null, x.message))); }
    else if (signedIn) showLoadError(x);
  }
}

document.getElementById('logout').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  signedIn = false; showLogin();
});

window.addEventListener('hashchange', route);

(async () => {
  try { await api('/api/admin/stats'); signedIn = true; route(); }
  catch (x) {
    if (x.status === 503) render(h('div', { class: 'narrow card' }, h('h1', null, 'Admin is off'), h('p', null, x.message)));
    else if (x.message !== 'Please sign in.') showLoadError(x);
  }
})();
