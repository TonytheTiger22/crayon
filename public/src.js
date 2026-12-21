// Remembers which ad or website brought this visitor, so a new account can be credited to it
// in the admin page. Kept in sessionStorage for this tab only (no cookie) and sent only to this
// site when someone signs up. Nothing goes to Facebook, Google or anyone else.
(() => {
  try {
    const p = new URLSearchParams(location.search);
    let s = null;
    if (p.get('utm_source')) {
      s = { source: p.get('utm_source'), medium: p.get('utm_medium'), campaign: p.get('utm_campaign'), content: p.get('utm_content') };
    } else if (p.has('fbclid')) {
      s = { source: 'facebook' };
    } else if (p.has('gclid')) {
      s = { source: 'google', medium: 'cpc' };
    } else if (!sessionStorage.getItem('cotw_src') && document.referrer) {
      let host = new URL(document.referrer).hostname.replace(/^(www|m|l|lm)\./, '');
      if (host && host !== location.hostname) {
        if (/(^|\.)facebook\.com$/.test(host)) host = 'facebook';
        else if (/(^|\.)instagram\.com$/.test(host)) host = 'instagram';
        else if (/(^|\.)google\.[a-z.]+$/.test(host)) host = 'google';
        s = { source: host, medium: 'referral' };
      }
    }
    if (s) sessionStorage.setItem('cotw_src', JSON.stringify(s));
  } catch { /* storage blocked: the sign-up just shows as Direct / unknown */ }
})();
