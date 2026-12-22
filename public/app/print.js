// Printing for crafters: posters and storybooks, made as PDFs right here in the browser.
// Plain JavaScript, no third-party code. Uses h, api, render, toast, preview, fmtDate,
// fetchWithin and toJpeg from app.js (loaded after this file; only called at run time).
'use strict';

const MM_PT = 72 / 25.4; // PDF points per millimetre
const PRINT_DPI = 300;
const PAPER = {
  a4: { label: 'A4', w: 210, h: 297, home: 'a4' },
  a3: { label: 'A3', w: 297, h: 420, home: 'a4' },
  a2: { label: 'A2', w: 420, h: 594, home: 'a4' },
  letter: { label: 'US Letter', w: 215.9, h: 279.4, home: 'letter' },
  tabloid: { label: 'Tabloid 11 × 17 in', w: 279.4, h: 431.8, home: 'letter' },
  us18x24: { label: '18 × 24 in', w: 457.2, h: 609.6, home: 'letter' },
};
const usPaper = () => /-(US|CA|MX|PH)$/i.test(navigator.language || '');
const INK = '#2b1a3f', SOFT = '#6b5a80';
const FONTS = { serif: 'Fraunces, Georgia, serif', sans: '"DM Sans", system-ui, sans-serif',
  emoji: '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif',
  festive: '"Mountains of Christmas", Fraunces, Georgia, serif', script: '"Dancing Script", Fraunces, Georgia, serif' };
// Lettering for titles, greetings and messages. size is relative to the classic serif.
const LETTERING = {
  festive: { label: 'Festive', font: 'festive', weight: 700, size: 1.15 },
  script: { label: 'Script', font: 'script', weight: 700, size: 1.12 },
  classic: { label: 'Classic', font: 'serif', weight: 600, size: 1 },
  modern: { label: 'Modern', font: 'sans', weight: 500, size: 0.95 },
};
const letter = (key, size, color) => { const l = LETTERING[key] || LETTERING.classic; return { font: l.font, weight: l.weight, size: size * l.size, color }; };
const THEMES = {
  none: { label: 'None', emoji: [], color: INK },
  xmas: { label: '🎄 Christmas', emoji: ['🎄', '⭐', '🎁', '🎅', '🔔', '❄️'], color: '#b8344f' },
  corners: { label: '⭐ Just the corners', emoji: ['🎄', '⭐', '🎁', '❄️'], color: '#b8344f', corners: true },
  snow: { label: '❄️ Snowy', emoji: ['❄️', '⛄', '✨'], color: '#3b5ba8' },
};

// ---------- layout: pages are { w, h, items } in millimetres, origin top left ----------
// items: image { d, box, fit: 'contain'|'cover' } · text { box, lines } · line { x1, y1, x2, y2, width, color }
//        group { clip, dx, dy, items } (draws items moved by dx, dy and cut to clip)
//        raster { bytes, pw, ph, box } (a finished JPEG, from keepsakes.js; PDF only)

function fitRect(ar, box, mode) {
  const s = mode === 'cover' ? Math.max(box.w / ar, box.h) : Math.min(box.w / ar, box.h);
  const w = ar * s, hh = s;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - hh) / 2, w, h: hh };
}

const lineMm = (l) => l.size * 25.4 / 72 * 1.35;
const textHeight = (lines) => lines.reduce((s, l) => s + lineMm(l), 0);

function captionLines(title, sub, scale, lettering = 'classic') {
  return [
    title && { text: title, ...letter(lettering, 18 * scale, INK) },
    sub && { text: sub, font: 'sans', weight: 400, size: 10 * scale, color: SOFT },
  ].filter(Boolean);
}

// A picture with its caption right underneath, the pair centred in the area.
function pictureBlock(d, area, lines, gap) {
  const capH = lines.length ? textHeight(lines) : 0;
  const g = capH ? gap : 0;
  const r = fitRect(d.ar, { x: area.x, y: area.y, w: area.w, h: Math.max(1, area.h - capH - g) }, 'contain');
  const top = area.y + (area.h - (r.h + g + capH)) / 2;
  const items = [{ kind: 'image', d, box: { x: area.x, y: top, w: area.w, h: r.h }, fit: 'contain' }];
  if (capH) items.push({ kind: 'text', box: { x: area.x, y: top + r.h + g, w: area.w, h: capH }, lines });
  return items;
}

function posterPage(d, o) {
  const p = PAPER[o.size];
  let w = Math.min(p.w, p.h), hh = Math.max(p.w, p.h);
  if (o.orient === 'landscape' || (o.orient === 'auto' && d.ar > 1.05)) [w, hh] = [hh, w];
  const scale = Math.min(w, hh) / 210;
  const theme = THEMES[o.theme] || THEMES.none;
  const lines = o.caption ? captionLines(o.title.trim(), o.sub.trim(), scale, o.lettering) : [];
  const head = (o.heading || '').trim() ? [{ text: o.heading.trim(), ...letter(o.lettering, 30 * scale, theme.color) }] : [];
  const headH = head.length ? textHeight(head) : 0;
  let items;
  if (o.fit === 'cover') {
    const capH = lines.length ? textHeight(lines) : 0, pad = capH ? 7 * scale : 0, hpad = headH ? 6 * scale : 0;
    const top = headH ? headH + 2 * hpad : 0;
    const box = { x: 0, y: top, w, h: hh - top - (capH ? capH + 2 * pad : 0) };
    items = [{ kind: 'image', d, box, fit: 'cover' }];
    if (headH) items.push({ kind: 'text', box: { x: 12 * scale, y: hpad, w: w - 24 * scale, h: headH }, lines: head });
    if (capH) items.push({ kind: 'text', box: { x: 12 * scale, y: box.y + box.h + pad, w: w - 24 * scale, h: capH }, lines });
  } else {
    const m = Math.max(theme.emoji.length ? 18 : 12, Math.min(w, hh) * (theme.emoji.length ? 0.09 : 0.07));
    const gap = headH ? 5 * scale : 0;
    items = pictureBlock(d, { x: m, y: m + headH + gap, w: w - 2 * m, h: hh - 2 * m - headH - gap }, lines, 5 * scale);
    if (headH) items.unshift({ kind: 'text', box: { x: m, y: items[0].box.y - gap - headH, w: w - 2 * m, h: headH }, lines: head });
  }
  items.push(...decorations(w, hh, theme, scale, o.fit === 'cover' ? { top: !headH, bottom: !lines.length } : {}));
  return { w, h: hh, items };
}

