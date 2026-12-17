<p align="center">
  <img src="public/brand/sprout-mark.svg" alt="" width="96">
</p>

<h1 align="center">Sprinkle &amp; Sprout</h1>

<p align="center">
  A private plant care diary: when each plant was last watered and fertilized, and what's due next.
  Runs on Cloudflare Workers with a D1 database (<code>garden-trax</code>).
  Sign in with a username, a password, and a code from your authenticator app.
</p>

---

## Features

- **Overview:** a spreadsheet-style grid with one row per plant and a column each for watering and fertilizing, showing what is overdue, due soon, OK, or paused, and when it was last done. Tick any number of cells, choose a date, and save to log them all at once. Filter by place or show only what needs attention.
- **Plants:** every plant as a card with its status and a one-tap "Watered" / "Fertilized". Add a plant here.
- **Plant pages:** status for each kind of care, with an optional note and date when logging one plant, care notes (light, soil, pruning, fertilizer mix), the pauses that apply, and the plant's full history. Photos for quick reference: add several at once (shrunk in your browser first), tap one to view it larger, then download or delete it.
- **History:** every watering and fertilizing, filterable by plant and type. Edit or delete any entry.
- **Pauses:** "not watering" and "not fertilizing" windows, set independently, for all plants or chosen ones, with an optional yearly repeat (for example, winter dormancy).
- **Fertilizer Batches:** plants that share a fertilizer recipe (ratio, form, strength) grouped together, with one tap to log the due ones.
- **Storage:** under More. Shows how full the database is against the free plan's 500 MB limit, what's using the space, and photos by plant.
- **Backup:** download everything as JSON and restore it later. Photos are not included (keep the originals on your phone). Restoring adds or updates items by ID. **Full reset** deletes everything not in the chosen backup file, plus the photos of any plant it removes (type RESET to confirm).

Watering and fertilizing are tracked separately: each has its own history, interval, and status.

### How due dates work

- Due date = last time it was done + the plant's interval in days. A plant that was never logged is due today.
- If a due date falls inside a pause, it moves to the day the pause ends.
- While today is inside a pause, that kind of care shows as **Paused**.
- "Due soon" means 1 day away for watering and 2 days for fertilizing.

## Setup (no terminal needed)

1. **Create the database.** In the Cloudflare dashboard, go to Storage & Databases → D1 → Create, and name it `garden-trax`. Put its ID in `database_id` in `wrangler.toml`.

2. **Create the tables.** Open the database's Console and run `migrations/0001_init.sql`, `migrations/0002_seed_plants.sql` (your starting plants), `migrations/0003_setup.sql`, and `migrations/0004_photos.sql`, in that order.

3. **Set the Worker secret.** In the Worker, go to Settings → Variables and Secrets, and add `SESSION_SECRET` as a **Secret**: a long random string used to sign cookies.

4. **Deploy.** Connect the Worker to this repository (Worker → Settings → Builds). Cloudflare builds from the `main` branch each time something is merged into it.

5. **Approve each person.** This is not an open app: only usernames you approve can create a login. In the D1 Console, run one line per person, with a one-time setup code you make up (12+ characters):

   ```sql
   INSERT INTO allowed_usernames (username, setup_code) VALUES ('cici', 'a-long-one-time-code');
   ```

   Usernames are lowercase letters and digits. An approval lasts 24 hours and works once.

6. **Set up the login.** Open your site's **/setup** page (for example `https://garden-trax.<your-account>.workers.dev/setup`). Enter the setup code, the username, and choose a password (on an iPhone, Safari can suggest and save a strong one). Then tap **Add to Passwords**, or copy the key and use Add Verification Code → Enter Setup Key in the Passwords app. Finish by entering the 6-digit code it shows. This signs you in.

7. **Sign in later** with the username, the password, and the current code.

`scripts/new-account.mjs` is an alternative for people who have Node: it makes the same login from a terminal.

## Local development

Create `.dev.vars` (gitignored) with `SESSION_SECRET`. Then run:

```sh
npm install
npm run db:migrate:local
node scripts/new-account.mjs me      # then run the printed INSERT with: npx wrangler d1 execute garden-trax --local --command "..."
npm run dev
```

Checks:

```sh
npm run typecheck
npm test        # schedule math; needs Node 22.18 or newer
```

## Project layout

| Path | What it holds |
| --- | --- |
| `src/index.ts` | Routes, sign-in, sessions, and security headers |
| `src/data.ts` | Plants, care events, pauses, and backup |
| `src/photos.ts` | Plant photos (stored in D1) and the Storage page numbers |
| `src/schedule.ts` | Due dates, pause handling, and status |
| `src/crypto.ts`, `src/totp.ts` | Password hashing and authenticator codes |
| `scripts/new-account.mjs` | Optional: makes the SQL for a login from a terminal |
| `public/` | The single-page app: HTML, CSS, and vanilla JavaScript. `setup.html` and `setup.js` are the first-time login setup, kept off the sign-in page |
| `public/brand/` | The sprout mark, favicons, and the home screen icon |
| `migrations/` | D1 schema and starting data, applied in order |
| `test/` | Unit tests for the schedule math |

## Notes and security

- Photos are stored in D1 too, as small JPEGs (about 1200px, resized in the browser, 1 MB cap each), so no payment method or R2 bucket is needed. The Storage page shows how much of the 500 MB free-plan limit is used.
- Everything is stored in D1. Anyone with D1 Console access can read it, along with the password hashes and authenticator keys, so keep your Cloudflare account protected with two-factor authentication.
- Sessions are signed cookies that expire after 36 hours of inactivity, and always after 30 days. Logout clears the cookie in this browser only.
- Only approved usernames can create a login (see step 5). Sign-in allows three wrong codes per attempt. The password step and the setup step are not rate limited yet, so use a long random setup code.
- `wrangler.toml` has an empty `[previews]` block, so branch previews use the production database. Changes made through a preview change your real data.
- The "today" used for due dates comes from the browser, so it matches your local day.
- `migrations/0002_seed_plants.sql` is your spreadsheet data as of 2026-12-14. Vinca's last watering was a `=TODAY()` formula in the spreadsheet, so it's seeded as 2026-12-14.
