// Visitor globe: a slowly turning globe where each country glows brighter the more
// visitors it sent. Self-contained so it can go on any page:
//   <div id="globe"></div>
//   <script src="/globe/d3.min.js"></script>
//   <script src="/globe/topojson-client.min.js"></script>
//   <script src="/globe/globe.js"></script>
//   CrayonGlobe.mount(document.getElementById('globe'), { GB: 40, US: 12 });
// Counts are keyed by two-letter country code (Cloudflare's CF-IPCountry).
(function () {
  let worldPromise = null;
  const loadWorld = () => (worldPromise ||= fetch('/globe/world.json').then((r) => r.json()));

  async function mount(container, counts, opts = {}) {
    const world = await loadWorld();
    const countries = topojson.feature(world, world.objects.countries).features;
    const max = Math.max(1, ...Object.values(counts || {}));
    const level = (f) => {
      const n = (counts || {})[f.properties.iso2] || 0;
      return n ? 0.25 + 0.75 * Math.sqrt(n / max) : 0;
    };

    const canvas = document.createElement('canvas');
    canvas.className = 'globe-canvas';
    canvas.setAttribute('role', 'img');
    const top = Object.entries(counts || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
    canvas.setAttribute('aria-label', opts.label || (top.length
      ? 'Globe of visitors. Most visitors from ' + top.map(([c, n]) => `${c} (${n})`).join(', ')
      : 'Globe of visitors. No visitors yet.'));
    const tip = document.createElement('div');
    tip.className = 'globe-tip';
    tip.hidden = true;
    container.replaceChildren(canvas, tip);
    container.style.position = 'relative';

    const ctx = canvas.getContext('2d');
    const projection = d3.geoOrthographic().clipAngle(90);
    const path = d3.geoPath(projection, ctx);
    const sphere = { type: 'Sphere' };
    const graticule = d3.geoGraticule10();
    let rotate = opts.start || [-10, -25];
    let size = 0, dragging = false, last = null, hover = null;

    function resize() {
      const w = container.clientWidth || 360;
      size = Math.min(w, opts.maxSize || 420);
      const dpr = window.devicePixelRatio || 1;
      canvas.width = size * dpr; canvas.height = size * dpr;
      canvas.style.width = canvas.style.height = size + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      projection.translate([size / 2, size / 2]).scale(size / 2 - 6);
      draw();
    }

    function draw() {
      projection.rotate(rotate);
      ctx.clearRect(0, 0, size, size);
      // Ocean
      ctx.beginPath(); path(sphere);
      const g = ctx.createRadialGradient(size * 0.38, size * 0.35, size * 0.05, size / 2, size / 2, size / 2);
      g.addColorStop(0, '#eef5fd'); g.addColorStop(1, '#cfe2f7');
      ctx.fillStyle = g; ctx.fill();
      ctx.beginPath(); path(graticule); ctx.strokeStyle = 'rgba(90,111,192,.12)'; ctx.lineWidth = 0.6; ctx.stroke();
      // Land
      ctx.beginPath(); countries.forEach((f) => path(f));
      ctx.fillStyle = '#f4eee9'; ctx.fill();
      ctx.strokeStyle = '#d9cfd8'; ctx.lineWidth = 0.5; ctx.stroke();
      // Countries with visitors glow (kept inside the globe's edge)
      ctx.save();
      ctx.beginPath(); path(sphere); ctx.clip();
      for (const f of countries) {
        const l = level(f);
        if (!l) continue;
        ctx.save();
        ctx.beginPath(); path(f);
        ctx.shadowColor = `rgba(242,154,168,${l})`;
        ctx.shadowBlur = 6 + 18 * l;
        ctx.fillStyle = `rgba(201,79,109,${0.25 + 0.7 * l})`;
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      if (hover) {
        ctx.beginPath(); path(hover); ctx.strokeStyle = '#2e2a3d'; ctx.lineWidth = 1.2; ctx.stroke();
      }
      ctx.beginPath(); path(sphere); ctx.strokeStyle = '#b9c9e6'; ctx.lineWidth = 1; ctx.stroke();
    }

    function find(x, y) {
      const p = projection.invert([x, y]);
      if (!p || d3.geoDistance(p, [-rotate[0], -rotate[1]]) > Math.PI / 2) return null;
      return countries.find((f) => d3.geoContains(f, p)) || null;
    }

    canvas.addEventListener('pointerdown', (e) => { dragging = true; last = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointerup', () => { dragging = false; });
    canvas.addEventListener('pointerleave', () => { hover = null; tip.hidden = true; draw(); });
    canvas.addEventListener('pointermove', (e) => {
      if (dragging) {
        const k = 90 / (size / 2);
        rotate = [rotate[0] + (e.clientX - last[0]) * k, Math.max(-80, Math.min(80, rotate[1] - (e.clientY - last[1]) * k))];
        last = [e.clientX, e.clientY];
        draw();
        return;
      }
      const r = canvas.getBoundingClientRect();
      const f = find(e.clientX - r.left, e.clientY - r.top);
      if (f !== hover) {
        hover = f;
        if (f) {
          const n = (counts || {})[f.properties.iso2] || 0;
          tip.textContent = opts.tip ? opts.tip(f.properties.name, n) : `${f.properties.name}: ${n} visitor${n === 1 ? '' : 's'}`;
          tip.hidden = !tip.textContent;
        } else tip.hidden = true;
        draw();
      }
      if (hover) { tip.style.left = (e.clientX - r.left + 12) + 'px'; tip.style.top = (e.clientY - r.top + 12) + 'px'; }
    });

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let prev = performance.now();
    function tick(t) {
      if (!canvas.isConnected) return; // stop once the page is replaced
      if (!dragging && !hover && !still) { rotate = [rotate[0] + (t - prev) * 0.006, rotate[1]]; draw(); }
      prev = t;
      requestAnimationFrame(tick);
    }
    window.addEventListener('resize', resize);
    resize();
    requestAnimationFrame(tick);
  }

  window.CrayonGlobe = { mount };
})();