// Seasonal emojis spaced around the edge of the page, inside what home printers can print.
function decorations(w, hh, theme, scale, { top = true, bottom = true } = {}) {
  if (!theme.emoji.length) return [];
  const size = (theme.corners ? 13 : 11) * scale, inset = 4 + size / 2, step = size * 2.1; // size in mm
  const spots = [];
  const item = ([x, y], i) => ({ kind: 'text', box: { x: x - size / 2, y: y - size / 2, w: size, h: size },
    lines: [{ text: theme.emoji[i % theme.emoji.length], font: 'emoji', weight: 400, size: size * 72 / 25.4 / 1.35, color: '#000' }] });
  // A calmer look: one emoji in each corner.
  if (theme.corners) return [[inset, inset], [w - inset, inset], [w - inset, hh - inset], [inset, hh - inset]].map(item);
  const along = (x1, y1, x2, y2) => {
    const len = Math.hypot(x2 - x1, y2 - y1), n = Math.max(1, Math.round(len / step));
    for (let i = 0; i < n; i++) spots.push([x1 + (x2 - x1) * (i / n), y1 + (y2 - y1) * (i / n)]);
  };
  // On "Fill the page", rows where a text band sits are left out so emojis don't cover the words.
  if (top) along(inset, inset, w - inset, inset);
  along(w - inset, inset, w - inset, hh - inset);
  if (bottom) along(w - inset, hh - inset, inset, hh - inset);
  along(inset, hh - inset, inset, inset);
  if (!top) spots.push([inset, inset]);
  if (!bottom) spots.push([w - inset, hh - inset]);
  return spots.map(item);
}

// Splits a big page across home-printer sheets, with cut marks to trim and tape them together.
function tilePlan(page, sheetKey) {
  const s = PAPER[sheetKey], M = 10;
  const plans = [[s.w, s.h], [s.h, s.w]].map(([sw, sh]) => {
    const cols = Math.ceil(page.w / (sw - 2 * M) - 1e-6), rows = Math.ceil(page.h / (sh - 2 * M) - 1e-6);
    return { sw, sh, cols, rows, n: cols * rows, tw: page.w / cols, th: page.h / rows };
  });
  return plans[0].n <= plans[1].n ? plans[0] : plans[1];
}

function tileSheets(page, plan) {
  const { sw, sh, cols, rows, tw, th } = plan;
  const ox = (sw - tw) / 2, oy = (sh - th) / 2, mark = { width: 0.2, color: '#8a8a8a' };
  const sheets = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const items = [{ kind: 'group', clip: { x: ox, y: oy, w: tw, h: th }, dx: ox - c * tw, dy: oy - r * th, items: page.items }];
    for (const [x, sx] of [[ox, -1], [ox + tw, 1]]) for (const [y, sy] of [[oy, -1], [oy + th, 1]]) {
      items.push({ kind: 'line', x1: x + sx * 2, y1: y, x2: x + sx * 8, y2: y, ...mark });
      items.push({ kind: 'line', x1: x, y1: y + sy * 2, x2: x, y2: y + sy * 8, ...mark });
    }
    items.push({ kind: 'text', box: { x: ox + 10, y: oy + th + 2.5, w: tw - 20, h: 5 },
      lines: [{ text: `Row ${r + 1}, column ${c + 1}  ·  sheet ${sheets.length + 1} of ${cols * rows}  ·  trim at the marks, then tape`, font: 'sans', weight: 400, size: 7, color: '#8a8a8a' }] });
    sheets.push({ w: sw, h: sh, items });
  }
  return sheets;
}

// Page counts a booklet of n drawings can have (multiples of 4, cover and back included), and how each fills.
// slots: pages for drawings; per: most drawings on a page; blanks: empty pages.
function bookPlans(n, hasMessage) {
  const fixed = 2 + (hasMessage ? 1 : 0), most = Math.ceil((n + fixed) / 4) * 4;
  const plans = [];
  for (let pages = 4; pages <= most; pages += 4) {
    const slots = pages - fixed;
    if (slots < 1 || slots * 4 < n) continue;
    plans.push(slots >= n ? { pages, slots, per: 1, blanks: slots - n } : { pages, slots, per: Math.ceil(n / slots), blanks: 0 });
  }
  return plans;
}

// The chosen page count, or by default the one with fewest blank pages (then the most pages),
// keeping to at most two drawings a page.
function bookPlan(n, hasMessage, pages) {
  const plans = bookPlans(n, hasMessage), roomy = plans.filter((p) => p.per <= 2);
  return plans.find((p) => p.pages === pages) || (roomy.length ? roomy : plans)
    .reduce((a, b) => (b.blanks < a.blanks || (b.blanks === a.blanks && b.pages > a.pages) ? b : a));
}

