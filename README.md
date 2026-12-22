# crayonsonthewall.com

Landing page and waitlist for Crayons on the Wall, deployed as a Cloudflare Worker with static assets.

- `public/` – the site: `index.html`, `about.html`, `faq.html`, `contact.html` (form posts to `/api/contact`, see `src/contact.js`), `privacy.html` (served at /privacy), `terms.html`, `404.html`, `footer.css` (the shared footer, header social icons and cookie notice), `notice.js` (the cookie notice), favicon, self-hosted fonts
- The homepage opens on a working Pattern studio (`#studio` in `index.html`). It runs `app/patterns.js` in the browser and shows the chosen pattern on every element with class `pat`, and the drawing on the posters and cards; a visitor's own picture is never uploaded
- `public/i18n.js` and `public/i18n/*.json` – the language button in the header and the translations (Spanish, French, German, Dutch, Polish, isiXhosa), keyed by the English text; when an English text on a public page changes, update its key in each file. The legal pages' main text, `/app/` and the emails are English only
- `public/llms.txt` – a plain-text guide to the main pages for AI tools; update it when pages, plans or prices change
- `public/app/` – the archive dashboard at /app/ (plain JavaScript, no third-party code); `print.js` makes print-ready PDFs in the browser: posters (A4–A2, US Letter–18×24 in, or split across home-printer sheets) and storybooks (fold-and-staple booklet or one drawing per page)
- `public/app/keepsakes.js` – the Make page (`/app/#/make/poster`, `/card`, `/tags`, `/notebook`, `/scarf`): turns a drawing into a clean flat shape (`cleanShape`), or takes the paper away from fine line drawings (`liftPaper`), and lays it out as a poster, folded card, gift tags, notebook cover (PDF) or scarf design (PNG). `CrayonKeepsakes.art(img, px)` gives other pages the best version on a see-through canvas. Runs in the browser; uses `print.js` and `patterns.js`
- `src/worker.js` – serves `public/`, handles `POST /api/join` (waitlist) and routes `/api/*` to the archive API
- `src/api.js`, `src/auth.js`, `src/catalogue.js` – archive API: email-code sign-in, sessions, folders, events, drawings, export, account deletion
- `src/family.js` – family sharing: the owner invites people by email (Settings → Family sharing); they sign in with their own email and see and add to the owner's collection
- `src/welcome.js` – the welcome email, sent once when someone signs in for the first time
- `src/jpeg.js` – strips EXIF/GPS and other metadata from uploaded JPEGs; `src/zip.js` – streaming ZIP for exports
- `wrangler.jsonc` – Worker config. D1 `crayons-waitlist` (binding `WAITLIST`), D1 `crayons-archive` (binding `DB`, EU jurisdiction) and R2 `crayons-drawings` (binding `DRAWINGS`, EU jurisdiction) are created on first deploy
- `schema.sql` – the `signups` table; `schema-app.sql` – the archive tables (the worker creates all tables on first use)

## Archive: one-time setup before the first deploy

1. **Secret:** `npx wrangler secret put AUTH_SECRET` with a random string of 32+ characters (e.g. `openssl rand -hex 32`). Sign-in fails without it.
2. **Email:** in the Cloudflare dashboard, onboard crayonsonthewall.com under Email Service → Email Sending, so `hello@crayonsonthewall.com` can send. Alternatively set a `POSTMARK_TOKEN` secret to send through Postmark instead.
3. **Who can sign up:** anyone with an email address, at `/app/`.

## Admin

The admin page is at /admin/. It is off until at least one of these secrets is set (Worker → Settings → Variables and Secrets → Add → Secret):

- `ADMIN_EMAIL` – your own email address. Admin sign-in emails a one-time code to it. This address can also always sign in to the archive (it skips the waitlist), and Admin → Settings → "Open my archive" opens that account without an emailed code.
- `ADMIN_PASSWORD` – optional backup: an admin password.

Admin shows accounts, counts, daily visitors by country and coupons. The Pattern studio (`public/app/patterns.js`) is a premium feature, open to every plan for now: families find it under Patterns in their collection (and "Make a pattern" on a drawing) with their own drawings, and admin has it under Premium with the example drawings. It turns a drawing’s colours into crayon patterns (stripes, gingham, confetti, patchwork, waves, mosaic, terrazzo) or repeats the drawing itself as wallpaper (straight, half-drop, brick, mirror, scattered), previews it on a blank canvas at a custom width × height in cm, and downloads a seamless tile or a print at that size (150–300 dpi). It runs in the browser; a picture picked from the device is never uploaded. Admin never shows families' drawings, drawing names, folders or events. Every admin change is logged under Settings → Admin activity.

## Run locally

```
npm i -D wrangler
cp .dev.vars.example .dev.vars   # dev secret, prints emails to the console, open sign-up
npx wrangler dev
```
Open http://localhost:8787/app/ and copy the sign-in code from the terminal.

Cloudflare build settings: build command empty, deploy command `npx wrangler deploy`.

## See sign-ups
Cloudflare dashboard → Storage & databases → D1 → crayons-waitlist → Console:
`SELECT * FROM signups ORDER BY created_at;`
