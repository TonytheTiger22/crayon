// Posters, cards, gift tags, notebook covers and a scarf, at /app/#/make.
// Turns a drawing into a clean, flat shape in its own colours, or a calm pattern, and lays it out for printing at home.
// Everything happens in the browser. Uses print.js for paper sizes, lettering and the PDF, and patterns.js for the patterns.
'use strict';

(() => {
  const { paletteTile, extractPalette, paperColour } = window.CrayonPremium._test;
  const EXAMPLES = [['heart', 'Heart'], ['ghost', 'Ghost'], ['xmas-tree-paint', 'Painted tree'], ['gold-print', 'Gold print'], ['nativity-clean', 'Nativity'], ['squares', 'Squares']];
  const PRODUCTS = [['poster', 'Poster'], ['card', 'Card'], ['tags', 'Gift tags'], ['notebook', 'Notebook cover'], ['scarf', 'Scarf']];
  const DESIGNS = [['shape', 'Clean shape'], ['photo', 'The drawing itself'], ['repeat', 'Small repeat'], ['terrazzo', 'Terrazzo'], ['waves', 'Soft wave']];
  const NOTEBOOKS = { a5: ['A5', 148, 210], a6: ['A6', 105, 148], comp: ['7.5 × 9.75 in', 190.5, 247.6] };
  const MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const MAX_PIXELS = MOBILE ? 16e6 : 200e6; // the largest canvas phones and computers can make

  const hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const rgb = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const lum = ([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const tint = (c, f) => hex(c.map((v) => v + (255 - v) * f));
  const newCanvas = (w, hh) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh)); return c; };

  // ---------- the clean shape ----------

  // How far a pixel is from the paper. Lighter than the paper doesn't count, so glare and flash stay paper.
  function inkiness(p, paper) {
    const l = lum(p), q = lum(paper);
    return Math.hypot(Math.max(0, q - l), 1.3 * Math.hypot(p[0] - l - paper[0] + q, p[1] - l - paper[1] + q, p[2] - l - paper[2] + q));
  }

  // Three box blurs, close to a Gaussian. (Safari has no canvas blur filter.)
  function blur(src, w, hh, r) {
    let a = src, b = new Float32Array(src.length);
    for (let pass = 0; pass < 3; pass++) for (const [n, m, step, line] of [[w, hh, 1, w], [hh, w, w, 1]]) {
      for (let j = 0; j < m; j++) {
        const at = j * line; let sum = 0;
        for (let i = -r; i <= r; i++) sum += a[at + Math.max(0, Math.min(n - 1, i)) * step];
        for (let i = 0; i < n; i++) {
          b[at + i * step] = sum / (2 * r + 1);
          sum += a[at + Math.min(n - 1, i + r + 1) * step] - a[at + Math.max(0, i - r) * step];
        }
      }
      [a, b] = [b, a === src ? new Float32Array(src.length) : a];
    }
    return a;
  }

  // Groups touching pixels for which same(k) holds; calls each(list of pixels, touches the edge).
  function regions(w, hh, same, each) {
    const seen = new Uint8Array(w * hh);
    for (let s = 0; s < w * hh; s++) {
      if (seen[s] || !same(s)) continue;
      const list = [s]; seen[s] = 1; let edge = false;
      for (let i = 0; i < list.length; i++) {
        const k = list[i], x = k % w, y = (k / w) | 0;
        if (!x || !y || x === w - 1 || y === hh - 1) edge = true;
        for (const n of [x ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]) if (n >= 0 && n < w * hh && !seen[n] && same(n)) { seen[n] = 1; list.push(n); }
      }
      each(list, edge);
    }
  }

  // The outlines of one colour's area, as smoothed closed loops.
  function outlines(lab, w, hh, id) {
    const W = w + 1, next = new Map(), at = (x, y) => x >= 0 && y >= 0 && x < w && y < hh && lab[y * w + x] === id;
    const add = (a, b) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
      if (!at(x, y)) continue;
      const k = y * W + x;
      if (!at(x, y - 1)) add(k, k + 1);
      if (!at(x + 1, y)) add(k + 1, k + 1 + W);
      if (!at(x, y + 1)) add(k + 1 + W, k + W);
      if (!at(x - 1, y)) add(k + W, k);
    }
    const loops = [];
    for (const [start, outs] of next) while (outs.length) {
      const pts = []; let k = start;
      do { pts.push([k % W, (k / W) | 0]); const l = next.get(k); k = l.pop(); } while (k !== start && next.get(k) && next.get(k).length);
      if (pts.length < 12) continue;
      let p = pts;
      for (let i = 0; i < 6; i++) p = p.map((c, j) => { const a = p[(j + p.length - 1) % p.length], b = p[(j + 1) % p.length]; return [(a[0] + 2 * c[0] + b[0]) / 4, (a[1] + 2 * c[1] + b[1]) / 4]; });
      loops.push(p.filter((_, j) => j % 3 === 0));
    }
    return loops;
  }

  // The drawing as flat areas of its own colours: { w, h, bold, layers: [{ color, area, path }] }.
  // bold: false when the drawing is mostly fine lines or many small dabs, which look better as they are.
  // colours: how many colours to keep. smooth: 1 (keeps detail) to 10 (bold and simple).
  function cleanShape(img, { colours = 5, smooth = 4 } = {}) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, s = 560 / Math.max(iw, ih);
    const c = newCanvas(iw * s, ih * s), w = c.width, hh = c.height, x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, w, hh);
    const d = x.getImageData(0, 0, w, hh).data, paper = paperColour(img), at = (k) => [d[k * 4], d[k * 4 + 1], d[k * 4 + 2]];
    const ink = new Uint8Array(w * hh);
    for (let k = 0; k < w * hh; k++) ink[k] = inkiness(at(k), paper) > 48 ? 1 : 0;

    // Merge the closest colours (dark ones look alike sooner) until there are as few as asked for; the more used colour of a pair wins.
    let pal = extractPalette(img, paper).filter((p) => inkiness(p, paper) > 48).map((p) => ({ c: p, all: [p] }));
    if (!pal.length) return null;
    while (pal.length > colours) {
      let best = [0, 1], bd = Infinity;
      for (let i = 0; i < pal.length; i++) for (let j = i + 1; j < pal.length; j++) { const v = dist(pal[i].c, pal[j].c) * (0.3 + (lum(pal[i].c) + lum(pal[j].c)) / 510); if (v < bd) { bd = v; best = [i, j]; } }
      pal[best[0]].all.push(...pal[best[1]].all); pal.splice(best[1], 1); // most used first, so the first of the pair stays
    }
    const fields = pal.map(() => new Float32Array(w * hh)), all = new Float32Array(w * hh);
    for (let k = 0; k < w * hh; k++) {
      if (!ink[k]) continue;
      const p = at(k); let b = 0, bd = Infinity;
      pal.forEach((g, j) => { for (const q of g.all) { const v = dist(p, q); if (v < bd) { bd = v; b = j; } } });
      fields[b][k] = 1; all[k] = 1;
    }
    const soft = fields.map((f) => blur(f, w, hh, smooth)), body = blur(all, w, hh, smooth);
    const nearest = (k) => { let b = 0; for (let j = 1; j < soft.length; j++) if (soft[j][k] > soft[b][k]) b = j; return b; };
    const lab = new Int8Array(w * hh).fill(-1), total = w * hh;
    for (let k = 0; k < total; k++) if (body[k] > 0.42) lab[k] = nearest(k);
    // Leave out specks and dark photo corners, and fill pinholes.
    regions(w, hh, (k) => lab[k] >= 0, (list, edge) => { if (list.length < total * (edge ? 0.02 : 0.0012)) for (const k of list) lab[k] = -1; });
    regions(w, hh, (k) => lab[k] < 0, (list, edge) => { if (!edge && list.length < total * 0.0025) for (const k of list) lab[k] = nearest(k); });

    let pieces = 0;
    pal.forEach((_, j) => regions(w, hh, (k) => lab[k] === j, (list) => {
      if (list.length >= total * 0.0006) { pieces++; return; }
      // A dot of one colour inside another takes on its neighbour's colour
      for (const k of list) { let b = -1; for (let n = 0; n < soft.length; n++) if (n !== j && (b < 0 || soft[n][k] > soft[b][k])) b = n; if (b >= 0) lab[k] = b; }
    }));
    let inked = 0, kept = 0;
    for (let k = 0; k < total; k++) if (ink[k]) { inked++; if (lab[k] >= 0) kept++; }

    let x0 = w, y0 = hh, x1 = 0, y1 = 0; const area = pal.map(() => 0);
    for (let k = 0; k < total; k++) if (lab[k] >= 0) { const px = k % w, py = (k / w) | 0; area[lab[k]]++; x0 = Math.min(x0, px); x1 = Math.max(x1, px + 1); y0 = Math.min(y0, py); y1 = Math.max(y1, py + 1); }
    if (x1 <= x0) return null;
    const layers = pal.map((g, j) => {
      const path = new Path2D();
      for (const loop of outlines(lab, w, hh, j)) {
        const mid = (a, b) => [(a[0] + b[0]) / 2 - x0, (a[1] + b[1]) / 2 - y0], n = loop.length;
        path.moveTo(...mid(loop[n - 1], loop[0]));
        loop.forEach((p, i) => path.quadraticCurveTo(p[0] - x0, p[1] - y0, ...mid(p, loop[(i + 1) % n])));
        path.closePath();
      }
      const m = lum(g.c); // a touch stronger, as photos of crayon come out dull
      return { color: hex(g.c.map((v) => m + (v - m) * 1.18)), area: area[j], path };
    }).filter((l) => l.area).sort((a, b) => b.area - a.area);
    return { w: x1 - x0, h: y1 - y0, layers, pieces, kept: kept / inked, bold: kept / inked > 0.8 && pieces <= 24 };
  }

  // Draws the shape centred at cx, cy inside bw × bh. one: a single colour, leaving the drawing's lighter parts open.
  function drawShape(ctx, shape, cx, cy, bw, bh, { off = new Set(), one = '' } = {}) {
    const k = Math.min(bw / shape.w, bh / shape.h);
    let layers = shape.layers.filter((l) => !off.has(l.color));
    if (one) {
      const dark = [...shape.layers].sort((a, b) => lum(rgb(a.color)) - lum(rgb(b.color))), sum = dark.reduce((t, l) => t + l.area, 0);
      let got = 0; layers = dark.filter((l) => { const take = got < sum * 0.55; got += l.area; return take; });
    }
    ctx.save(); ctx.translate(cx - shape.w * k / 2, cy - shape.h * k / 2); ctx.scale(k, k); ctx.lineJoin = 'round'; ctx.lineWidth = 1.3;
    for (const l of layers) { ctx.fillStyle = ctx.strokeStyle = one || l.color; ctx.stroke(l.path); ctx.fill(l.path, 'evenodd'); } // the thin stroke closes hairline gaps
    ctx.restore();
  }

  // The drawing itself with the paper taken away, shadows included: a canvas with a see-through background.
  function liftPaper(img, maxPx = 2600) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, f = Math.min(1, maxPx / Math.max(iw, ih));
    const c = newCanvas(iw * f, ih * f), w = c.width, hh = c.height, x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, w, hh);
    // How bright the paper is across the photo: the light end of each square of a grid, or the overall paper where a square is all drawing.
    const G = 20, small = newCanvas(G * 10, G * 10), sx = small.getContext('2d', { willReadFrequently: true });
    sx.drawImage(img, 0, 0, G * 10, G * 10);
    const sd = sx.getImageData(0, 0, G * 10, G * 10).data, paper = paperColour(img), map = [0, 1, 2].map(() => new Float32Array(G * G));
    for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
      const px = [];
      for (let y = 0; y < 10; y++) for (let k = 0; k < 10; k++) { const i = ((gy * 10 + y) * G * 10 + gx * 10 + k) * 4; px.push([sd[i], sd[i + 1], sd[i + 2]]); }
      const p = px.sort((a, b) => lum(a) - lum(b))[70], use = dist(p, paper) < 60 && inkiness(p, paper) < 40 ? p : paper;
      for (let z = 0; z < 3; z++) map[z][gy * G + gx] = use[z];
    }
    const soft = map.map((m) => blur(m, G, G, 1)), id = x.getImageData(0, 0, w, hh), d = id.data;
    for (let y = 0; y < hh; y++) {
      const fy = Math.max(0, Math.min(G - 1.001, y / hh * G - 0.5)), y0 = fy | 0, ty = fy - y0;
      for (let k = 0; k < w; k++) {
        const fx = Math.max(0, Math.min(G - 1.001, k / w * G - 0.5)), x0 = fx | 0, tx = fx - x0, a = y0 * G + x0, i = (y * w + k) * 4;
        let low = 255;
        for (let z = 0; z < 3; z++) {
          const m = soft[z], p = (m[a] * (1 - tx) + m[a + 1] * tx) * (1 - ty) + (m[a + G] * (1 - tx) + m[a + G + 1] * tx) * ty;
          const v = Math.max(0, Math.min(255, (d[i + z] / p * 1.1 - 0.02) * 255)); d[i + z] = v; if (v < low) low = v;
        }
        const al = 1 - low / 255; // white becomes see-through; the colour that is left is worked out so it looks the same on white
        if (al > 0) for (let z = 0; z < 3; z++) d[i + z] = (d[i + z] - (1 - al) * 255) / al;
        d[i + 3] = al * 255;
      }
    }
    x.putImageData(id, 0, 0);
    return c;
  }

  // The best clean version of a drawing, px on its long side, on a see-through background. For other pages, such as the homepage.
  function art(img, px = 900) {
    const shape = cleanShape(img);
    if (!shape || !shape.bold) return liftPaper(img, px);
    const k = px / Math.max(shape.w, shape.h), c = newCanvas(shape.w * k, shape.h * k);
    drawShape(c.getContext('2d'), shape, c.width / 2, c.height / 2, c.width, c.height);
    return c;
  }

  // ---------- designs: everything below is in millimetres, k canvas pixels per millimetre ----------

  // Fills a box with the chosen design. s: { shape, lifted, design, bg, off, seed }, unit: how big a pattern repeat is.
  function paintDesign(ctx, s, b, k, unit) {
    ctx.save(); ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
    ctx.fillStyle = s.bg; ctx.fillRect(b.x, b.y, b.w, b.h);
    const on = s.shape ? s.shape.layers.filter((l) => !s.off.has(l.color)).map((l) => l.color) : [];
    const seen = on.filter((c) => dist(rgb(c), rgb(s.bg)) > 60), cols = (seen.length ? seen : ['#2b1a3f']).slice(0, 3);
    if (s.design === 'photo') {
      const iw = s.lifted.width, ih = s.lifted.height, f = Math.min(b.w / iw, b.h / ih);
      ctx.drawImage(s.lifted, b.x + (b.w - iw * f) / 2, b.y + (b.h - ih * f) / 2, iw * f, ih * f);
    } else if (s.design === 'shape') {
      if (s.shape) drawShape(ctx, s.shape, b.x + b.w / 2, b.y + b.h / 2, b.w * 0.8, b.h * 0.8, { off: s.off });
    } else if (s.design === 'repeat' && s.shape) {
      // Half-drop rows of the small shape, always upright.
      const mh = unit * 0.2, mw = mh * s.shape.w / s.shape.h, sx = Math.max(mw * 1.9, unit * 0.2), sy = mh * 2;
      const m = newCanvas(mw * k * 1.1, mh * k * 1.1), mx = m.getContext('2d');
      drawShape(mx, s.shape, m.width / 2, m.height / 2, mw * k, mh * k, { one: cols[0] });
      const nx = Math.ceil(b.w / sx / 2) + 1, ny = Math.ceil(b.h / sy / 2) + 1;
      for (let i = -nx; i <= nx; i++) for (let j = -ny; j <= ny; j++) {
        ctx.drawImage(m, b.x + b.w / 2 + i * sx - m.width / k / 2, b.y + b.h / 2 + (j + (i & 1 ? 0.5 : 0)) * sy - m.height / k / 2, m.width / k, m.height / k);
      }
    } else {
      const tile = paletteTile(s.design === 'waves' ? 'waves' : 'terrazzo', s.design === 'waves' ? cols.slice(-1) : cols, s.bg, s.seed, s.design === 'waves' ? 0 : 0.12);
      for (let y = b.y; y < b.y + b.h; y += unit) for (let x = b.x; x < b.x + b.w; x += unit) ctx.drawImage(tile, x, y, unit + 0.5 / k, unit + 0.5 / k);
    }
    ctx.restore();
  }

  // Text from print.js, drawn where the canvas is already scaled to millimetres.
  function words(ctx, k, text, box, size, s, color = INK, weight) {
    if (!text.trim()) return;
    const line = { ...letter(s.lettering, size, color), text: text.trim() };
    if (weight) line.weight = weight;
    ctx.save(); ctx.scale(1 / k, 1 / k); drawText(ctx, { box, lines: [line] }, k); ctx.restore();
  }

  const MARK = { color: '#9a93a5', w: 0.2 };
  const rule = (ctx, x1, y1, x2, y2) => { ctx.strokeStyle = MARK.color; ctx.lineWidth = MARK.w; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };

  // A poster: the design with a white edge, and an optional small line of text below it.
  function posterFace(s, w, hh) {
    return { w, h: hh, paint(ctx, k) {
      const e = Math.min(w, hh) * 0.055, cap = s.by.trim() ? Math.min(w, hh) * 0.075 : 0;
      paintDesign(ctx, s, { x: e, y: e, w: w - 2 * e, h: hh - 2 * e - cap }, k, Math.min(w, hh) * 0.8);
      words(ctx, k, s.by, { x: e, y: hh - e - cap * 0.8, w: w - 2 * e, h: cap * 0.8 }, 12 * Math.min(w, hh) / 210, s);
    } };
  }

  function cardFront(s, w, hh) {
    return { w, h: hh, paint(ctx, k) {
      const e = 7, cap = s.front.trim() ? 25 : 0;
      paintDesign(ctx, s, { x: e, y: e, w: w - 2 * e, h: hh - 2 * e - cap }, k, 105);
      words(ctx, k, s.front, { x: e + 2, y: hh - e - cap + 3, w: w - 2 * e - 4, h: cap - 3 }, 24, s, INK, s.lettering === 'modern' ? 700 : 0);
    } };
  }
  function cardInside(s, w, hh) {
    return { w, h: hh, paint(ctx, k) {
      if (!s.message.trim()) return;
      const item = messageBlock(s.message.trim(), { x: 16, y: 16, w: w - 32, h: hh - 32 }, 1.1, s.lettering);
      ctx.save(); ctx.scale(1 / k, 1 / k); drawText(ctx, item, k); ctx.restore();
    } };
  }
  const cardBack = (s, w, hh) => ({ w, h: hh, paint(ctx, k) { words(ctx, k, s.by, { x: 12, y: hh - 24, w: w - 24, h: 10 }, 9, s, SOFT); } });

  // The card as it prints: the outside on one side of the sheet and the message on the other. Folds down the middle.
  function cardSheets(s) {
    const p = PAPER[s.paper], wide = s.orient === 'landscape';
    const w = wide ? p.w : p.h / 2, hh = wide ? p.h / 2 : p.w, W = wide ? p.w : p.h, H = wide ? p.h : p.w;
    const put = (ctx, face, x, y, k, turn) => { ctx.save(); ctx.translate(x, y); if (turn) { ctx.translate(face.w, face.h); ctx.rotate(Math.PI); } face.paint(ctx, k); ctx.restore(); };
    const fold = (ctx) => { if (wide) { rule(ctx, 1, H / 2, 5, H / 2); rule(ctx, W - 5, H / 2, W - 1, H / 2); } else { rule(ctx, W / 2, 1, W / 2, 5); rule(ctx, W / 2, H - 5, W / 2, H - 1); } };
    const out = [{ w: W, h: H, paint(ctx, k) {
      put(ctx, cardBack(s, w, hh), 0, 0, k, wide); // on a card that opens upwards, the back prints upside down
      put(ctx, cardFront(s, w, hh), wide ? 0 : w, wide ? hh : 0, k); fold(ctx);
    } }];
    if (s.message.trim()) out.push({ w: W, h: H, paint(ctx, k) { put(ctx, cardInside(s, w, hh), wide ? 0 : w, wide ? hh : 0, k); } });
    return { w, h: hh, sheets: out };
  }

  // Nine tags to cut out, in three looks that go together.
  function tagSheet(s) {
    const p = PAPER[s.paper], tw = 52, th = 82, gap = 6, cols = 3, rows = 3;
    const x0 = (p.w - cols * tw - (cols - 1) * gap) / 2, y0 = (p.h - rows * th - (rows - 1) * gap) / 2;
    return { w: p.w, h: p.h, paint(ctx, k) {
      const on = s.shape ? s.shape.layers.filter((l) => !s.off.has(l.color)).map((l) => l.color) : [];
      const inks = on.filter((c) => lum(rgb(c)) < 175), main = inks[0] || '#2b1a3f';
      const accent = on.find((c) => c !== main && lum(rgb(c)) > 90 && lum(rgb(c)) < 200) || on.find((c) => c !== main) || '#c94f6d';
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = x0 + c * (tw + gap), y = y0 + r * (th + gap), look = (r + c) % 3, cut = 11;
        const path = () => { ctx.beginPath(); ctx.moveTo(x + cut, y); ctx.lineTo(x + tw - cut, y); ctx.lineTo(x + tw, y + cut * 1.2); ctx.lineTo(x + tw, y + th); ctx.lineTo(x, y + th); ctx.lineTo(x, y + cut * 1.2); ctx.closePath(); };
        ctx.save(); path(); ctx.clip();
        ctx.fillStyle = look === 0 ? s.bg : look === 1 ? '#ffffff' : accent; ctx.fillRect(x, y, tw, th);
        const cap = s.tag.trim() ? 13 : 0, dark = look === 2 || (look === 0 && lum(rgb(s.bg)) < 110);
        const bw = tw * 0.72, bh = th - 24 - cap;
        if (look === 0 && s.design === 'photo') { const f = Math.min((tw - 6) / s.lifted.width, bh / s.lifted.height); ctx.drawImage(s.lifted, x + tw / 2 - s.lifted.width * f / 2, y + 15 + (th - 21 - cap) / 2 - s.lifted.height * f / 2, s.lifted.width * f, s.lifted.height * f); }
        else if (s.shape) drawShape(ctx, s.shape, x + tw / 2, y + 15 + (th - 21 - cap) / 2, bw, bh, look === 0 ? { off: s.off } : { one: look === 1 ? main : '#ffffff' });
        words(ctx, k, s.tag, { x: x + 3, y: y + th - cap - 3, w: tw - 6, h: cap }, 13, s, dark ? '#ffffff' : INK, s.lettering === 'modern' ? 700 : 0);
        ctx.restore();
        ctx.strokeStyle = MARK.color; ctx.lineWidth = MARK.w; path(); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + tw / 2, y + 7.5, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    } };
  }

  // A front cover to trim and stick on: a plain strip along the spine, the design, and a name label.
  function notebookFace(s, w, hh) {
    return { w, h: hh, paint(ctx, k) {
      const strip = w * 0.085, on = s.shape ? s.shape.layers.filter((l) => !s.off.has(l.color)).map((l) => l.color) : [];
      paintDesign(ctx, s, { x: strip, y: 0, w: w - strip, h: hh }, k, w * 0.9);
      ctx.fillStyle = on.find((c) => lum(rgb(c)) < 140) || '#2b1a3f'; ctx.fillRect(0, 0, strip, hh);
      if (s.label.trim()) {
        const lw = w * 0.6, lh = hh * 0.12, lx = strip + (w - strip - lw) / 2, ly = hh * (s.design === 'shape' ? 0.83 : 0.4);
        ctx.fillStyle = '#fff'; ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(lx, ly, lw, lh, 2.5); else ctx.rect(lx, ly, lw, lh); ctx.fill(); ctx.strokeStyle = '#2b1a3f'; ctx.lineWidth = 0.35; ctx.stroke();
        words(ctx, k, s.label, { x: lx + 3, y: ly, w: lw - 6, h: lh }, 18 * w / 148, s, INK, s.lettering === 'modern' ? 700 : 0);
      }
    } };
  }
  function notebookSheet(s) {
    const p = PAPER[s.paper], [, w, hh] = NOTEBOOKS[s.book], f = notebookFace(s, w, hh), x = (p.w - w) / 2, y = (p.h - hh) / 2;
    return { w: p.w, h: p.h, paint(ctx, k) {
      ctx.save(); ctx.translate(x, y); f.paint(ctx, k); ctx.restore();
      for (const [cx, sx] of [[x, -1], [x + w, 1]]) for (const [cy, sy] of [[y, -1], [y + hh, 1]]) { rule(ctx, cx + sx * 2, cy, cx + sx * 8, cy); rule(ctx, cx, cy + sy * 2, cx, cy + sy * 8); }
    } };
  }

  // A square scarf: a wide border in the drawing's darkest strong colour, a thin line in a second one, and the design inside.
  function scarfFace(s) {
    const S = s.scarf * 10;
    return { w: S, h: S, paint(ctx, k) {
      if (!s.border) return paintDesign(ctx, s, { x: 0, y: 0, w: S, h: S }, k, S * 0.5);
      const on = s.shape ? s.shape.layers.filter((l) => !s.off.has(l.color)).map((l) => l.color) : [], wide = on.find((c) => lum(rgb(c)) < 150) || '#2b1a3f';
      const thin = on.filter((c) => c !== wide && dist(rgb(c), rgb(s.bg)) > 60).sort((a, b) => dist(rgb(b), rgb(wide)) - dist(rgb(a), rgb(wide)))[0] || '#c94f6d';
      const a = S * 0.075, b = S * 0.02, l = S * 0.016, i = a + b + l + b / 2;
      ctx.fillStyle = wide; ctx.fillRect(0, 0, S, S);
      ctx.fillStyle = s.bg; ctx.fillRect(a, a, S - 2 * a, S - 2 * a);
      paintDesign(ctx, s, { x: i, y: i, w: S - 2 * i, h: S - 2 * i }, k, S * 0.45);
      ctx.strokeStyle = thin; ctx.lineWidth = l; ctx.strokeRect(a + b + l / 2, a + b + l / 2, S - 2 * (a + b) - l, S - 2 * (a + b) - l);
    } };
  }

  // ---------- making files ----------

  function renderFace(face, dpi) {
    const k = Math.min(dpi / 25.4, Math.sqrt(MAX_PIXELS / (face.w * face.h))), c = newCanvas(face.w * k, face.h * k), ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.imageSmoothingQuality = 'high'; ctx.scale(k, k); face.paint(ctx, k);
    return c;
  }
  const toBlob = (c, type, q) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('This device ran out of memory making the file. Try a smaller size.'))), type, q));

  async function facesPdf(faces, title, progress, duplex) {
    const sheets = [];
    for (const [i, f] of faces.entries()) {
      progress(faces.length > 1 ? `Drawing page ${i + 1} of ${faces.length}…` : 'Drawing the page…');
      await new Promise((r) => setTimeout(r, 20));
      const c = renderFace(f, PRINT_DPI), jpg = new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.95)).arrayBuffer());
      sheets.push({ w: f.w, h: f.h, items: [{ kind: 'raster', bytes: jpg, pw: c.width, ph: c.height, box: { x: 0, y: 0, w: f.w, h: f.h } }] });
      c.width = c.height = 1; // give the memory back straight away on phones
    }
    return buildPdf(sheets, title, { duplex, progress });
  }

  // A big poster split over home-printer sheets, with marks to trim and tape.
  function tiled(face, sheetKey) {
    const plan = tilePlan(face, sheetKey);
    return { plan, faces: tileSheets({ ...face, items: [] }, plan).map((sheet, n) => {
      const g = sheet.items[0];
      return { w: sheet.w, h: sheet.h, paint(ctx, k) {
        ctx.save(); ctx.beginPath(); ctx.rect(g.clip.x, g.clip.y, g.clip.w, g.clip.h); ctx.clip(); ctx.translate(g.dx, g.dy); face.paint(ctx, k); ctx.restore();
        ctx.save(); ctx.scale(1 / k, 1 / k); drawItems(ctx, sheet.items.slice(1), k, new Map()); ctx.restore();
      } };
    }) };
  }

  // ---------- page ----------

  // The row that switches between everything a drawing can become. current: a product, or 'patterns'.
  function switcher(h, current, id) {
    const q = id ? `d=${encodeURIComponent(id)}` : '';
    return h('nav', { class: 'chips mk-switch', 'aria-label': 'What to make' },
      [...PRODUCTS.map(([p, label]) => [p, label, `#/make/${p}${q && `?${q}`}`]), ['patterns', 'Patterns', `#/patterns${q && `?${q}`}`]]
        .map(([p, label, href]) => h('a', { class: 'chip', href, 'aria-pressed': String(p === current), 'aria-current': p === current ? 'page' : null }, label)));
  }

  // opts.sources: [{ id, label, src, original }]; opts.start: the drawing to open first; opts.product: what to make.
  async function mount(main, h, toast, opts = {}) {
    await Promise.all([fontsReady(), document.fonts.load('700 20px "DM Sans"').catch(() => null)]);
    const own = !!(opts.sources && opts.sources.length);
    const sources = own ? opts.sources : EXAMPLES.map(([id, label]) => ({ id, label, src: `/img/${id}.jpg` }));
    const product = PRODUCTS.some(([p]) => p === opts.product) ? opts.product : 'poster';
    const s = {
      design: product === 'notebook' ? 'terrazzo' : 'shape', colours: 5, smooth: 4, off: new Set(), bg: '#ffffff', seed: 5,
      lettering: 'modern', paper: usPaper() ? 'letter' : 'a4', size: usPaper() ? 'letter' : 'a4', split: 'single', orient: 'portrait',
      by: '', front: '', message: '', tag: '', label: '', book: 'a5', scarf: 90, border: true, shape: null, lifted: null, img: null, src: null,
    };
    if (product === 'scarf' || product === 'tags') s.bg = '#fbf8f1';

    const stage = h('div', { class: 'print-stage mk-stage' }), info = h('p', { class: 'muted small-text' }), actions = h('div', { class: 'row' });
    const samples = h('div', { class: 'pv-samples' }), swatches = h('div', { class: 'pv-swatches pv-pal' }), bgRow = h('div', { class: 'pv-swatches' });
    const colourBox = h('div', { class: 'mk-colours' }), paletteBox = h('div'), shapeBox = h('div', { class: 'pv-group' }), options = h('div', { class: 'mk-options' });

    const turned = () => s.orient === 'landscape';
    const posterSize = () => { const p = PAPER[s.size]; return turned() ? [p.h, p.w] : [p.w, p.h]; };
    // What to show on screen: [face, caption].
    function faces() {
      if (product === 'poster') return [[posterFace(s, ...posterSize()), '']];
      if (product === 'card') { const c = cardSheets(s); return s.message.trim() ? [[cardFront(s, c.w, c.h), 'Front'], [cardInside(s, c.w, c.h), 'Inside']] : [[cardFront(s, c.w, c.h), 'Front, folded']]; }
      if (product === 'tags') return [[tagSheet(s), '']];
      if (product === 'notebook') { const [, w, hh] = NOTEBOOKS[s.book]; return [[notebookFace(s, w, hh), '']]; }
      return [[scarfFace(s), '']];
    }

    let queued = false;
    const draw = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; redraw(); }); };
    function redraw() {
      if (!s.img) return;
      const list = faces(), dpr = Math.min(2, window.devicePixelRatio || 1);
      stage.replaceChildren(...list.map(([f, cap]) => {
        const room = list.length > 1 ? 285 : 560, k = Math.min(room / f.w, 640 / f.h);
        const c = renderFace(f, k * dpr * 25.4); c.className = 'paper'; c.style.width = `${Math.round(f.w * k)}px`;
        c.setAttribute('role', 'img'); c.setAttribute('aria-label', `${cap || PRODUCTS.find(([p]) => p === product)[1]} preview`);
        return h('figure', { class: 'mk-face' }, c, cap && h('figcaption', { class: 'muted small-text' }, cap));
      }));
      const paper = PAPER[s.paper].label;
      if (product === 'poster') {
        const big = PAPER[s.size].home !== s.size, plan = big && s.split === 'tiled' ? tilePlan({ w: posterSize()[0], h: posterSize()[1] }, PAPER[s.size].home) : null;
        info.textContent = plan ? `${plan.n} sheets of ${PAPER[PAPER[s.size].home].label} to trim and tape together.` : `One ${PAPER[s.size].label} page.${big ? ' For a print shop or a large printer.' : ''}`;
      } else info.textContent = {
        card: `One ${paper} sheet, folded in half.${s.message.trim() ? ' Print on both sides and flip on the short edge.' : ' Blank inside, unless you add a message.'}`,
        tags: `Nine tags on one ${paper} sheet. Cut along the lines and punch the hole.`,
        notebook: `One ${paper} sheet. Trim at the marks and stick it on the front of a notebook.`,
        scarf: `${s.scarf} × ${s.scarf} cm, as a picture file for a fabric printer. Ask them how much of the edge the hem uses.`,
      }[product];
    }

    function reshape() { if (s.img) s.shape = cleanShape(s.img, s); buildColours(); draw(); }

    const chip = (col, on, onclick, label) => h('button', { type: 'button', class: `pv-chip${on ? ' on' : ''}`, title: label, 'aria-label': label, 'aria-pressed': String(!!on), style: `background:${col}`, onclick });
    function buildColours() {
      const cols = s.shape ? s.shape.layers.map((l) => l.color) : [];
      s.off = new Set([...s.off].filter((c) => cols.includes(c)));
      swatches.replaceChildren(...cols.map((c) => chip(c, !s.off.has(c), () => {
        if (!s.off.has(c) && s.off.size === cols.length - 1) return toast('Keep at least one colour.');
        if (s.off.has(c)) s.off.delete(c); else s.off.add(c);
        buildColours(); draw();
      }, `Colour ${c}`)));
      const bgs = [['#ffffff', 'White'], ['#fbf8f1', 'Cream'], ...cols.map((c) => [tint(rgb(c), 0.82), `Pale ${c}`]), ...cols.map((c) => [c, c])];
      const pick = h('input', { type: 'color', value: s.bg, 'aria-label': 'Any background colour' });
      pick.addEventListener('input', () => { s.bg = pick.value; draw(); });
      bgRow.replaceChildren(...bgs.map(([c, l]) => chip(c, s.bg === c, () => { s.bg = c; buildColours(); draw(); }, l)), pick);
    }
    const slider = (label, key, min, max, fmt) => {
      const out = h('output', null, fmt(s[key])), inp = h('input', { type: 'range', min, max, step: 1, value: s[key], 'aria-label': label }), later = debounce(reshape, 60);
      inp.addEventListener('input', () => { s[key] = +inp.value; out.textContent = fmt(s[key]); later(); });
      return h('label', { class: 'pv-slider' }, h('span', null, label, ' ', out), inp);
    };
    const text = (label, key, placeholder, max = 60) => h('label', null, label, h('input', { maxlength: max, placeholder, value: s[key], oninput: (e) => { s[key] = e.target.value; draw(); } }));
    const pick = (label, list, key, after) => choice(label, list, s[key], (v) => { s[key] = v; if (after) after(); draw(); });
    const papers = [['a4', 'A4'], ['letter', 'US Letter']];

    const showHide = () => { paletteBox.hidden = s.design === 'photo'; shapeBox.hidden = !['shape', 'repeat'].includes(s.design); };
    function buildOptions() {
      const lettering = pick('Lettering', ['modern', 'script', 'classic'].map((l) => [l, LETTERING[l].label]), 'lettering');
      const turn = choice('Direction', [['portrait', 'Upright'], ['landscape', 'Wide']], s.orient, (v) => { s.orient = v; draw(); });
      const list = {
        poster: () => {
          const how = PAPER[s.size].home !== s.size && pick('How to print it', [['single', 'One big page'], ['tiled', 'Split over home sheets']], 'split');
          return [pick('Size', Object.entries(PAPER).map(([v, p]) => [v, p.label]), 'size', buildOptions), how, turn, text('Words underneath', 'by', 'Heart by Ava, age 5'), lettering];
        },
        card: () => [turn, text('Words on the front', 'front', 'Merry Christmas', 40),
          h('label', null, 'Message inside', h('textarea', { rows: 4, maxlength: 600, placeholder: 'Dear Granny…', oninput: (e) => { s.message = e.target.value; draw(); } }, s.message)),
          text('Small line on the back', 'by', 'Drawn by Ava, age 5'), lettering, pick('Paper', papers, 'paper')],
        tags: () => [text('Words on the tags', 'tag', 'Love, Ava', 24), lettering, pick('Paper', papers, 'paper')],
        notebook: () => [pick('Notebook size', Object.entries(NOTEBOOKS).map(([v, [l]]) => [v, l]), 'book'), text('Name on the label', 'label', 'Mom’s ideas', 30), lettering, pick('Paper', papers, 'paper')],
        scarf: () => [pick('Size', [[90, '90 cm'], [70, '70 cm'], [55, '55 cm']], 'scarf'), pick('Border', [[true, 'With a border'], [false, 'No border']], 'border')],
      }[product]();
      options.replaceChildren(...list.filter(Boolean));
    }

    // The full-size photo is only fetched when it will be printed.
    async function printable() {
      if (s.design !== 'photo' || !s.src || !s.src.original) return s.lifted;
      const res = await fetch(s.src.original, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('The full-size photo could not load. Try again.');
      return liftPaper(await createImageBitmap(await res.blob()), MOBILE ? 2600 : 5000);
    }
    const button = makePdfButton(product === 'scarf' ? 'Download the scarf design' : 'Download to print', async (progress) => {
      if (!s.img) return;
      progress('Getting ready…');
      const small = s.lifted, name = `${s.name} ${PRODUCTS.find(([p]) => p === product)[1].toLowerCase()}`;
      s.lifted = await printable();
      try {
        if (product === 'scarf') {
          progress('Making your file…'); await new Promise((r) => setTimeout(r, 30));
          const c = renderFace(scarfFace(s), 200);
          return saveFile(await toBlob(c, 'image/png'), `${name} ${s.scarf} cm.png`);
        }
        let pages;
        if (product === 'poster') { const f = posterFace(s, ...posterSize()); pages = PAPER[s.size].home !== s.size && s.split === 'tiled' ? tiled(f, PAPER[s.size].home).faces : [f]; }
        else pages = product === 'card' ? cardSheets(s).sheets : [product === 'tags' ? tagSheet(s) : notebookSheet(s)];
        saveFile(await facesPdf(pages, name, progress, product === 'card' && pages.length > 1), `${name}.pdf`);
      } finally { s.lifted = small; }
    });

    async function use(img, src, label) {
      s.img = img; s.src = src; s.name = label; s.off = new Set();
      s.shape = cleanShape(img, s); s.lifted = liftPaper(img);
      if (['shape', 'photo'].includes(s.design)) { s.design = s.shape && s.shape.bold ? 'shape' : 'photo'; showDesign(); }
      const ar = s.design !== 'photo' && s.shape ? s.shape.w / s.shape.h : (img.naturalWidth || img.width) / (img.naturalHeight || img.height);
      s.orient = ar > 1.15 ? 'landscape' : 'portrait';
      buildColours(); buildOptions(); draw();
    }
    let asked = 0;
    async function open(src) {
      const mine = ++asked, im = new Image(); im.src = src.src;
      samples.querySelectorAll('.pv-thumb').forEach((t) => t.classList.toggle('on', t.dataset.id === String(src.id)));
      try { await im.decode(); } catch { return toast('That drawing could not load.'); }
      if (mine === asked) await use(im, src, src.label);
    }
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
    file.addEventListener('change', async () => {
      const f = file.files[0]; file.value = ''; if (!f) return;
      asked++;
      try { await use(await createImageBitmap(f), null, f.name.replace(/\.[^.]+$/, '')); samples.querySelectorAll('.pv-thumb').forEach((t) => t.classList.remove('on')); }
      catch { toast('That picture could not be opened.'); }
    });
    for (const src of sources) {
      const b = h('button', { type: 'button', class: 'pv-thumb', title: src.label, 'aria-label': src.label, onclick: () => open(src) }, h('img', { src: src.src, alt: '', loading: 'lazy' }));
      b.dataset.id = src.id; samples.append(b);
    }
    samples.append(h('button', { type: 'button', class: 'pv-thumb pv-upload', onclick: () => file.click() }, '+ From this device'));

    paletteBox.append(h('h3', null, 'Colours from the drawing'), swatches, shapeBox);
    colourBox.append(paletteBox, h('h3', null, 'Background'), bgRow);
    shapeBox.append(slider('How many colours', 'colours', 1, 7, (v) => v), slider('How simple', 'smooth', 1, 10, (v) => v));
    const designRow = choice('Design', DESIGNS, s.design, (v) => { s.design = v; showHide(); draw(); });
    const showDesign = () => { designRow.querySelectorAll('.chip').forEach((b, i) => b.setAttribute('aria-pressed', String(DESIGNS[i][0] === s.design))); showHide(); };
    const designs = product === 'tags' ? [] : [h('h3', null, '2. Pick a design'),
      designRow];
    designRow.querySelector('.field-label').hidden = true;
    showHide();
    actions.append(button);
    main.replaceChildren(
      h('div', { class: 'pv-head' }, h('h1', null, 'Make something'),
        h('p', { class: 'muted' }, own ? 'Turn a drawing into something to hang up, send or wrap. It all happens on this device.' : 'Try it with our examples, or pick a picture from this device. It stays on this device.')),
      switcher(h, product, own ? opts.start : ''),
      h('div', { class: 'pv-layout' },
        h('div', { class: 'pv-controls card' }, h('h3', null, '1. Pick a drawing'), samples, file, designs, colourBox, h('h3', null, product === 'tags' ? '2. Make it yours' : '3. Make it yours'), options),
        h('div', { class: 'pv-stage' }, stage, h('div', { class: 'mk-bar' }, info, actions), product !== 'scarf' && printTips())));
    window.scrollTo(0, 0);
    await open(sources.find((d) => String(d.id) === String(opts.start)) || sources[0]);
  }

  window.CrayonKeepsakes = { mount, switcher, art, _test: { cleanShape, drawShape, liftPaper } };
})();