function bookPages(drawings, o) {
  const p = PAPER[o.paper], booklet = o.format === 'booklet';
  const pw = booklet ? p.h / 2 : p.w, ph = booklet ? p.w : p.h;
  const scale = pw / 210 * (booklet ? 1.1 : 1);
  const m = booklet ? 13 : 18;
  const area = { x: m, y: m, w: pw - 2 * m, h: ph - 2 * m };
  const pages = [];

  // Cover: title, the cover drawing the parent picked (any drawing, even one not inside), subtitle.
  const cover = o.coverDrawing || drawings[0];
  const theme = THEMES[o.theme] || THEMES.none;
  const cm = theme.emoji.length ? m + 9 * scale : m; // room for the decorations round the cover
  const title = [{ text: o.title.trim() || 'Our drawings', ...letter(o.lettering, 32 * scale, theme.emoji.length ? theme.color : INK) }];
  const titleH = textHeight(title) + 4;
  const items = [{ kind: 'text', box: { x: cm, y: cm + 6 * scale, w: pw - 2 * cm, h: titleH }, lines: title }];
  const below = { x: cm + 6, y: cm + 6 * scale + titleH + 8 * scale, w: pw - 2 * cm - 12, h: 0 };
  below.h = ph - cm - below.y;
  if (cover) {
    const block = pictureBlock(cover, below, o.sub.trim() ? [{ text: o.sub.trim(), font: 'sans', weight: 500, size: 13 * scale, color: SOFT }] : [], 7 * scale);
    // Pull a wide picture up under the title, then centre title and picture together on the page.
    const lift = block[0].box.y - below.y;
    const last = block[block.length - 1].box;
    const shift = (ph - (last.y + last.h - lift) - items[0].box.y) / 2;
    for (const it of block) it.box = { ...it.box, y: it.box.y - lift + shift };
    items[0].box = { ...items[0].box, y: items[0].box.y + shift };
    items.push(...block);
  }
  items.push(...decorations(pw, ph, theme, scale * 0.85));
  pages.push({ w: pw, h: ph, items });

  // Page 2: a message for the person receiving the book.
  const message = (o.message || '').trim();
  if (message) pages.push({ w: pw, h: ph, items: [messageBlock(message, { x: m + 8, y: m, w: area.w - 16, h: area.h * 0.8 }, scale, o.lettering)] });

  const caption = (d, sc) => {
    const sub = [d.drawn_on ? fmtDate(d.drawn_on) : '', d.event_name].filter(Boolean).join(' · ');
    return o.captions ? captionLines(d.name, sub, sc, o.lettering) : [];
  };
  // A booklet with a set page count may put two to four drawings on a page so there are no blank pages.
  const plan = booklet ? bookPlan(drawings.length, !!message, o.pages) : null;
  const groups = [];
  if (plan && plan.per > 1) {
    const base = Math.floor(drawings.length / plan.slots), extra = drawings.length % plan.slots;
    for (let i = 0, at = 0; i < plan.slots; i++) { const n = base + (i < extra ? 1 : 0); groups.push(drawings.slice(at, at + n)); at += n; }
  } else drawings.forEach((d) => groups.push([d]));
  for (const g of groups) {
    if (g.length === 1) { pages.push({ w: pw, h: ph, items: pictureBlock(g[0], area, caption(g[0], scale), 5 * scale) }); continue; }
    // Two wide drawings stack; otherwise a grid of two columns.
    const cols = g.length === 2 && g.every((d) => d.ar > 0.9) ? 1 : 2, rows = Math.ceil(g.length / cols), gap = 6 * scale;
    const cw = (area.w - gap * (cols - 1)) / cols, ch = (area.h - gap * (rows - 1)) / rows;
    const items = [];
    g.forEach((d, i) => {
      const r = Math.floor(i / cols), inRow = Math.min(cols, g.length - r * cols);
      const x = area.x + (area.w - (inRow * cw + (inRow - 1) * gap)) / 2 + (i % cols) * (cw + gap);
      items.push(...pictureBlock(d, { x, y: area.y + r * (ch + gap), w: cw, h: ch }, caption(d, scale * 0.7), 3 * scale));
    });
    pages.push({ w: pw, h: ph, items });
  }
  if (!booklet) return pages;

  const back = { w: pw, h: ph, items: [{ kind: 'text', box: { x: m, y: ph - m - 12, w: area.w, h: 10 },
    lines: [{ text: 'Made with Crayons on the Wall', font: 'sans', weight: 400, size: 8, color: SOFT }] }] };
  const blank = () => ({ w: pw, h: ph, items: [] });
  // Booklets need a multiple of 4 pages: with no message, a blank inside cover first; then blanks before the back.
  let pad = plan.pages - pages.length - 1;
  if (pad && !message) { pages.splice(1, 0, blank()); pad--; }
  for (let i = 0; i < pad; i++) pages.push(blank());
  pages.push(back);
  return pages;
}

// Wraps a message to the width, shrinking the type until it fits the box.
let measureCtx;
function wrapText(text, line, maxMm) {
  measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
  const k = 10; // measure at 10 px per mm
  measureCtx.font = `${line.weight} ${line.size * 25.4 / 72 * k}px ${FONTS[line.font]}`;
  const out = [];
  for (const para of text.split(/\n/)) {
    let cur = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && measureCtx.measureText(next).width > maxMm * k) { out.push(cur); cur = word; } else cur = next;
    }
    out.push(cur);
  }
  return out.map((t) => ({ ...line, text: t || ' ' }));
}

function messageBlock(message, box, scale, lettering) {
  let size = 16 * scale, lines;
  do {
    lines = wrapText(message, lettering && lettering !== 'classic' ? letter(lettering, size, INK) : { font: 'serif', weight: 500, size, color: INK }, box.w);
    size *= 0.92;
  } while (textHeight(lines) > box.h && size > 6);
  const hh = textHeight(lines);
  return { kind: 'text', box: { x: box.x, y: box.y + (box.h - hh) / 2, w: box.w, h: hh }, lines };
}

