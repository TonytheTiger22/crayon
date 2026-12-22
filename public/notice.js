// Cookie notice. The site only sets sign-in cookies, so this informs and asks nothing.
// Closing it is remembered in localStorage on this device only.
(function () {
  const KEY = 'cotw-cookie-notice';
  try { if (localStorage.getItem(KEY)) return; } catch { /* storage blocked: show it */ }
  const box = document.createElement('section');
  box.className = 'cookie';
  box.setAttribute('aria-label', 'Cookie notice');
  box.innerHTML = '<p>No tracking cookies here. <a href="/privacy#cookies">Details</a></p><button type="button">Got it</button>';
  box.querySelector('button').addEventListener('click', () => {
    try { localStorage.setItem(KEY, '1'); } catch { /* fine, it shows again next time */ }
    box.remove();
  });
  document.body.appendChild(box);
  if (window.cotwI18n) window.cotwI18n.apply(box);
})();
