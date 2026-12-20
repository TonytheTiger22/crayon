# crayonsonthewall.com

Landing page and waitlist for Crayons on the Wall, deployed as a Cloudflare Worker with static assets.

- `public/` – the site: `index.html`, `privacy.html` (served at /privacy), favicon, self-hosted fonts
- `src/worker.js` – serves `public/` and handles `POST /api/join`, saving sign-ups to D1
- `wrangler.jsonc` – Worker config; the D1 database `crayons-waitlist` (binding `WAITLIST`) is created on first deploy
- `schema.sql` – the `signups` table (the worker also creates it on first sign-up)

Cloudflare build settings: build command empty, deploy command `npx wrangler deploy`.

## See sign-ups
Cloudflare dashboard → Storage & databases → D1 → crayons-waitlist → Console:
`SELECT * FROM signups ORDER BY created_at;`