// Puts booklet pages two to a sheet side, in the order that folds into a book.
function impose(pages) {
  const n = pages.length, pw = pages[0].w, ph = pages[0].h;
  const spread = (l, r) => ({ w: pw * 2, h: ph, items: [
    { kind: 'group', clip: { x: 0, y: 0, w: pw, h: ph }, dx: 0, dy: 0, items: l.items },
    { kind: 'group', clip: { x: pw, y: 0, w: pw, h: ph }, dx: pw, dy: 0, items: r.items },
    { kind: 'line', x1: pw, y1: 2, x2: pw, y2: 7, width: 0.2, color: '#b0b0b0' },
    { kind: 'line', x1: pw, y1: ph - 7, x2: pw, y2: ph - 2, width: 0.2, color: '#b0b0b0' },
  ] });
  const sheets = [];
  for (let s = 0; s < n / 4; s++) {
    sheets.push(spread(pages[n - 1 - 2 * s], pages[2 * s]));
    sheets.push(spread(pages[2 * s + 1], pages[n - 2 - 2 * s]));
  }
  return sheets;
}

// ---------- drawing to a canvas (previews, and text for the PDF) ----------

function drawText(ctx, item, k, ox = 0, oy = 0) {
  const { box } = item;
  let y = box.y + (box.h - textHeight(item.lines)) / 2;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const l of item.lines) {
    const lh = lineMm(l), max = box.w * k;
    let px = l.size * 25.4 / 72 * k;
    const font = (s) => `${l.weight} ${s}px ${FONTS[l.font]}`;
    ctx.font = font(px);
    let text = l.text;
    const wide = ctx.measureText(text).width;
    if (wide > max) { px = Math.max(px * 0.62, px * max / wide); ctx.font = font(px); } // shrink long titles a little first
    if (ctx.measureText(text).width > max) {
      while (text.length > 1 && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
      text = text.trimEnd() + '…';
    }
    ctx.fillStyle = l.color;
    ctx.fillText(text, (box.x + box.w / 2 - ox) * k, (y + lh / 2 - oy) * k);
    y += lh;
  }
}

function drawItems(ctx, items, k, images) {
  for (const it of items) {
    if (it.kind === 'image') {
      const img = images.get(it.d.id);
      if (!img) continue;
      const r = fitRect(it.d.ar, it.box, it.fit);
      ctx.save(); ctx.beginPath(); ctx.rect(it.box.x * k, it.box.y * k, it.box.w * k, it.box.h * k); ctx.clip();
      ctx.drawImage(img, r.x * k, r.y * k, r.w * k, r.h * k);
      ctx.restore();
    } else if (it.kind === 'text') drawText(ctx, it, k);
    else if (it.kind === 'line') {
      ctx.strokeStyle = it.color; ctx.lineWidth = Math.max(0.5, it.width * k);
      ctx.beginPath(); ctx.moveTo(it.x1 * k, it.y1 * k); ctx.lineTo(it.x2 * k, it.y2 * k); ctx.stroke();
    } else if (it.kind === 'group') {
      ctx.save(); ctx.beginPath(); ctx.rect(it.clip.x * k, it.clip.y * k, it.clip.w * k, it.clip.h * k); ctx.clip();
      ctx.translate(it.dx * k, it.dy * k); drawItems(ctx, it.items, k, images); ctx.restore();
    }
  }
}

// A canvas showing the page, k CSS pixels per millimetre.
function pageCanvas(page, k, images, extra) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const c = h('canvas', { class: 'paper' });
  c.width = Math.round(page.w * k * dpr); c.height = Math.round(page.h * k * dpr);
  c.style.width = `${Math.round(page.w * k)}px`;
  const ctx = c.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, page.w * k, page.h * k);
  drawItems(ctx, page.items, k, images);
  if (extra) extra(ctx);
  return c;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('Could not load a picture.'));
    i.src = src;
  });
}

// Loads the small previews and notes each drawing's shape (ar = width / height).
async function loadPreviews(drawings) {
  const images = new Map();
  await Promise.all(drawings.map(async (d) => {
    try {
      const img = await loadImage(preview(d.id));
      images.set(d.id, img);
      d.ar = d.width && d.height ? d.width / d.height : img.naturalWidth / img.naturalHeight;
    } catch { d.ar = d.width && d.height ? d.width / d.height : 0.75; }
  }));
  return images;
}

const fontsReady = () => Promise.all(['600 20px Fraunces', '500 20px Fraunces', '400 20px "DM Sans"', '500 20px "DM Sans"', '700 20px "Mountains of Christmas"', '700 20px "Dancing Script"']
  .map((f) => document.fonts.load(f).catch(() => null)));

// ---------- PDF ----------

function jpegInfo(b) {
  if (b[0] !== 0xFF || b[1] !== 0xD8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { i += 2; continue; }
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], c: b[i + 9] };
    }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

// The full-size photo as JPEG bytes, made smaller only when it has far more pixels than 300 dpi needs.
async function printJpeg(d, edgeMm) {
  const res = await fetchWithin(`/api/drawings/${d.id}/original`, { credentials: 'same-origin' }, 120000);
  if (!res.ok) throw new Error(`Couldn't load “${d.name}”. Try again.`);
  const blob = await res.blob();
  let bytes = new Uint8Array(await blob.arrayBuffer());
  let info = jpegInfo(bytes);
  const needPx = Math.ceil(edgeMm / 25.4 * PRINT_DPI);
  if (!info || (info.c !== 1 && info.c !== 3) || Math.max(info.w, info.h) > needPx * 1.3) {
    const bmp = await createImageBitmap(blob);
    bytes = new Uint8Array(await (await toJpeg(bmp, Math.min(needPx, Math.max(bmp.width, bmp.height)), 0.92)).arrayBuffer());
    bmp.close && bmp.close();
    info = jpegInfo(bytes);
  }
  return { bytes, ...info };
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Text is drawn at 300 dpi with the site's fonts, so it prints sharp and any language works.
async function textImage(item) {
  const k = PRINT_DPI / 25.4;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(item.box.w * k)); c.height = Math.max(1, Math.round(item.box.h * k));
  const ctx = c.getContext('2d');
  const clear = typeof CompressionStream !== 'undefined';
  if (!clear) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
  drawText(ctx, item, k, item.box.x, item.box.y);
  if (!clear) {
    const jpg = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95))).arrayBuffer());
    return { w: c.width, h: c.height, filter: 'DCTDecode', bytes: jpg };
  }
  const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
  // Colour and transparency go in separately (PDF soft mask), so text can sit over a picture.
  const rgb = new Uint8Array((rgba.length / 4) * 3), alpha = new Uint8Array(rgba.length / 4);
  for (let i = 0, j = 0, a = 0; i < rgba.length; i += 4, j += 3, a++) {
    rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2]; alpha[a] = rgba[i + 3];
  }
  return { w: c.width, h: c.height, filter: 'FlateDecode', bytes: await deflate(rgb), alpha: await deflate(alpha) };
}

