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

- **Overview:** every plant with its watering and fertilizing status (overdue, due soon, OK, or paused) and a one-tap "Watered today" / "Fertilized today". Filter by place or show only what needs attention. Plants that share a fertilizer mix are grouped into batches.
- **Log care:** water or fertilize several plants at once, on any date.
- **Plant pages:** status for each kind of care, care notes (light, soil, pruning, fertilizer mix), the pauses that apply, and the plant's full history. There's a spot reserved for photos.
- **History:** every watering and fertilizing, filterable by plant and type. Edit or delete any entry.
- **Pauses:** "not watering" and "not fertilizing" windows, set independently, for all plants or chosen ones, with an optional yearly repeat (for example, winter dormancy).
- **Backup:** download everything as JSON and restore it later. Restoring adds or updates items by ID.

Watering and fertilizing are tracked separately: each has its own history, interval, and status.

### How due dates work

- Due date = last time it was done + the plant's interval in days. A plant that was never logged is due today.
- If a due date falls inside a pause, it moves to the day the pause ends.
- While today is inside a pause, that kind of care shows as **Paused**.
- "Due soon" means 1 day away for watering and 2 days for fertilizing.

## Setup (no terminal needed, except to make logins)

1. **Create the database.** In the Cloudflare dashboard, go to Storage & Databases → D1 → Create, and name it `garden-trax`. Put its ID in `database_id` in `wrangler.toml`.

2. **Create the tables.** Open the database's Console and run `migrations/0001_init.sql`, then `migrations/0002_seed_plants.sql` (your starting plants from the spreadsheet), in that order.

3. **Set the Worker secret.** In the Worker, go to Settings → Variables and Secrets, and add `SESSION_SECRET` as a **Secret**: a long random string used to sign cookies.

4. **Deploy.** Connect the Worker to this repository. Cloudflare builds from the `main` branch.

5. **Make a login for each person.** There is no sign-up page. On any computer with Node:

   ```sh
   node scripts/new-account.mjs <username>
   ```

   Type a password (12+ characters) at the hidden prompt. The script prints an authenticator key to add to your app, and one `INSERT` statement to run in the D1 Console.

6. **Sign in.** Enter the username and password, then the current code from your authenticator app.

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
| `src/schedule.ts` | Due dates, pause handling, and status |
| `src/crypto.ts`, `src/totp.ts` | Password hashing and authenticator codes |
| `scripts/new-account.mjs` | Makes the SQL for a new login |
| `public/` | The single-page app: HTML, CSS, and vanilla JavaScript |
| `public/brand/` | The sprout mark, favicons, and the home screen icon |
| `migrations/` | D1 schema and starting data, applied in order |
| `test/` | Unit tests for the schedule math |

## Notes and security

- Everything is stored in D1. Anyone with D1 Console access can read it, along with the password hashes and authenticator keys, so keep your Cloudflare account protected with two-factor authentication.
- Sessions are signed cookies that expire after 36 hours of inactivity, and always after 30 days. Logout clears the cookie in this browser only.
- Sign-in allows three wrong codes per attempt. The password step is not rate limited yet.
- `wrangler.toml` has an empty `[previews]` block, so branch previews use the production database. Changes made through a preview change your real data.
- The "today" used for due dates comes from the browser, so it matches your local day.
- `migrations/0002_seed_plants.sql` is your spreadsheet data as of 2026-12-14. Vinca's last watering was a `=TODAY()` formula in the spreadsheet, so it's seeded as 2026-12-14.
