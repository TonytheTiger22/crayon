// Minimal SMTP client over Workers TCP sockets, for sending login codes through a normal
// mailbox (Namecheap Private Email by default: mail.privateemail.com, port 465, TLS).

import { connect } from 'cloudflare:sockets';

const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (s) => {
  const bytes = enc.encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

// Encodes a header value that may hold non-ASCII text (RFC 2047).
const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

// Plain text, or plain text plus HTML (mail apps show the last part they can display).
function body(text, html) {
  const part = (type, s) => [`Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', wrap(b64(s.replace(/\r?\n/g, '\r\n')))];
  if (!html) return part('text/plain', text);
  const b = `cotw-${crypto.randomUUID()}`;
  return [`Content-Type: multipart/alternative; boundary="${b}"`, '', `--${b}`, ...part('text/plain', text), `--${b}`, ...part('text/html', html), `--${b}--`, ''];
}

// Splits base64 into 76-character lines, as mail servers expect.
const wrap = (s) => s.replace(/.{1,76}/g, '$&\r\n');

export async function sendSmtp(env, { from, to, subject, text, html }, log = null) {
  const host = env.SMTP_HOST || 'mail.privateemail.com';
  const port = Number(env.SMTP_PORT || 465);
  const user = env.SMTP_USER || /<(.+)>/.exec(from)?.[1] || from;
  // SMTP_SECURE "off" is only for local testing against a plain test server.
  const mode = env.SMTP_SECURE === 'off' ? 'off' : port === 465 ? 'on' : 'starttls';
  if (log) log.push(`connecting to ${host}:${port}`);
  const socket = connect({ hostname: host, port }, { secureTransport: mode, allowHalfOpen: false });
  let sock = socket;
  let reader = sock.readable.getReader();
  let writer = sock.writable.getWriter();
  let buf = '';

  // Reads one full reply (multi-line replies use "250-" until the last "250 ").
  const reply = async () => {
    for (;;) {
      const lines = buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) {
          const text = lines.slice(0, i + 1).join('\n');
          buf = lines.slice(i + 1).join('\r\n');
          return { code: Number(lines[i].slice(0, 3)), text };
        }
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('SMTP connection closed');
      buf += dec.decode(value, { stream: true });
    }
  };
  const cmd = async (line, ok, shown) => {
    if (line != null) await writer.write(enc.encode(line + '\r\n'));
    if (log && line != null) log.push(`> ${shown || line.split('\r\n')[0]}`);
    const r = await reply();
    if (log) log.push(`< ${r.text}`);
    if (!ok.includes(r.code)) throw new Error(`SMTP ${r.code} after ${line ? line.split(' ')[0] : 'connect'}`);
    return r;
  };

  try {
    await cmd(null, [220]);
    await cmd('EHLO crayonsonthewall.com', [250]);
    if (mode === 'starttls') {
      await cmd('STARTTLS', [220]);
      reader.releaseLock(); writer.releaseLock();
      sock = socket.startTls();
      reader = sock.readable.getReader(); writer = sock.writable.getWriter(); buf = '';
      await cmd('EHLO crayonsonthewall.com', [250]);
    }
    await cmd('AUTH LOGIN', [334]);
    await cmd(b64(user), [334], `(user ${user})`);
    await cmd(b64(env.SMTP_PASSWORD), [235], '(password)');
    const fromAddr = /<(.+)>/.exec(from)?.[1] || from;
    await cmd(`MAIL FROM:<${fromAddr}>`, [250]);
    await cmd(`RCPT TO:<${to}>`, [250, 251]);
    await cmd('DATA', [354]);
    const m = /^(.*)<(.+)>$/.exec(from);
    const fromHeader = m ? `${header(m[1].trim())} <${m[2].trim()}>` : from;
    const domain = fromAddr.split('@')[1] || 'crayonsonthewall.com';
    const message = [
      `From: ${fromHeader}`,
      `To: <${to}>`,
      `Subject: ${header(subject)}`,
      `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
      `Message-ID: <${crypto.randomUUID()}@${domain}>`,
      'MIME-Version: 1.0',
      ...body(text, html),
    ].join('\r\n');
    await cmd(`${message}\r\n.`, [250], '(message)');
    await writer.write(enc.encode('QUIT\r\n')).catch(() => {});
  } finally {
    try { await sock.close(); } catch { /* already closed */ }
  }
}