const num = (n) => String(Math.round(n * 1000) / 1000);
const rgbOp = (hex) => [1, 3, 5].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');
const pdfText = (s) => '<FEFF' + [...String(s)].map((ch) => {
  const c = ch.codePointAt(0);
  if (c < 0x10000) return c.toString(16).padStart(4, '0');
  const v = c - 0x10000;
  return ((0xD800 + (v >> 10)).toString(16) + (0xDC00 + (v & 0x3FF)).toString(16));
}).join('').toUpperCase() + '>';

function walk(items, fn) {
  for (const it of items) { fn(it); if (it.kind === 'group') walk(it.items, fn); }
}

async function buildPdf(sheets, title, { duplex = false, progress = () => {} } = {}) {
  const enc = new TextEncoder();
  const objs = [];
  const add = (dict, stream) => { objs.push({ dict, stream }); return objs.length; };
  const pagesId = add(null);

  // Every picture once, at the largest size it is printed.
  const need = new Map(), texts = new Map();
  for (const s of sheets) walk(s.items, (it) => {
    if (it.kind === 'image') {
      const r = fitRect(it.d.ar, it.box, it.fit);
      const e = need.get(it.d.id);
      need.set(it.d.id, { d: it.d, edge: Math.max(e ? e.edge : 0, r.w, r.h) });
    } else if (it.kind === 'text' && !texts.has(it)) texts.set(it, null);
  });
  const xobj = [], names = new Map();
  let i = 0;
  for (const { d, edge } of need.values()) {
    progress(`Preparing picture ${++i} of ${need.size}…`);
    const j = await printJpeg(d, edge);
    const id = add(`<< /Type /XObject /Subtype /Image /Width ${j.w} /Height ${j.h} /ColorSpace /${j.c === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.bytes.length} >>`, j.bytes);
    names.set(d.id, `D${xobj.length}`); xobj.push(`/D${xobj.length} ${id} 0 R`);
  }
  progress('Setting the text…');
  for (const it of texts.keys()) {
    const t = await textImage(it);
    const mask = t.alpha ? add(`<< /Type /XObject /Subtype /Image /Width ${t.w} /Height ${t.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${t.alpha.length} >>`, t.alpha) : 0;
    const id = add(`<< /Type /XObject /Subtype /Image /Width ${t.w} /Height ${t.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${t.filter}${mask ? ` /SMask ${mask} 0 R` : ''} /Length ${t.bytes.length} >>`, t.bytes);
    texts.set(it, `T${xobj.length}`); xobj.push(`/T${xobj.length} ${id} 0 R`);
  }
  const rasters = new Map();
  for (const s of sheets) walk(s.items, (it) => {
    if (it.kind !== 'raster') return;
    const id = add(`<< /Type /XObject /Subtype /Image /Width ${it.pw} /Height ${it.ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${it.bytes.length} >>`, it.bytes);
    rasters.set(it, `R${xobj.length}`); xobj.push(`/R${xobj.length} ${id} 0 R`);
  });
  const resId = add(`<< /XObject << ${xobj.join(' ')} >> >>`);

  const ops = (items, out) => {
    for (const it of items) {
      if (it.kind === 'image') {
        const r = fitRect(it.d.ar, it.box, it.fit), b = it.box;
        out.push(`q ${it.fit === 'cover' ? `${num(b.x)} ${num(b.y)} ${num(b.w)} ${num(b.h)} re W n ` : ''}${num(r.w)} 0 0 ${num(-r.h)} ${num(r.x)} ${num(r.y + r.h)} cm /${names.get(it.d.id)} Do Q`);
      } else if (it.kind === 'text' || it.kind === 'raster') {
        const b = it.box;
        out.push(`q ${num(b.w)} 0 0 ${num(-b.h)} ${num(b.x)} ${num(b.y + b.h)} cm /${it.kind === 'raster' ? rasters.get(it) : texts.get(it)} Do Q`);
      } else if (it.kind === 'line') {
        out.push(`q ${rgbOp(it.color)} RG ${num(it.width)} w ${num(it.x1)} ${num(it.y1)} m ${num(it.x2)} ${num(it.y2)} l S Q`);
      } else if (it.kind === 'group') {
        const c = it.clip;
        out.push(`q ${num(c.x)} ${num(c.y)} ${num(c.w)} ${num(c.h)} re W n 1 0 0 1 ${num(it.dx)} ${num(it.dy)} cm`);
        ops(it.items, out); out.push('Q');
      }
    }
    return out;
  };
  const kids = sheets.map((s) => {
    // Flip to millimetres from the top left, so layout numbers are used as they are.
    const content = enc.encode(ops(s.items, [`${num(MM_PT)} 0 0 ${num(-MM_PT)} 0 ${num(s.h * MM_PT)} cm`]).join('\n'));
    const cId = add(`<< /Length ${content.length} >>`, content);
    return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(s.w * MM_PT)} ${num(s.h * MM_PT)}] /Resources ${resId} 0 R /Contents ${cId} 0 R >>`);
  });
  objs[pagesId - 1] = { dict: `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>` };
  // PrintScaling /None asks print dialogs for "actual size", so sizes come out true.
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R /ViewerPreferences << /PrintScaling /None${duplex ? ' /Duplex /DuplexFlipShortEdge' : ''} >> >>`);
  const info = add(`<< /Title ${pdfText(title)} /Producer (Crayons on the Wall) >>`);

  progress('Making the PDF…');
  const parts = [], offsets = [];
  let offset = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); offset += b.length; };
  push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x37, 0x0A, 0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A])); // %PDF-1.7 + binary marker
  objs.forEach((o, n) => {
    offsets.push(offset);
    push(`${n + 1} 0 obj\n${o.dict}\n`);
    if (o.stream) { push('stream\n'); push(o.stream); push('\nendstream\n'); }
    push('endobj\n');
  });
  const xref = offset;
  push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'crayons.pdf' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------- small form pieces ----------

