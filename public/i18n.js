// Language button (top right) and page translations.
// The pages are written in English. For another language this loads /i18n/<code>.json, a map from
// each English text to its translation, and swaps the texts in place; a text that is missing there
// stays in English. So when an English text on a page changes, update its key in every
// public/i18n/*.json too. An element with data-ctx="x" looks its texts up as "x:text" first.
// The choice is kept in localStorage on this device only. A link can carry it as ?lang=es.
(() => {
  const LANGS = { en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', nl: 'Nederlands', pl: 'Polski', xh: 'isiXhosa' };
  const KEY = 'cotw-lang';
  const ATTRS = ['alt', 'aria-label'];
  const root = document.documentElement;
  const originals = new WeakMap(); // text node or element → its English text, and what we replaced it with
  let lang = 'en';
  let dict = {};

  const known = (l) => (Object.hasOwn(LANGS, l || '') ? l : null);
  const saved = () => { try { return known(localStorage.getItem(KEY)); } catch { return null; } };
  const lookup = (en, ctx) => (ctx && dict[ctx + ':' + en]) || dict[en] || en;

  // For texts made in scripts: t('Hello {name}', { name: 'Ava' })
  const t = (en, vars = {}) => lookup(en).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

  // Swaps one text. `slot` tells a node's own text apart from its attributes.
  function swap(node, slot, now, set, ctx) {
    let rec = originals.get(node);
    if (!rec) originals.set(node, rec = {});
    // Something else (a script) changed the text since: that is the new original.
    if (!rec[slot] || rec[slot].out !== now) rec[slot] = { en: now };
    const en = rec[slot].en;
    const key = en.replace(/\s+/g, ' ').trim();
    if (!key) return;
    const to = lookup(key, ctx);
    let out = en;
    if (to !== key) {
      // Keep the spaces around the text, except before a comma or after a joining hyphen ("ku-").
      const lead = /^[,.]/.test(to) ? '' : en.match(/^\s*/)[0];
      const tail = /-$/.test(to) ? '' : en.match(/\s*$/)[0];
      out = lead + to + tail;
    }
    rec[slot].out = out;
    if (out !== now) set(out);
  }

  function apply(el) {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest('script,style,.lang,[data-en-only]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      swap(n, 'text', n.data, (v) => { n.data = v; }, n.parentElement.dataset && n.parentElement.dataset.ctx);
    }
    for (const a of ATTRS) {
      const list = [...el.querySelectorAll(`[${a}]`)];
      if (el.hasAttribute(a)) list.push(el);
      for (const e of list) if (!e.closest('.lang')) swap(e, a, e.getAttribute(a), (v) => e.setAttribute(a, v));
    }
  }

  async function load(l) {
    if (l === 'en') return {};
    const r = await fetch(`/i18n/${l}.json`);
    if (!r.ok) throw new Error('no translation');
    return r.json();
  }

  function paint() {
    root.lang = lang;
    const title = document.querySelector('title');
    if (title) swap(title, 'text', title.textContent, (v) => { title.textContent = v; });
    apply(document.body);
    // Pages whose main text is not translated (the legal ones) say so.
    const own = document.querySelector('[data-en-only]');
    if (own) {
      own.lang = 'en';
      let note = document.getElementById('lang-note');
      if (!note) { note = document.createElement('p'); note.id = 'lang-note'; note.className = 'lang-note'; own.before(note); }
      note.hidden = lang === 'en';
      note.textContent = t('This page is in English only for now.');
    }
    document.querySelectorAll('.lang').forEach((box) => {
      box.querySelector('.lang-code').textContent = lang.toUpperCase();
      box.querySelector('.lang-btn').setAttribute('aria-label', t('Language') + ': ' + LANGS[lang]);
      box.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.lang === lang)));
    });
  }

  let latest = 0;
  async function choose(l) {
    const mine = ++latest;
    let d;
    try { d = await load(l); } catch { return; } // offline: stay in the current language
    if (mine !== latest) return;
    lang = l; dict = d;
    try { localStorage.setItem(KEY, l); } catch { /* storage blocked: lasts for this page */ }
    paint();
  }

  function button(box) {
    box.innerHTML = '<button type="button" class="lang-btn" aria-expanded="false" aria-controls="lang-menu">'
      + '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.6"/><path d="M3.4 12h17.2M12 3.4c5 5.2 5 12 0 17.2M12 3.4c-5 5.2-5 12 0 17.2"/></g></svg>'
      + '<span class="lang-code">EN</span></button><ul class="lang-menu" id="lang-menu" hidden>'
      + Object.entries(LANGS).map(([l, name]) => `<li><button type="button" data-lang="${l}" lang="${l}">${name}</button></li>`).join('') + '</ul>';
    const btn = box.querySelector('.lang-btn');
    const menu = box.querySelector('.lang-menu');
    const open = (on) => { menu.hidden = !on; btn.setAttribute('aria-expanded', String(on)); };
    btn.addEventListener('click', () => open(menu.hidden));
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-lang]');
      if (!b) return;
      open(false); btn.focus(); choose(b.dataset.lang);
    });
    document.addEventListener('click', (e) => { if (!box.contains(e.target)) open(false); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { open(false); btn.focus(); } });
    box.addEventListener('focusout', (e) => { if (e.relatedTarget && !box.contains(e.relatedTarget)) open(false); });
  }

  window.cotwI18n = { t, apply };

  // Start loading at once, and hide the English text for a moment while a saved language loads.
  const first = known(new URLSearchParams(location.search).get('lang')) || saved() || 'en';
  const show = () => root.classList.remove('lang-wait');
  if (first !== 'en') { root.classList.add('lang-wait'); setTimeout(show, 1500); }
  const ready = load(first).then((d) => { lang = first; dict = d; }, () => {});
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('nav .lang').forEach(button);
    ready.then(() => {
      if (!latest) {
        if (lang === first) { try { localStorage.setItem(KEY, first); } catch { /* fine */ } }
        paint();
      }
      show();
    });
  });
})();
