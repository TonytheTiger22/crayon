# crayonsonthewall.com

Static landing page for Crayons on the Wall, hosted on Cloudflare Pages, with a waitlist saved to a Cloudflare D1 database.

- `index.html` – the landing page
- `privacy.html` – privacy notice (served at /privacy)
- `functions/api/join.js` – POST /api/join, saves a sign-up to D1 (binding name `WAITLIST`)
- `schema.sql` – creates the `signups` table
- `fonts/` – self-hosted Fraunces and DM Sans (no calls to Google)

No build step: Cloudflare Pages build command is empty, output directory is `/`.

## Export sign-ups
Cloudflare dashboard → Storage & databases → D1 → crayons-waitlist → Console:
`SELECT * FROM signups ORDER BY created_at;`