// A row of chips where one is picked.
function choice(label, options, value, onchange) {
  const row = h('div', { class: 'seg', role: 'group', 'aria-label': label });
  for (const [v, text] of options) {
    const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(v === value) }, text);
    b.addEventListener('click', () => {
      row.querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', 'true'); onchange(v);
    });
    row.append(b);
  }
  return h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), row);
}

function debounce(fn, ms = 120) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }

function makePdfButton(label, run) {
  const b = h('button', { type: 'button', class: 'btn' }, label);
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await run((msg) => { b.textContent = msg; }); }
    catch (x) { toast(x.message || 'Could not make the PDF.'); }
    b.disabled = false; b.textContent = label;
  });
  return b;
}

const printTips = (...extra) => h('ul', { class: 'tips small-text' },
  h('li', null, 'In the print window, choose ', h('b', null, 'Actual size'), ' or ', h('b', null, 'Scale 100%'), ', not “Fit to page”.'),
  ...extra.map((t) => h('li', null, t)),
  h('li', null, 'Thicker paper (120–200 gsm, or 32–70 lb) makes it feel special. Check your printer can take it.'));

// ---------- poster page ----------

async function showPoster(id) {
  const d = await api(`/api/drawings/${id}`);
  await fontsReady();
  const images = await loadPreviews([d]);
  const o = {
    size: usPaper() ? 'letter' : 'a4', orient: 'auto', fit: 'contain', caption: false, print: 'single',
    heading: '', theme: 'none', lettering: 'festive',
    title: d.name, sub: [d.drawn_on ? fmtDate(d.drawn_on) : '', d.event_name].filter(Boolean).join(' · '),
  };

  const headingInput = h('input', { maxlength: 60, placeholder: 'Merry Christmas, Granny!', oninput: (e) => { o.heading = e.target.value; redraw(); } });
  const stage = h('div', { class: 'print-stage' });
  const info = h('p', { class: 'muted small-text' });
  const printBox = h('div');
  const capFields = h('div', { class: 'cap-fields', hidden: true },
    h('label', null, 'Title', h('input', { value: o.title, maxlength: 80, oninput: (e) => { o.title = e.target.value; redraw(); } })),
    h('label', null, 'Second line', h('span', { class: 'hint' }, 'A date, an age, a name. Optional.'),
      h('input', { value: o.sub, maxlength: 80, oninput: (e) => { o.sub = e.target.value; redraw(); } })));

  const plan = () => {
    const page = posterPage(d, o);
    const home = PAPER[PAPER[o.size].home];
    const fitsHome = PAPER[o.size].w <= home.w + 0.5;
    const tiles = !fitsHome && o.print === 'tiles' ? tilePlan(page, PAPER[o.size].home) : null;
    return { page, home, fitsHome, tiles };
  };

  const draw = () => {
    const { page, home, fitsHome, tiles } = plan();
    const k = Math.min((stage.clientWidth || 480) / page.w, 620 / page.h);
    stage.replaceChildren(pageCanvas(page, k, images, tiles && ((ctx) => {
      ctx.strokeStyle = '#c94f6d'; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      for (let c = 1; c < tiles.cols; c++) { ctx.beginPath(); ctx.moveTo(c * tiles.tw * k, 0); ctx.lineTo(c * tiles.tw * k, page.h * k); ctx.stroke(); }
      for (let r = 1; r < tiles.rows; r++) { ctx.beginPath(); ctx.moveTo(0, r * tiles.th * k); ctx.lineTo(page.w * k, r * tiles.th * k); ctx.stroke(); }
    })));

    // Will it look sharp? Pixels per inch at the printed size.
    const img = page.items.find((it) => it.kind === 'image');
    const r = fitRect(d.ar, img.box, img.fit);
    const ppi = d.width ? Math.round(Math.max(d.width, d.height) / (Math.max(r.w, r.h) / 25.4)) : null;
    const size = `${PAPER[o.size].label}, ${page.w > page.h ? 'landscape' : 'portrait'}`;
    info.textContent = `${size}. ${tiles ? `Prints on ${tiles.n} ${home.label} sheets (${tiles.cols} across, ${tiles.rows} down) to trim and tape together.` : ''}`
      + (ppi && ppi < 120 ? ` This photo is ${d.width} × ${d.height} pixels, so it may look a little soft this big. A smaller size, or a closer photo, will be sharper.` : '');

    printBox.replaceChildren(fitsHome ? '' : choice('Print it on', [
      ['single', `One ${PAPER[o.size].label} sheet`],
      ['tiles', `${home.label} sheets to tape together`],
    ], o.print, (v) => { o.print = v; redraw(); }));
  };
  const redraw = debounce(draw);

  const sizes = usPaper() ? ['letter', 'tabloid', 'us18x24', 'a4', 'a3', 'a2'] : ['a4', 'a3', 'a2', 'letter', 'tabloid', 'us18x24'];
  const download = makePdfButton('Download PDF', async (progress) => {
    const { page, tiles } = plan();
    const sheets = tiles ? tileSheets(page, tiles) : [page];
    const blob = await buildPdf(sheets, `${d.name} – poster`, { progress });
    saveFile(blob, `${d.name} poster ${PAPER[o.size].label}${tiles ? ' tiled' : ''}.pdf`);
    toast('PDF saved. Open it to print.');
  });

  render(
    h('p', null, h('a', { href: `#/drawing/${d.id}` }, `← ${d.name}`)),
    h('h1', null, 'Make a poster'),
    h('p', { class: 'muted' }, 'A print-ready PDF at a standard paper size. Print it at home, or take it to a print shop for the big ones.'),
    h('div', { class: 'print-layout' },
      h('div', null, stage, info),
      h('div', { class: 'print-form' },
        h('label', null, 'Paper size', h('select', {
          onchange: (e) => { o.size = e.target.value; redraw(); },
        }, sizes.map((s) => h('option', { value: s, selected: s === o.size }, PAPER[s].label)))),
        printBox,
        choice('Orientation', [['auto', 'Automatic'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], o.orient, (v) => { o.orient = v; redraw(); }),
        choice('Picture', [['contain', 'Whole drawing, white border'], ['cover', 'Fill the page']], o.fit, (v) => { o.fit = v; redraw(); }),
        h('label', null, 'Text at the top', h('span', { class: 'hint' }, 'Optional. A greeting or a name.'), headingInput),
        h('ul', { class: 'chips', 'aria-label': 'Quick greetings' }, ['Merry Christmas!', 'Happy Holidays', 'Season’s Greetings', 'Happy New Year'].map((t) =>
          h('li', null, h('button', { type: 'button', class: 'chip', onclick: () => { headingInput.value = t; o.heading = t; redraw(); } }, t)))),
        choice('Lettering', Object.entries(LETTERING).map(([k, l]) => [k, l.label]), o.lettering, (v) => { o.lettering = v; redraw(); }),
        choice('Decorations', Object.entries(THEMES).map(([k, t]) => [k, t.label]), o.theme, (v) => { o.theme = v; redraw(); }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { o.caption = e.target.checked; capFields.hidden = !o.caption; redraw(); } }), 'Add a caption underneath'),
        capFields,
        download,
        printTips('Most home printers leave a thin white edge, even with “Fill the page”.'))));
  draw();
}

