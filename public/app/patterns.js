// Premium · Pattern studio: in families' collections at /app/#/patterns, and in admin under Premium.
// Turns a drawing into repeat patterns and wallpaper at any print size, all in the browser:
// - "From the colours": picks the drawing's crayon colours and makes stripes, checks, confetti, patchwork or waves.
// - "From the drawing": lifts the drawing off the paper and repeats it as a print (grid, half-drop, brick, mirror, scattered).
// Nothing is uploaded: a drawing picked from this device stays in the browser.
'use strict';

(() => {
  const SAMPLES = [
    ['heart', 'Heart'], ['scales', 'Scales'], ['squares', 'Squares'], ['gold-print', 'Gold print'],
    ['ghost', 'Ghost'], ['xmas-tree-paint', 'Painted tree'], ['xmas-colouring', 'Christmas colouring'], ['nativity-clean', 'Nativity'],
  ];

  const PALETTE_STYLES = [
    ['stripes', 'Crayon stripes'], ['check', 'Gingham check'], ['confetti', 'Confetti dabs'],
    ['patchwork', 'Patchwork'], ['waves', 'Scribble waves'], ['mosaic', 'Mosaic'], ['terrazzo', 'Terrazzo'],
  ];
  const PRINT_STYLES = [
    ['grid', 'Straight repeat'], ['halfdrop', 'Half-drop'], ['brick', 'Brick'],
    ['mirror', 'Mirror'], ['toss', 'Scattered'],
  ];

  // Patterns start minimal: few pieces and plenty of open background. "How busy" and "Space between" go up from here.
  const CALM = 0.1, CALM_GAP = 80;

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
    return merged;
  }

  // The colours a pattern starts with: the drawing's three main ones that show up on the background. The rest can be switched on.
  function startColours(palette, bg) {
    const seen = palette.map((p, i) => [dist(p, rgb(bg)), i]).filter(([d]) => d > 60).slice(0, 3).map(([, i]) => i);
    return palette.map((_, i) => (seen.length ? seen.includes(i) : true));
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
  // straight: lines run exactly along the angle with no wobble, so a band that crosses the tile edge stays seamless.
  function hatch(x, bx, by, bw, bh, col, r, angle = -0.5, gap = 7, straight = false) {
    const L = Math.hypot(bw, bh), cx = bx + bw / 2, cy = by + bh / 2, ca = Math.cos(angle), sa = Math.sin(angle);
    for (let s = -L / 2; s < L / 2; s += gap * (0.7 + r() * 0.6)) {
      const j = straight ? 0 : (r() - 0.5) * 6;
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
        if (r() < 0.6 - density * 0.8 && widths.length > 3) { px += w; continue; }
        const sw = w * Math.min(1, 0.12 + density * 1.76); // calm: a slim stripe with open space beside it
        x.save(); x.beginPath(); x.rect(px + 3, -5, Math.max(6, sw - 6), T + 10); x.clip();
        hatch(x, px, -T, sw, T * 3, col, r, Math.PI / 2, 6, true);
        x.restore(); px += w;
      }
    } else if (style === 'check') {
      const n = Math.round(4 + density * 4), band = T / n, w = band * (0.06 + density * 0.98);
      x.globalCompositeOperation = 'multiply';
      for (let k = 0; k < n; k++) {
        const col = cols[k % Math.min(cols.length, 3)];
        x.save(); x.beginPath(); x.rect(k * band, 0, w, T); x.clip(); hatch(x, k * band, -T, w, T * 3, col, r, Math.PI / 2, 6, true); x.restore();
        x.save(); x.beginPath(); x.rect(0, k * band, T, w); x.clip(); hatch(x, -T, k * band, T * 3, w, col, r, 0, 6, true); x.restore();
      }
      x.globalCompositeOperation = 'source-over';
    } else if (style === 'confetti') {
      const n = Math.round(6 + density * 208);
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
        if (r() > 0.05 + density * 1.2) continue;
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
      const rows = Math.round(4 + density * 14), per = 3, amp = Math.min(34, T / rows * 0.32);
      for (let k = 0; k < rows; k++) {
        const y0 = (k + 0.5) * T / rows, col = cols[k % cols.length], ph = r() * Math.PI * 2, pts = [];
        for (let px = -30; px <= T + 30; px += 6) pts.push([px, y0 + Math.sin(px / T * Math.PI * 2 * per + ph) * amp + (r() - 0.5) * 2]);
        crayonLine(x, pts, 16, col, r); crayonLine(x, pts, 12, col, r);
      }
    } else if (style === 'mosaic') {
      // Tiles of different sizes (a weighted Voronoi diagram) with the background showing through as grout.
      const n = Math.round(30 + density * 150), pts = [], grout = 6;
      for (let k = 0; k < n; k++) { const big = r() ** 3; pts.push({ x: r() * T, y: r() * T, w: (big * T / Math.sqrt(n) * 1.1) ** 2, col: pick(), a: r() * Math.PI }); }
      pts.forEach((p, i) => {
        let poly = [[p.x - T, p.y - T], [p.x + T, p.y - T], [p.x + T, p.y + T], [p.x - T, p.y + T]];
        pts.forEach((q, j) => wrap(T, (dx, dy) => {
          if (i === j && !dx && !dy) return;
          const qx = q.x + dx, qy = q.y + dy, d = Math.hypot(qx - p.x, qy - p.y);
          if (!poly.length || d > T * 0.7) return;
          const nx = (qx - p.x) / d, ny = (qy - p.y) / d;
          const c0 = ((qx * qx + qy * qy) - (p.x * p.x + p.y * p.y) - q.w + p.w) / (2 * d) - grout / 2;
          poly = clipHalf(poly, nx, ny, c0);
        }));
        if (poly.length < 3) return;
        // When it is calm, most tiles are only a breath of their colour, so the few full ones stand out.
        const full = r() < 0.12 + density * 1.8, tone = full ? shade(p.col, (r() - 0.5) * 0.25) : pale(p.col, bg);
        wrap(T, (dx, dy) => {
          x.save(); x.translate(dx, dy); x.beginPath(); poly.forEach(([px, py], k) => (k ? x.lineTo(px, py) : x.moveTo(px, py))); x.closePath();
          x.fillStyle = tone; x.globalAlpha = 0.55; x.fill(); x.globalAlpha = 1; x.clip();
          const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]), bx = Math.min(...xs), by = Math.min(...ys);
          hatch(x, bx, by, Math.max(...xs) - bx, Math.max(...ys) - by, tone, rng(seed + i * 17), p.a, 5);
          x.restore();
        });
      });
    } else if (style === 'terrazzo') {
      // Minimal terrazzo: a calm scatter of flat stone chips in a few colours, from a few big ones to small specks, with plenty of open background.
      const n = Math.round(22 + density * 100), placed = [], few = cols.slice(0, 3);
      const sizes = Array.from({ length: n }, () => 3 + 70 * r() ** 3.2).sort((a, b) => b - a);
      for (const rad of sizes) {
        let cx, cy, ok = false;
        for (let t = 0; t < 40 && !ok; t++) { // keep clear space around every chip
          cx = r() * T; cy = r() * T;
          ok = placed.every(([px, py, pr]) => { const dx = Math.min(Math.abs(cx - px), T - Math.abs(cx - px)), dy = Math.min(Math.abs(cy - py), T - Math.abs(cy - py)); return Math.hypot(dx, dy) > (rad + pr) * 1.6 + 14; });
        }
        if (!ok) continue;
        placed.push([cx, cy, rad]);
        const m = 5 + Math.floor(r() * 3), a0 = r() * Math.PI * 2, poly = [], col = shade(few[Math.floor(r() * few.length)], (r() - 0.5) * 0.18);
        for (let k = 0; k < m; k++) { const a = a0 + (k + (r() - 0.5) * 0.5) / m * Math.PI * 2, rr2 = rad * (0.65 + r() * 0.35); poly.push([cx + Math.cos(a) * rr2, cy + Math.sin(a) * rr2 * (0.65 + r() * 0.35)]); }
        wrap(T, (dx, dy) => {
          if (cx + dx < -100 || cx + dx > T + 100 || cy + dy < -100 || cy + dy > T + 100) return;
          // Depth: a soft shadow below, light from the top left, and a bright rim on the lit edge.
          const path = () => { x.beginPath(); poly.forEach(([px, py], k) => (k ? x.lineTo(px + dx, py + dy) : x.moveTo(px + dx, py + dy))); x.closePath(); };
          x.save(); path();
          x.shadowColor = 'rgba(40,28,20,0.28)'; x.shadowBlur = Math.max(2, rad * 0.35); x.shadowOffsetX = rad * 0.08 + 1; x.shadowOffsetY = rad * 0.14 + 1.5;
          x.fillStyle = col; x.fill(); x.restore();
          if (rad > 4) {
            const g = x.createLinearGradient(cx + dx - rad, cy + dy - rad, cx + dx + rad, cy + dy + rad);
            g.addColorStop(0, shade(col, 0.32)); g.addColorStop(0.5, col); g.addColorStop(1, shade(col, -0.28));
            x.save(); path(); x.fillStyle = g; x.fill(); x.clip();
            x.strokeStyle = 'rgba(255,255,255,0.45)'; x.lineWidth = Math.max(1, rad * 0.08);
            x.translate(rad * 0.04, rad * 0.06); path(); x.stroke(); // the lit rim shows along the top and left only
            x.restore();
          }
        });
      }
    }
    grain(x, T, bg, rng(seed + 1));
    return c;
  }

  // Keeps the part of a polygon where nx*x + ny*y <= c.
  function clipHalf(poly, nx, ny, c) {
    const out = [], f = ([px, py]) => nx * px + ny * py - c;
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length], fa = f(a), fb = f(b);
      if (fa <= 0) out.push(a);
      if ((fa < 0) !== (fb < 0) && fa !== fb) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  }

  // A colour faded almost into the background.
  const pale = (col, bg) => { const b = rgb(bg); return hex(rgb(col).map((v, i) => b[i] + (v - b[i]) * 0.14)); };

  // Lighter (amount > 0) or darker (amount < 0) version of a hex colour.
  const shade = (col, amt) => hex(rgb(col).map((v) => Math.max(0, Math.min(255, amt > 0 ? v + (255 - v) * amt : v * (1 + amt)))));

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

  function download(c, name) {
    return new Promise((resolve, reject) => c.toBlob((b) => {
      if (!b) return reject(new Error('This device ran out of memory making the file. Try a smaller size or a lower dpi.'));
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      resolve();
    }, 'image/png'));
  }

  // Phones and tablets cap a canvas at about 16 million pixels (iPhone and iPad Safari); computers allow far more.
  const MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const MAX_PIXELS = MOBILE ? 16e6 : 200e6, MAX_SIDE = MOBILE ? 4096 * 2 : 16000;

  // ---------- page ----------

  // opts.sources: [{ id, label, src }] drawings to pick from (the examples when left out);
  // opts.start: id of the drawing to open first; opts.intro: the line under the title.
  function mount(main, h, toast, opts = {}) {
    const sources = opts.sources && opts.sources.length ? opts.sources : SAMPLES.map(([id, label]) => ({ id, label, src: `/img/${id}.jpg` }));
    const st = {
      kind: 'palette', style: 'terrazzo', density: CALM, seed: 11, repeatCm: 40,
      zoom: 1, cx: 50, cy: 50, lift: 45, gap: CALM_GAP, ink: '', bg: '#fbf8f1', wCm: 60, hCm: 90, dpi: 300,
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

    sources.forEach(({ id, label, src }) => {
      const b = h('button', { type: 'button', class: 'pv-thumb', title: label, 'aria-label': label },
        h('img', { src, alt: '', loading: 'lazy' }));
      b.addEventListener('click', () => loadSample(id, label, src));
      b.dataset.id = id;
      sampleRow.append(b);
    });
    sampleRow.append(h('button', { type: 'button', class: 'pv-thumb pv-upload', onclick: () => file.click() }, '+ From this device'));

    async function loadSample(id, label, src) {
      status.textContent = 'Loading…';
      const im = new Image(); im.src = src;
      try { await im.decode(); } catch { status.textContent = 'That drawing could not load.'; return; }
      sampleRow.querySelectorAll('.pv-thumb').forEach((t) => t.classList.toggle('on', t.dataset.id === id));
      await useImage(im, label);
    }

    async function useImage(im, name) {
      st.img = im; st.name = name; st.zoom = 1; st.cx = 50; st.cy = 50;
      st.paper = paperColour(im);
      st.palette = extractPalette(im, st.paper);
      st.on = startColours(st.palette, st.bg);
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

    // Redraw at most once a frame, so dragging a slider stays smooth.
    let queued = false;
    function draw() {
      if (queued) return; queued = true;
      requestAnimationFrame(() => { queued = false; redraw(); });
    }
    function redraw() {
      if (!st.img) return;
      const cols = st.palette.filter((_, i) => st.on[i]).map(hex);
      if (st.kind === 'palette') tile = paletteTile(st.style, cols, st.bg, st.seed, st.density);
      else {
        const key = [st.zoom, st.cx, st.cy, st.lift, st.ink].join('|');
        if (key !== motifKey) { motif = makeMotif(st.img, st.paper, st); motifKey = key; }
        tile = printTile(st.style, motif, st.bg, st.gap, st.seed);
      }
      // The canvas has the print's own proportions, at a preview resolution.
      const long = 1400, f = long / Math.max(st.wCm, st.hCm);
      preview.width = Math.round(st.wCm * f); preview.height = Math.round(st.hCm * f);
      const x = preview.getContext('2d');
      fillWith(x, tile, f * st.repeatCm, preview.width, preview.height);
      status.textContent = `${st.name} · ${(st.kind === 'palette' ? PALETTE_STYLES : PRINT_STYLES).find(([id]) => id === st.style)[1]} · ${st.wCm} × ${st.hCm} cm · repeats every ${st.repeatCm} cm`;
    }

    const kindBtn = (k, label) => {
      const b = h('button', { type: 'button', role: 'tab', class: 'pv-tab' }, label);
      b.addEventListener('click', () => { st.kind = k; tabs.forEach((t) => t.setAttribute('aria-selected', String(t === b))); buildControls(); draw(); });
      b.setAttribute('aria-selected', String(st.kind === k));
      return b;
    };
    const tabs = [kindBtn('palette', 'From the colours'), kindBtn('print', 'From the drawing')];

    // Custom print size: width × height in cm. Browsers cap a canvas at about 16,000 px a side and
    // 250 million pixels, so very large prints drop to a lower dpi to fit.
    const sizeInput = (label, key) => {
      const inp = h('input', { type: 'number', min: 5, max: 1000, step: 1, value: st[key], 'aria-label': label, class: 'pv-num' });
      inp.addEventListener('change', () => { const v = Math.round(+inp.value); if (v >= 5 && v <= 1000) { st[key] = v; draw(); } else inp.value = st[key]; });
      return h('label', { class: 'pv-size' }, h('span', null, label.split(' ')[0]), inp, h('span', { class: 'muted' }, 'cm'));
    };
    const dpiSel = h('select', { 'aria-label': 'Print resolution' }, [150, 200, 300].map((d) => h('option', { value: d, selected: d === st.dpi }, `${d} dpi`)));
    dpiSel.addEventListener('change', () => { st.dpi = +dpiSel.value; });
    const fileName = (what) => `${st.name}-${st.style}-${what}.png`.toLowerCase().replace(/[^a-z0-9.-]+/g, '-');
    // Shows "Making your file…" on the button while a large PNG is built, which can take a few seconds.
    const busy = (btn, label, job) => async () => {
      if (!tile || btn.disabled) return;
      btn.disabled = true; btn.textContent = 'Making your file…';
      await new Promise((r) => setTimeout(r, 30)); // let the label paint first
      try { await job(); } catch (x) { toast(x.message || 'The file could not be made.'); }
      btn.disabled = false; btn.textContent = label;
    };
    const printBtn = h('button', { type: 'button', class: 'btn small' }, 'Download print');
    const tileBtn = h('button', { type: 'button', class: 'btn small ghost' }, 'Download tile');
    printBtn.addEventListener('click', busy(printBtn, 'Download print', async () => {
      let dpi = st.dpi;
      const px = (d) => [st.wCm / 2.54 * d, st.hCm / 2.54 * d];
      while (dpi > 30) { const [w, hh] = px(dpi); if (w <= MAX_SIDE && hh <= MAX_SIDE && w * hh <= MAX_PIXELS) break; dpi -= 10; }
      const [w, hh] = px(dpi), c = canvas(w, hh);
      fillWith(c.getContext('2d'), tile, c.width * st.repeatCm / st.wCm, c.width, c.height);
      await download(c, fileName(`${st.wCm}x${st.hCm}cm`));
      if (dpi < st.dpi) toast(`At this size, ${st.dpi} dpi is too big for ${MOBILE ? 'this device' : 'the browser'}, so it was made at ${dpi} dpi.${MOBILE ? ' A computer can make it sharper.' : ''}`, 6000);
    }));
    tileBtn.addEventListener('click', busy(tileBtn, 'Download tile', () => download(tile, fileName('tile'))));

    render(main, h,
      h('div', { class: 'pv-head' },
        h('h1', null, 'Pattern studio ', h('span', { class: 'pv-badge' }, 'Premium')),
        h('p', { class: 'muted' }, opts.intro || 'Turn a drawing into wallpaper, wrapping paper or fabric. Everything happens in this browser; a drawing from this device is never uploaded.')),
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
          h('div', { class: 'row' }, sizeInput('Width (cm)', 'wCm'), sizeInput('Height (cm)', 'hCm'), dpiSel,
            h('span', { style: 'flex:1' }),
            tileBtn, printBtn),
          preview, status,
          h('p', { class: 'muted small-text' }, 'The tile repeats seamlessly, so it can go straight to a wallpaper, fabric or gift-wrap printer. The canvas shows the print at the width and height you set, with the pattern at its real size.'))));
    buildControls();
    const first = sources.find((d) => String(d.id) === String(opts.start)) || sources[0];
    loadSample(first.id, first.label, first.src);
  }

  function render(main, h, ...nodes) { main.replaceChildren(...nodes.flat(Infinity)); window.scrollTo(0, 0); }

  // For the homepage's studio: a drawing's pattern with the studio's starting settings.
  // style is one of the patterns made from the colours, or a repeat of the drawing itself (such as 'toss').
  function sample(img, style, seed = 11) {
    const paper = paperColour(img), palette = extractPalette(img, paper), bg = '#fbf8f1';
    const on = startColours(palette, bg), colours = palette.filter((_, i) => on[i]).map(hex);
    const tile = PRINT_STYLES.some(([id]) => id === style)
      ? printTile(style, makeMotif(img, paper, { zoom: 1, cx: 50, cy: 50, lift: 45, ink: '' }), bg, CALM_GAP, seed)
      : paletteTile(style, colours, bg, seed, CALM);
    return { tile, colours };
  }

  // For the homepage's poster and cards: the drawing lifted off its paper, cropped a little so the edge of the photo is left out.
  const cutout = (img) => makeMotif(img, paperColour(img), { zoom: 1.12, cx: 50, cy: 50, lift: 45, ink: '' });

  window.CrayonPremium = { mount, sample, cutout, _test: { paletteTile, printTile, makeMotif, extractPalette, paperColour } };
})();
