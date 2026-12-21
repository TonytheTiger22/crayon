// The welcome email, sent once when an account is created (see startSession in src/auth.js).
// Someone who joined through a family invite gets wording about the shared collection instead.

import { sendEmail } from './email.js';

const SITE = 'https://crayonsonthewall.com';
const APP = `${SITE}/app/`;

const OWN = {
  subject: 'Welcome to Crayons on the Wall',
  title: 'Welcome! Your collection is ready.',
  intro: "Thank you for joining us. You now have a safe place for the drawings that usually end up on the fridge, in a drawer or under the sofa.",
  steps: [
    ['Add your first drawing', 'Take a photo and it saves straight away. Your free plan keeps up to 20 drawings.'],
    ['Share it with family', 'Invite grandparents and others by email, under Settings, then Family sharing.'],
    ['Make something from it', 'Turn a drawing into a poster, or a few into a storybook, ready to print.'],
  ],
  button: 'Add your first drawing',
};

const FAMILY = {
  subject: 'Welcome to Crayons on the Wall',
  title: 'Welcome to the family collection!',
  intro: "Thank you for joining. You're now part of a shared family collection, where the drawings are kept safe and easy to find.",
  steps: [
    ['Look through the drawings', 'Everything your family has added is there for you to enjoy.'],
    ['Add your own', 'Have a drawing at your place? Take a photo and the whole family can see it.'],
    ['Make something from it', 'Turn a drawing into a poster, or a few into a storybook, ready to print.'],
  ],
  button: 'Open the collection',
};

const PRIVATE = "Only you and the family you share with can see your collection. No ads, and we never use children's drawings to train AI.";
const REPLY = 'Questions or ideas? Just reply to this email.';
const WHY = 'You got this one-time email because this address was used to sign up at crayonsonthewall.com.';

const text = (c) => `${c.title}

${c.intro}

${c.steps.map(([t, d], i) => `${i + 1}. ${t}\n   ${d}`).join('\n\n')}

${c.button}: ${APP}

${PRIVATE}

${REPLY}

Crayons on the Wall
${SITE}

${WHY}`;

const DOTS = ['#c94f6d', '#2f8a5a', '#5a3dc8'];

const step = ([title, detail], i) => `<tr>
<td width="32" valign="top" style="padding:0 14px 20px 0"><div style="width:32px;height:32px;line-height:32px;border-radius:16px;background:${DOTS[i]};color:#ffffff;font-size:16px;font-weight:bold;text-align:center">${i + 1}</div></td>
<td valign="top" style="padding:0 0 20px;font-size:16px;line-height:1.5;color:#45355a"><strong style="color:#2b1a3f">${title}</strong><br>${detail}</td>
</tr>`;

const html = (c) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${c.subject}</title></head>
<body style="margin:0;background:#fbf8ff;font-family:Helvetica,Arial,sans-serif;color:#2b1a3f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf8ff"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e8e0f2;border-radius:18px">
<tr><td align="center" style="padding:32px 32px 0"><a href="${SITE}" style="text-decoration:none;color:#2b1a3f"><img src="${SITE}/apple-touch-icon.png" width="72" height="72" alt="" style="display:block;margin:0 auto 10px;border:0;border-radius:16px"><span style="font-size:17px;font-weight:bold">Crayons on the Wall</span></a></td></tr>
<tr><td style="padding:28px 32px 0;font-size:26px;line-height:1.2;font-weight:bold;text-align:center">${c.title}</td></tr>
<tr><td style="padding:14px 32px 28px;font-size:16px;line-height:1.6;color:#45355a;text-align:center">${c.intro}</td></tr>
<tr><td style="padding:0 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${c.steps.map(step).join('\n')}
</table></td></tr>
<tr><td align="center" style="padding:8px 32px 28px"><a href="${APP}" style="display:inline-block;background:#2b1a3f;color:#ffffff;text-decoration:none;font-size:17px;font-weight:bold;padding:15px 30px;border-radius:12px">${c.button}</a></td></tr>
<tr><td style="padding:0 32px 24px"><div style="background:#e3f5ec;border-radius:12px;padding:14px 18px;font-size:15px;line-height:1.5;color:#23573b">${PRIVATE}</div></td></tr>
<tr><td style="padding:0 32px 32px;font-size:15px;line-height:1.5;color:#45355a;text-align:center">${REPLY}</td></tr>
</table>
<p style="max-width:520px;margin:18px auto 0;font-size:13px;line-height:1.5;color:#6b5a80;text-align:center">Crayons on the Wall · <a href="${SITE}" style="color:#6b5a80">crayonsonthewall.com</a><br>${WHY}</p>
</td></tr></table></body></html>`;

// Never throws: a welcome email that fails must not get in the way of signing in.
export async function sendWelcome(env, email) {
  try {
    const member = await env.DB.prepare('SELECT 1 FROM family_members WHERE email = ?1').bind(email).first();
    const c = member ? FAMILY : OWN;
    await sendEmail(env, { to: email, subject: c.subject, text: text(c), html: html(c) });
  } catch (e) {
    console.error('welcome email failed', e && e.message);
  }
}
