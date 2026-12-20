// Sends transactional email (login codes and account notices).
// Default: Cloudflare Email Service through the EMAIL binding.
// If a POSTMARK_TOKEN secret is set, Postmark is used instead.
// In local development (DEV_LOG_EMAIL = "1") messages are printed to the console.

export class EmailUnavailable extends Error {}

export async function sendEmail(env, opts) {
  try {
    await send(env, opts);
  } catch (e) {
    console.error('email send failed', e && e.code);
    throw new EmailUnavailable('email not sent');
  }
}

async function send(env, { to, subject, text }) {
  const from = env.MAIL_FROM || 'Crayons on the Wall <hello@crayonsonthewall.com>';

  if (env.DEV_LOG_EMAIL === '1') {
    console.log(`[dev email] to=${to} subject=${subject}\n${text}`);
    return;
  }

  if (env.POSTMARK_TOKEN) {
    const res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'X-Postmark-Server-Token': env.POSTMARK_TOKEN,
      },
      body: JSON.stringify({ From: from, To: to, Subject: subject, TextBody: text, MessageStream: 'outbound' }),
    });
    if (!res.ok) throw new Error(`email provider returned ${res.status}`);
    return;
  }

  if (!env.EMAIL) throw new Error('no email sender configured');
  const m = /^(.*)<(.+)>$/.exec(from);
  await env.EMAIL.send({
    from: m ? { name: m[1].trim(), email: m[2].trim() } : from,
    to,
    subject,
    text,
  });
}
