// Contact form: posts to /api/contact, which stores the message and emails it to us.
(() => {
  const form = document.getElementById('contact');
  if (!form) return;
  const { t } = window.cotwI18n;
  const out = document.getElementById('c-msg');
  const topic = form.elements.topic;
  if (location.hash === '#bespoke') topic.value = 'bespoke';
  const say = (msg, ok) => { out.textContent = msg; out.className = 'msg ' + (ok ? 'ok' : 'bad'); };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const data = { name: f.name.value.trim(), email: f.email.value.trim(), topic: topic.value, message: f.message.value.trim(), company: f.company.value };
    if (!data.name) { say(t('Please add your name.')); f.name.focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) { say(t('Please check your email address.')); f.email.focus(); return; }
    if (data.message.length < 5) { say(t('Please write a short message.')); f.message.focus(); return; }
    let src = null;
    try { src = JSON.parse(sessionStorage.getItem('cotw_src') || 'null'); } catch { /* ignore */ }
    if (src && src.source) data.source = String(src.source).slice(0, 40);
    const btn = form.querySelector('button');
    btn.disabled = true;
    say(t('Sending…'), true);
    try {
      const r = await fetch('/api/contact', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
      if (r.status === 429) throw new Error(t('Too many messages from here. Please wait a minute and try again.'));
      if (!r.ok) throw new Error('');
      form.reset();
      say(t("Thanks, we've got your message and will reply to {email} soon.", { email: data.email }), true);
    } catch (err) {
      say((err && err.message) || t("Sorry, that didn't send. Please email hello@crayonsonthewall.com instead."));
    } finally {
      btn.disabled = false;
    }
  });
})();
