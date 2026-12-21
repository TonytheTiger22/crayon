// Contact form: posts to /api/contact, which stores the message and emails it to us.
(() => {
  const form = document.getElementById('contact');
  if (!form) return;
  const out = document.getElementById('c-msg');
  const topic = form.elements.topic;
  if (location.hash === '#bespoke') topic.value = 'bespoke';
  const say = (msg, ok) => { out.textContent = msg; out.className = 'msg ' + (ok ? 'ok' : 'bad'); };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const data = { name: f.name.value.trim(), email: f.email.value.trim(), topic: topic.value, message: f.message.value.trim(), company: f.company.value };
    if (!data.name) { say('Please add your name.'); f.name.focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) { say('Please check your email address.'); f.email.focus(); return; }
    if (data.message.length < 5) { say('Please write a short message.'); f.message.focus(); return; }
    let src = null;
    try { src = JSON.parse(sessionStorage.getItem('cotw_src') || 'null'); } catch { /* ignore */ }
    if (src && src.source) data.source = String(src.source).slice(0, 40);
    const btn = form.querySelector('button');
    btn.disabled = true;
    say('Sending…', true);
    try {
      const r = await fetch('/api/contact', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
      if (r.status === 429) throw new Error('Too many messages from here. Please wait a minute and try again.');
      if (!r.ok) throw new Error('');
      form.reset();
      say("Thanks, we've got your message and will reply to " + data.email + ' soon.', true);
    } catch (err) {
      say((err && err.message) || "Sorry, that didn't send. Please email hello@crayonsonthewall.com instead.");
    } finally {
      btn.disabled = false;
    }
  });
})();
