// Premium · Pattern studio (admin testing only).
// Turns a drawing into repeat patterns and wallpaper, all in the browser:
// - "From the colours": picks the drawing's crayon colours and makes stripes, checks, confetti, patchwork or waves.
// - "From the drawing": lifts the drawing off the paper and repeats it as a print (grid, half-drop, brick, mirror, scattered).
// Nothing is uploaded: a drawing picked from this device stays in the browser.
'use strict';

(() => {
  const SAMPLES = [
    ['rainbow', 'Rainbow'], ['scales', 'Scales'], ['squares', 'Squares'], ['gold-print', 'Gold print'],
    ['ghost', 'Ghost'], ['xmas-tree-paint', 'Painted tree'], ['xmas-colouring', 'Christmas colouring'], ['nativity-clean', 'Nativity'],
  ];

  const PALETTE_STYLES = [
    ['stripes', 'Crayon stripes'], ['check', 'Gingham check'], ['confetti', 'Confetti dabs'],
    ['patchwork', 'Patchwork'], ['waves', 'Scribble waves'],
  ];
  const PRINT_STYLES = [
    ['grid', 'Straight repeat'], ['halfdrop', 'Half-drop'], ['brick', 'Brick'],
    ['mirror', 'Mirror'], ['toss', 'Scattered'],
  ];

  // ---------- small helpers ----------

  function rng(seed) { // mulberry32: the same seed always gives the same pattern
    let a = seed >>> 0;
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const hex = ([r, g, b]) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const rgb = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

  // The paper colour: the median of a band around the edge of the photo.
  function paperColour(img) {
    const s = 120, c = canvas(s, s), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, s, s);
    const d = x.getImageData(0, 0, s, s).data, r = [], g = [], b = [], band = 8;
    for (let y = 0; y < s; y++) for (let k = 0; k < s; k++) {
      if (y >= band && y < s - band && k >= band && k < s - band) continue;
      const i = (y * s + k) * 4; r.push(d[i]); g.push(d[i + 1]); b.push(d[i + 2]);
    }
    const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
    return [med(r), med(g), med(b)];
  }

  // The drawing's main colours: k-means on the pixels that are not paper.
  function extractPalette(img, paper, k = 7) {
    const s = 140, c = canvas(s, Math.round(s * img.height / img.width)), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height).data, px = [];
    for (let i = 0; i < d.length; i += 4) {
      const p = [d[i], d[i + 1], d[i + 2]];
      if (dist(p, paper) > 55) px.push(p);
    }
    if (px.length < 20) return [[201, 79, 109], [90, 61, 200], [47, 138, 90], [255, 200, 80]];
    const r = rng(7), cent = [px[Math.floor(r() * px.length)]];
    while (cent.length < k) { // k-means++ start: far-apart colours
      const w = px.map((p) => Math.min(...cent.map((q) => dist(p, q))) ** 2), tot = w.reduce((a, b) => a + b, 0);
      let t = r() * tot, j = 0; while (t > w[j] && j < w.length - 1) t -= w[j++];
      cent.push(px[j].slice());
    }
    let counts = [];
    for (let it = 0; it < 12; it++) {
      const sum = cent.map(() => [0, 0, 0]); counts = cent.map(() => 0);
      for (const p of px) {
        let best = 0, bd = Infinity;
        cent.forEach((q, j) => { const dd = dist(p, q); if (dd < bd) { bd = dd; best = j; } });
        sum[best][0] += p[0]; sum[best][1] += p[1]; sum[best][2] += p[2]; counts[best]++;
      }
      cent.forEach((q, j) => { if (counts[j]) for (let z = 0; z < 3; z++) q[z] = sum[j][z] / counts[j]; });
    }
    const out = cent.map((c2, j) => ({ c: c2, n: counts[j] })).filter((o) => o.n > px.length * 0.025).sort((a, b) => b.n - a.n);
    const merged = []; // drop near-duplicates
    for (const o of out) if (!merged.some((m) => dist(m, o.c) < 28)) merged.push(o.c.map(Math.round));
    // Boost a touch, as photos of crayon come out dull.
    return merged.map(([R, G, B]) => {
      const m = (R + G + B) / 3, f = 1.18;
      return [R, G, B].map((v) => Math.max(0, Math.min(255, m + (v - m) * f)));
    });
  }

  // The motif: the cropped drawing with the paper made see-through, optionally in one colour.
  function makeMotif(img, paper, o) {
    const z = o.zoom, cw = img.width / z, ch = img.height / z;
    const sx = Math.max(0, Math.min(img.width - cw, img.width * o.cx / 100 - cw / 2));
    const sy = Math.max(0, Math.min(img.height - ch, img.height * o.cy / 100 - ch / 2));
    const long = 520, sc = long / Math.max(cw, ch);
    const c = canvas(cw * sc, ch * sc), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, sx, sy, cw, ch, 0, 0, c.width, c.height);
    if (o.lift > 0 || o.ink) {
      const id = x.getImageData(0, 0, c.width, c.height), d = id.data, t = o.lift, ink = o.ink && rgb(o.ink);
      for (let i = 0; i < d.length; i += 4) {
        const dd = dist([d[i], d[i + 1], d[i + 2]], paper);
        let a = t > 0 ? Math.max(0, Math.min(1, (dd - t) / (t * 0.6 + 12))) : 1;
        if (ink) { a *= Math.min(1, dd / 90); d[i] = ink[0]; d[i + 1] = ink[1]; d[i + 2] = ink[2]; }
        d[i + 3] = Math.round(a * 255);
      }
      x.putImageData(id, 0, 0);
    }
    return c;
  }

  // ---------- crayon drawing ----------

  // A waxy crayon line: a few thin, slightly wobbly strokes on top of each other.
  function crayonLine(x, pts, w, col, r) {
    x.strokeStyle = col; x.lineCap = 'round'; x.lineJoin = 'round';
    for (let k = 0; k < 4; k++) {
      x.globalAlpha = 0.28 + r() * 0.3; x.lineWidth = w * (0.45 + r() * 0.45);
      const ox = (r() - 0.5) * w * 0.5, oy = (r() - 0.5) * w * 0.5;
      x.beginPath();
      pts.forEach(([px, py], i) => (i ? x.lineTo(px + ox, py + oy) : x.moveTo(px + ox, py + oy)));
      x.stroke();
    }
    x.globalAlpha = 1;
  }

  // Fills the current clip with hatching, like a child colouring in.
  function hatch(x, bx, by, bw, bh, col, r, angle = -0.5, gap = 7) {
    const L = Math.hypot(bw, bh), cx = bx + bw / 2, cy = by + bh / 2, ca = Math.cos(angle), sa = Math.sin(angle);
    for (let s = -L / 2; s < L / 2; s += gap * (0.7 + r() * 0.6)) {
      const j = (r() - 0.5) * 6;
      const p1 = [cx + ca * -L / 2 - sa * (s + j), cy + sa * -L / 2 + ca * (s + j)];
      const p2 = [cx + ca * L / 2 - sa * (s - j), cy + sa * L / 2 + ca * (s - j)];
      crayonLine(x, [p1, p2], gap * 1.4, col, r);
    }
  }

  // Paper grain: fine specks of the background over the crayon, so it reads as wax on paper.
  function grain(x, T, bg, r) {
    const id = x.getImageData(0, 0, T, T), d = id.data, b = rgb(bg);
    for (let i = 0; i < d.length; i += 4) {
      const v = r();
      if (v < 0.09) { const f = 0.35 + r() * 0.5; for (let z = 0; z < 3; z++) d[i + z] = d[i + z] + (b[z] - d[i + z]) * f; }
      else if (v > 0.985) { for (let z = 0; z < 3; z++) d[i + z] *= 0.9; }
    }
    x.putImageData(id, 0, 0);
  }

  // Draws fn at the tile and its 8 neighbours, so shapes that cross an edge wrap round seamlessly.
  const wrap = (T, fn) => { for (const dx of [-T, 0, T]) for (const dy of [-T, 0, T]) fn(dx, dy); };

  // ---------- pattern tiles ----------

  function paletteTile(style, cols, bg, seed, density) {
    const T = 900, c = canvas(T, T), x = c.getContext('2d', { willReadFrequently: true }), r = rng(seed);
    x.fillStyle = bg; x.fillRect(0, 0, T, T);
    const pick = () => cols[Math.floor(r() * cols.length)];
    if (style === 'stripes') {
      let px = 0, i = 0;
      const widths = [];
      while (px < T) { const w = (40 + r() * 90) * (1.4 - density * 0.8); widths.push(w); px += w; }
      const f = T / px; px = 0;
      for (const w0 of widths) {
        const w = w0 * f, col = cols[i++ % cols.length];
        if (r() < 0.75 - density * 0.4 && widths.length > 3) { px += w; continue; }
        x.save(); x.beginPath(); x.rect(px + 3, -5, w - 6, T + 10); x.clip();
        hatch(x, px, -40, w, T + 80, col, r, Math.PI / 2 + (r() - 0.5) * 0.2, 6);
        x.restore(); px += w;
      }
    } else if (style === 'check') {
      const n = 6, band = T / n, w = band * (0.35 + density * 0.4);
      x.globalCompositeOperation = 'multiply';
      for (let k = 0; k < n; k++) {
        const col = cols[k % Math.min(cols.length, 3)];
        x.save(); x.beginPath(); x.rect(k * band, 0, w, T); x.clip(); hatch(x, k * band, -40, w, T + 80, col, r, Math.PI / 2, 6); x.restore();
        x.save(); x.beginPath(); x.rect(0, k * band, T, w); x.clip(); hatch(x, -40, k * band, T + 80, w, col, r, 0, 6); x.restore();
      }
      x.globalCompositeOperation = 'source-over';
    } else if (style === 'confetti') {
      const n = Math.round(40 + density * 140);
      for (let k = 0; k < n; k++) {
        const cx = r() * T, cy = r() * T, rw = 18 + r() * 26, rh = rw * (0.45 + r() * 0.3), a = r() * Math.PI, col = pick();
        wrap(T, (dx, dy) => {
          if (cx + dx < -80 || cx + dx > T + 80 || cy + dy < -80 || cy + dy > T + 80) return;
          x.save(); x.translate(cx + dx, cy + dy); x.rotate(a);
          x.beginPath(); x.ellipse(0, 0, rw, rh, 0, 0, Math.PI * 2); x.clip();
          hatch(x, -rw, -rh, rw * 2, rh * 2, col, rng(k * 31 + seed), 0.6, 5);
          x.restore();
        });
      }
    } else if (style === 'patchwork') {
      const n = 6, s = T / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        if (r() > 0.35 + density * 0.6) continue;
        x.save(); x.beginPath(); x.rect(i * s + 6, j * s + 6, s - 12, s - 12); x.clip();
        hatch(x, i * s, j * s, s, s, pick(), r, -0.6 + r() * 1.2, 7);
        x.restore();
      }
      x.strokeStyle = '#3a3a3a';
      for (let k = 0; k <= n; k++) {
        crayonLine(x, [[k * s + (r() - 0.5) * 4, -10], [k * s + (r() - 0.5) * 4, T + 10]], 4, '#555', r);
        crayonLine(x, [[-10, k * s + (r() - 0.5) * 4], [T + 10, k * s + (r() - 0.5) * 4]], 4, '#555', r);
      }
    } else if (style === 'waves') {
      const rows = Math.round(6 + density * 10), per = 3, amp = T / rows * 0.32;
      for (let k = 0; k < rows; k++) {
        const y0 = (k + 0.5) * T / rows, col = cols[k % cols.length], ph = r() * Math.PI * 2, pts = [];
        for (let px = -30; px <= T + 30; px += 6) pts.push([px, y0 + Math.sin(px / T * Math.PI * 2 * per + ph) * amp + (r() - 0.5) * 2]);
        crayonLine(x, pts, 16, col, r); crayonLine(x, pts, 12, col, r);
      }
    }
    grain(x, T, bg, rng(seed + 1));
    return c;
  }

  // Repeats the motif into one seamless tile.
  function printTile(style, motif, bg, gapPct, seed) {
    const mw = motif.width, mh = motif.height, g = 1 + gapPct / 100, cw = mw * g, ch = mh * g;
    let W = cw, H = ch;
    if (style === 'halfdrop') W = cw * 2;
    if (style === 'brick') H = ch * 2;
    if (style === 'mirror') { W = cw * 2; H = ch * 2; }
    if (style === 'toss') { W = cw * 2.2; H = W; }
    const c = canvas(W, H), x = c.getContext('2d');
    x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height);
    const put = (px, py, flipX, flipY, rot = 0, sc = 1) => {
      for (const dx of [-c.width, 0, c.width]) for (const dy of [-c.height, 0, c.height]) {
        x.save(); x.translate(px + dx, py + dy); x.rotate(rot); x.scale(flipX ? -sc : sc, flipY ? -sc : sc);
        x.drawImage(motif, -mw / 2, -mh / 2); x.restore();
      }
    };
    if (style === 'grid') put(cw / 2, ch / 2);
    else if (style === 'halfdrop') { put(cw / 2, ch / 2); put(cw * 1.5, ch); }
    else if (style === 'brick') { put(cw / 2, ch / 2); put(cw, ch * 1.5); }
    else if (style === 'mirror') { put(cw / 2, ch / 2); put(cw * 1.5, ch / 2, true); put(cw / 2, ch * 1.5, false, true); put(cw * 1.5, ch * 1.5, true, true); }
    else if (style === 'toss') {
      const r = rng(seed), n = 5, pts = [];
      for (let k = 0, tries = 0; k < n && tries < 400; tries++) { // spread out: keep a gap between neighbours
        const p = [r() * W, r() * H];
        const far = pts.every((q) => { const dx = Math.min(Math.abs(p[0] - q[0]), W - Math.abs(p[0] - q[0])), dy = Math.min(Math.abs(p[1] - q[1]), H - Math.abs(p[1] - q[1])); return Math.hypot(dx, dy) > Math.max(mw, mh) * 0.75; });
        if (far || tries > 300) { pts.push(p); k++; }
      }
      for (const [px, py] of pts) put(px, py, r() < 0.5, false, (r() - 0.5) * 1.2, 0.55 + r() * 0.3);
    }
    return c;
  }

  // ---------- previews ----------

  // Fills a canvas with the tile at a given size in pixels.
  function fillWith(x, tile, tilePx, w, h, ox = 0, oy = 0) {
    const s = tilePx / tile.width, th = tile.height * s;
    for (let yy = oy - th; yy < h; yy += th) for (let xx = ox - tilePx; xx < w; xx += tilePx) x.drawImage(tile, xx, yy, tilePx, th);
  }

  // A simple room: 3 m of wall, a skirting board, floor, sofa and lamp, for a sense of scale.
  function drawRoom(c, tile, repeatCm) {
    const x = c.getContext('2d'), W = c.width, H = c.height, pxPerM = W / 3, wallH = H * 0.8;
    x.save(); x.beginPath(); x.rect(0, 0, W, wallH); x.clip();
    fillWith(x, tile, pxPerM * repeatCm / 100, W, wallH);
    const gr = x.createRadialGradient(W * 0.5, wallH * 0.3, W * 0.1, W * 0.5, wallH * 0.5, W * 0.75);
    gr.addColorStop(0, 'rgba(255,250,240,0.08)'); gr.addColorStop(1, 'rgba(40,30,20,0.28)');
    x.fillStyle = gr; x.fillRect(0, 0, W, wallH); x.restore();
    x.fillStyle = '#f4efe6'; x.fillRect(0, wallH - 22, W, 22);
    x.fillStyle = 'rgba(0,0,0,.12)'; x.fillRect(0, wallH - 22, W, 3);
    const fl = x.createLinearGradient(0, wallH, 0, H); fl.addColorStop(0, '#b98d63'); fl.addColorStop(1, '#8e6643');
    x.fillStyle = fl; x.fillRect(0, wallH, W, H - wallH);
    x.strokeStyle = 'rgba(60,35,15,.18)'; x.lineWidth = 2;
    for (let k = 1; k < 7; k++) { x.beginPath(); x.moveTo(W * k / 7 - 40, wallH); x.lineTo(W * k / 7 - 160, H); x.stroke(); }
    // sofa, 2.1 m wide
    const sw = pxPerM * 2.1, sx = W * 0.5 - sw / 2, base = wallH + 26, sh = pxPerM * 0.82;
    x.fillStyle = 'rgba(0,0,0,.22)'; x.beginPath(); x.ellipse(W * 0.5, base + 4, sw * 0.55, 18, 0, 0, Math.PI * 2); x.fill();
    const rr = (X, Y, w, h, rad, col) => { x.fillStyle = col; x.beginPath(); x.roundRect(X, Y, w, h, rad); x.fill(); };
    rr(sx + 10, base - sh, sw - 20, sh * 0.55, 18, '#5d6b78');
    rr(sx, base - sh * 0.5, sw, sh * 0.38, 14, '#6c7b89');
    rr(sx - 14, base - sh * 0.68, 46, sh * 0.6, 16, '#56636f');
    rr(sx + sw - 32, base - sh * 0.68, 46, sh * 0.6, 16, '#56636f');
    x.fillStyle = '#3b3027'; x.fillRect(sx + 20, base - sh * 0.12, 10, sh * 0.12); x.fillRect(sx + sw - 30, base - sh * 0.12, 10, sh * 0.12);
    rr(sx + sw * 0.16, base - sh * 0.86, sw * 0.17, sh * 0.34, 12, '#e8d9b5');
    // floor lamp
    const lx = W * 0.88;
    x.fillStyle = '#2d2a26'; x.fillRect(lx - 3, base - pxPerM * 1.45, 6, pxPerM * 1.45);
    x.beginPath(); x.ellipse(lx, base, 34, 7, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#f3e7cf'; x.beginPath(); x.moveTo(lx - 50, base - pxPerM * 1.3); x.lineTo(lx + 50, base - pxPerM * 1.3); x.lineTo(lx + 32, base - pxPerM * 1.62); x.lineTo(lx - 32, base - pxPerM * 1.62); x.closePath(); x.fill();
  }

  function download(c, name) {
    c.toBlob((b) => {
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, 'image/png');
  }

  // ---------- page ----------

  function mount(main, h, toast) {
    const st = {
      kind: 'palette', style: 'stripes', density: 0.5, seed: 11, repeatCm: 40,
      zoom: 1, cx: 50, cy: 50, lift: 30, gap: 25, ink: '', bg: '#fbf8f1', view: 'wall',
      img: null, name: '', paper: [250, 248, 244], palette: [], on: [],
    };
    let tile = null, motifKey = '', motif = null;

    const preview = h('canvas', { class: 'pv-canvas', width: 1200, height: 760, 'aria-label': 'Pattern preview' });
    const status = h('p', { class: 'muted small-text' });
    const sampleRow = h('div', { class: 'pv-samples' });
    const swatches = h('div', { class: 'pv-swatches pv-pal' });
    const bgRow = h('div', { class: 'pv-swatches' });
    const styleRow = h('div', { class: 'pv-styles' });
    const printOpts = h('div', { class: 'pv-group' });
    const paletteOpts = h('div', { class: 'pv-group' });

    const slider = (label, key, min, max, step, fmt, after) => {
      const out = h('output', null, fmt(st[key]));
      const inp = h('input', { type: 'range', min, max, step, value: st[key], 'aria-label': label });
      inp.addEventListener('input', () => { st[key] = +inp.value; out.textContent = fmt(st[key]); (after || draw)(); });
      return h('label', { class: 'pv-slider' }, h('span', null, label, ' ', out), inp);
    };

    const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      try {
        await useImage(await createImageBitmap(f), f.name.replace(/\.[^.]+$/, ''));
        sampleRow.querySelectorAll('.pv-thumb').forEach((t) => t.classList.toggle('on', !t.dataset.id));
      }
      catch { toast('That picture could not be opened.'); }
      file.value = '';
    });

    SAMPLES.forEach(([id, label]) => {
      const b = h('button', { type: 'button', class: 'pv-thumb', title: label, 'aria-label': label },
        h('img', { src: `/img/${id}.jpg`, alt: '', loading: 'lazy' }));
      b.addEventListener('click', () => loadSample(id, label));
      b.dataset.id = id;
      sampleRow.append(b);
    });
    sampleRow.append(h('button', { type: 'button', class: 'pv-thumb pv-upload', onclick: () => file.click() }, '+ From this device'));

    async function loadSample(id, label) {
      status.textContent = 'Loading…';
      const im = new Image(); im.src = `/img/${id}.jpg`;
      try { await im.decode(); } catch { status.textContent = 'That drawing could not load.'; return; }
      sampleRow.querySelectorAll('.pv-thumb').forEach((t) => t.classList.toggle('on', t.dataset.id === id));
      await useImage(im, label);
    }

    async function useImage(im, name) {
      st.img = im; st.name = name; st.zoom = 1; st.cx = 50; st.cy = 50;
      st.paper = paperColour(im);
      st.palette = extractPalette(im, st.paper);
      st.on = st.palette.map(() => true);
      motifKey = '';
      buildControls(); draw();
    }

    function colourChip(col, on, onclick, label) {
      return h('button', { type: 'button', class: `pv-chip${on ? ' on' : ''}`, title: label || col, 'aria-label': label || col, 'aria-pressed': String(!!on), style: `background:${col}`, onclick });
    }

    function buildControls() {
      swatches.replaceChildren(...st.palette.map((p, i) => colourChip(hex(p), st.on[i], () => {
        if (st.on.filter(Boolean).length === 1 && st.on[i]) return toast('Keep at least one colour.');
        st.on[i] = !st.on[i]; buildControls(); draw();
      })));
      const bgs = [['#fbf8f1', 'Cream'], ['#ffffff', 'White'], ['#2b1a3f', 'Ink'], ...st.palette.map((p) => [hex(p.map((v) => v + (255 - v) * 0.78)), 'Pale ' + hex(p)])];
      const picker = h('input', { type: 'color', value: st.bg, 'aria-label': 'Any background colour' });
      picker.addEventListener('input', () => { st.bg = picker.value; draw(); });
      bgRow.replaceChildren(...bgs.map(([c2, l]) => colourChip(c2, st.bg === c2, () => { st.bg = c2; buildControls(); draw(); }, l)), picker);
      const styles = st.kind === 'palette' ? PALETTE_STYLES : PRINT_STYLES;
      if (!styles.some(([id]) => id === st.style)) st.style = styles[0][0];
      styleRow.replaceChildren(...styles.map(([id, l]) => h('button', {
        type: 'button', class: `btn small ${st.style === id ? '' : 'ghost'}`, onclick: () => { st.style = id; buildControls(); draw(); },
      }, l)));
      const inkSel = h('select', { 'aria-label': 'Print colour' },
        h('option', { value: '', selected: !st.ink }, 'Full colour'),
        st.palette.map((p) => h('option', { value: hex(p), selected: st.ink === hex(p) }, `One colour: ${hex(p)}`)),
        h('option', { value: '#2b1a3f', selected: st.ink === '#2b1a3f' }, 'One colour: ink'));
      inkSel.addEventListener('change', () => { st.ink = inkSel.value; draw(); });
      printOpts.hidden = st.kind !== 'print'; paletteOpts.hidden = st.kind !== 'palette';
      printOpts.replaceChildren(
        slider('Lift off the paper', 'lift', 0, 90, 1, (v) => (v ? v : 'off')),
        slider('Zoom into a detail', 'zoom', 1, 5, 0.1, (v) => `${v.toFixed(1)}×`),
        slider('Detail across', 'cx', 0, 100, 1, (v) => `${v}%`),
        slider('Detail down', 'cy', 0, 100, 1, (v) => `${v}%`),
        slider('Space between', 'gap', 0, 120, 1, (v) => `${v}%`),
        h('label', { class: 'pv-slider' }, h('span', null, 'Print colour'), inkSel));
      paletteOpts.replaceChildren(slider('How busy', 'density', 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`));
    }

    function draw() {
      if (!st.img) return;
      const cols = st.palette.filter((_, i) => st.on[i]).map(hex);
      if (st.kind === 'palette') tile = paletteTile(st.style, cols, st.bg, st.seed, st.density);
      else {
        const key = [st.zoom, st.cx, st.cy, st.lift, st.ink].join('|');
        if (key !== motifKey) { motif = makeMotif(st.img, st.paper, st); motifKey = key; }
        tile = printTile(st.style, motif, st.bg, st.gap, st.seed);
      }
      const x = preview.getContext('2d');
      x.clearRect(0, 0, preview.width, preview.height);
      if (st.view === 'wall') drawRoom(preview, tile, st.repeatCm);
      else fillWith(x, tile, preview.width / 3 * st.repeatCm / 100 * 1.6, preview.width, preview.height);
      status.textContent = `${st.name} · ${(st.kind === 'palette' ? PALETTE_STYLES : PRINT_STYLES).find(([id]) => id === st.style)[1]} · pattern repeats every ${st.repeatCm} cm`;
    }

    const kindBtn = (k, label) => {
      const b = h('button', { type: 'button', role: 'tab', class: 'pv-tab' }, label);
      b.addEventListener('click', () => { st.kind = k; tabs.forEach((t) => t.setAttribute('aria-selected', String(t === b))); buildControls(); draw(); });
      b.setAttribute('aria-selected', String(st.kind === k));
      return b;
    };
    const tabs = [kindBtn('palette', 'From the colours'), kindBtn('print', 'From the drawing')];

    const viewBtn = (v, label) => h('button', {
      type: 'button', class: 'btn small ghost', onclick: () => { st.view = v; draw(); },
    }, label);

    const exportA3 = () => {
      if (!tile) return;
      const c = canvas(3508, 4961), x = c.getContext('2d'); // A3 at 300 dpi
      fillWith(x, tile, 3508 * st.repeatCm / 29.7, c.width, c.height);
      download(c, `${st.name}-${st.style}-A3.png`.toLowerCase().replace(/\s+/g, '-'));
    };

    render(main, h,
      h('div', { class: 'pv-head' },
        h('h1', null, 'Pattern studio ', h('span', { class: 'pv-badge' }, 'Premium')),
        h('p', { class: 'muted' }, 'Turn a drawing into wallpaper, wrapping paper or fabric. Admin testing only: families can’t see this yet. Everything happens in this browser; a drawing from this device is never uploaded.')),
      h('div', { class: 'pv-tabs', role: 'tablist' }, tabs),
      h('div', { class: 'pv-layout' },
        h('div', { class: 'pv-controls card' },
          h('h3', null, '1. Pick a drawing'), sampleRow, file,
          h('h3', null, '2. Pick a pattern'), styleRow,
          h('h3', null, 'Colours from the drawing'), swatches,
          h('h3', null, 'Background'), bgRow,
          paletteOpts, printOpts,
          slider('Repeat size', 'repeatCm', 8, 90, 1, (v) => `${v} cm`),
          h('div', { class: 'row', style: 'margin-top:8px' },
            h('button', { type: 'button', class: 'btn small ghost', onclick: () => { st.seed = Math.floor(Math.random() * 1e6); draw(); } }, 'Shuffle'))),
        h('div', { class: 'pv-stage' },
          h('div', { class: 'row' }, viewBtn('wall', 'On a wall'), viewBtn('swatch', 'Close-up'),
            h('span', { style: 'flex:1' }),
            h('button', { type: 'button', class: 'btn small ghost', onclick: () => tile && download(tile, `${st.name}-${st.style}-tile.png`.toLowerCase().replace(/\s+/g, '-')) }, 'Download tile'),
            h('button', { type: 'button', class: 'btn small', onclick: exportA3 }, 'Download A3 print')),
          preview, status,
          h('p', { class: 'muted small-text' }, 'The tile repeats seamlessly, so it can go straight to a wallpaper, fabric or gift-wrap printer. The wall view shows 3 m of wall with a 2.1 m sofa for scale.'))));
    buildControls();
    loadSample('rainbow', 'Rainbow');
  }

  function render(main, h, ...nodes) { main.replaceChildren(...nodes.flat(Infinity)); window.scrollTo(0, 0); }

  window.CrayonPremium = { mount, _test: { paletteTile, printTile, makeMotif, extractPalette, paperColour } };
})();