// ---------- storybook page ----------

async function showBook(params) {
  const folderId = params.get('folder'), eventId = params.get('event');
  const q = folderId ? `?folder=${encodeURIComponent(folderId)}` : eventId ? `?event=${encodeURIComponent(eventId)}` : '';
  const [{ folders }, { events }, { drawings: all }] = await Promise.all([api('/api/folders'), api('/api/events'), api(`/api/drawings${q}`)]);
  render(h('p', { class: 'muted' }, 'Opening your drawings…'));
  await fontsReady();
  const images = await loadPreviews(all);

  const source = folderId === 'unsorted' ? { name: 'Unsorted' } : folderId ? folders.find((f) => f.id === folderId) : eventId ? events.find((e) => e.id === eventId) : null;
  const key = (d) => `${d.drawn_on || d.created_at.slice(0, 10)} ${d.created_at}`;
  const months = all.map((d) => d.drawn_on || d.created_at.slice(0, 10)).sort();
  const monthName = (s) => new Date(s.slice(0, 7) + '-15T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const span = months.length ? [...new Set([monthName(months[0]), monthName(months[months.length - 1])])].join(' – ') : '';

  const picked = new Set(all.map((d) => d.id));
  const o = {
    paper: usPaper() ? 'letter' : 'a4', format: 'booklet', captions: true, order: 'old', lettering: 'festive', theme: 'none',
    title: source ? source.name : 'Our drawings', sub: span, cover: null, message: '', pages: null,
  };
  const chosen = () => all.filter((d) => picked.has(d.id)).sort((a, b) => (key(a) < key(b) ? -1 : 1) * (o.order === 'old' ? 1 : -1));

  const stage = h('div', { class: 'book-stage' });
  const info = h('p', { class: 'muted small-text' });
  // Cover picker: tap any drawing from this folder or event.
  const coverPicker = h('div', { class: 'cover-picker', role: 'radiogroup', 'aria-label': 'Cover picture' },
    all.map((d) => {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', title: d.name, 'aria-label': d.name },
        h('img', { src: preview(d.id), alt: '' }));
      b.addEventListener('click', () => {
        o.cover = d.id;
        coverPicker.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        redraw();
      });
      b.dataset.id = d.id;
      return b;
    }));

  const pagesField = h('div');
  const draw = () => {
    const list = chosen();
    // Page count choice, for booklets: fewer pages put more drawings on a page instead of leaving blanks.
    const plans = o.format === 'booklet' && list.length ? bookPlans(list.length, !!o.message.trim()) : [];
    const plan = plans.length ? bookPlan(list.length, !!o.message.trim(), o.pages) : null;
    const label = (p) => `${p.pages} pages${p.per > 1 ? ` · up to ${p.per} a page` : p.blanks ? ` · ${p.blanks} blank` : ''}`;
    pagesField.replaceChildren(...(plans.length > 1 ? [choice('Pages', plans.map((p) => [p.pages, label(p)]), plan.pages, (v) => { o.pages = v; redraw(); })] : []));
    o.coverDrawing = all.find((d) => d.id === o.cover) || list[0];
    coverPicker.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(!!o.coverDrawing && x.dataset.id === o.coverDrawing.id)));
    const pages = list.length ? bookPages(list, o) : [];
    const booklet = o.format === 'booklet';
    // Show pages the way the finished book opens: cover alone, then pairs.
    const k = 120 / (pages[0] ? pages[0].w : 148);
    const groups = booklet ? [[0], ...Array.from({ length: (pages.length - 2) / 2 }, (_, i) => [1 + 2 * i, 2 + 2 * i]), [pages.length - 1]] : pages.map((_, i) => [i]);
    stage.replaceChildren(...(pages.length ? groups.map((g) => h('div', { class: 'spread' },
      g.map((i) => h('figure', null, pageCanvas(pages[i], k, images), h('figcaption', null, i === 0 ? 'Cover' : booklet && i === pages.length - 1 ? 'Back' : `Page ${i + 1}`))))) : [h('p', { class: 'empty' }, 'Pick at least one drawing.')]));
    const paper = PAPER[o.paper].label;
    info.textContent = !pages.length ? '' : booklet
      ? `${pages.length} pages, ${pages.length / 4 === 1 ? 'one sheet' : `${pages.length / 4} sheets`} of ${paper} printed on both sides.${pages.length > 40 ? ' Over about 40 pages a booklet gets hard to fold: try one drawing per page, or two books.' : ''}`
      : `${pages.length} pages of ${paper}.`;
  };
  const redraw = debounce(draw);

  const picks = h('div', { class: 'picks' }, all.map((d) => h('label', { class: 'pick' },
    h('input', { type: 'checkbox', checked: true, onchange: (e) => { e.target.checked ? picked.add(d.id) : picked.delete(d.id); redraw(); } }),
    h('img', { src: preview(d.id), alt: '', loading: 'lazy' }), h('span', null, d.name))));
  const setAll = (on) => { picks.querySelectorAll('input').forEach((c) => { c.checked = on; }); all.forEach((d) => (on ? picked.add(d.id) : picked.delete(d.id))); redraw(); };

  const download = makePdfButton('Download PDF', async (progress) => {
    const list = chosen();
    if (!list.length) throw new Error('Pick at least one drawing.');
    o.coverDrawing = all.find((d) => d.id === o.cover) || list[0];
    const pages = bookPages(list, o);
    const booklet = o.format === 'booklet';
    const blob = await buildPdf(booklet ? impose(pages) : pages, o.title || 'Storybook', { duplex: booklet, progress });
    saveFile(blob, `${o.title || 'Storybook'} ${booklet ? 'booklet' : 'book'} ${PAPER[o.paper].label}.pdf`);
    toast('PDF saved. Open it to print.');
  });
  const back = folderId ? `#/folder/${folderId}` : eventId ? `#/event/${eventId}` : '#/';

  render(
    h('p', null, h('a', { href: back }, `← ${source ? source.name : 'Your collection'}`)),
    h('h1', null, 'Make a storybook'),
    h('p', { class: 'muted' }, 'Turn a folder of drawings into a little book you print at home. Fold and staple, or punch and tie with ribbon.'),
    h('div', { class: 'print-layout book' },
      h('div', null, stage, info),
      h('div', { class: 'print-form' },
        h('label', null, 'Drawings from', h('select', {
          onchange: (e) => { location.hash = `#/book${e.target.value}`; },
        }, h('option', { value: '' }, 'All drawings'),
        h('option', { value: '?folder=unsorted', selected: folderId === 'unsorted' }, 'Unsorted'),
        folders.map((f) => h('option', { value: `?folder=${f.id}`, selected: f.id === folderId }, `Folder: ${f.name}`)),
        events.map((e) => h('option', { value: `?event=${e.id}`, selected: e.id === eventId }, `Event: ${e.name}`)))),
        h('label', null, 'Title', h('input', { value: o.title, maxlength: 60, oninput: (e) => { o.title = e.target.value; redraw(); } })),
        h('label', null, 'Under the cover picture', h('span', { class: 'hint' }, 'Dates, or “by Mia, age 5”.'),
          h('input', { value: o.sub, maxlength: 60, oninput: (e) => { o.sub = e.target.value; redraw(); } })),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Cover picture'),
          h('span', { class: 'hint small-text muted' }, 'Tap the drawing to put on the front.'), coverPicker),
        h('label', null, 'Message on page 2', h('span', { class: 'hint' }, 'Optional. For whoever gets the book, like “For Granny, with love from Mia”.'),
          h('textarea', { rows: 4, maxlength: 600, oninput: (e) => { o.message = e.target.value; redraw(); } })),
        choice('Paper', [['a4', 'A4'], ['letter', 'US Letter']], o.paper, (v) => { o.paper = v; redraw(); }),
        choice('Book style', [['booklet', 'Fold-and-staple booklet'], ['full', 'One drawing per page']], o.format, (v) => { o.format = v; redraw(); }),
        pagesField,
        choice('Lettering', Object.entries(LETTERING).map(([k, l]) => [k, l.label]), o.lettering, (v) => { o.lettering = v; redraw(); }),
        choice('Cover decorations', Object.entries(THEMES).map(([k, t]) => [k, t.label]), o.theme, (v) => { o.theme = v; redraw(); }),
        choice('Order', [['old', 'Oldest first'], ['new', 'Newest first']], o.order, (v) => { o.order = v; redraw(); }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { o.captions = e.target.checked; redraw(); } }), 'Names and dates under each drawing'),
        download,
        printTips(
          'Booklet: print on both sides and choose “flip on short edge”. Fold the stack in half and staple twice along the fold.',
          'No two-sided printing? Print the odd pages, put the stack back in the tray, then print the even pages.',
          'One drawing per page: punch holes and tie with ribbon, or slip the pages into a binder.'))),
    h('div', { class: 'row spread', style: 'margin-top:28px' }, h('h2', { style: 'margin:0' }, `Drawings in the book`),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => setAll(true) }, 'Select all'),
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => setAll(false) }, 'Select none'))),
    all.length ? picks : h('p', { class: 'empty' }, 'No drawings here yet.'));
  draw();
}
