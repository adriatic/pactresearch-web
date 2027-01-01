# Installing pact-web

This guide is for running your own copy of pact-web: on your computer first, then, if you want, on the web. Every fact here comes from this repository (`package.json`, `.github/workflows/ci.yml`, `supabase/`, `lib/requiredEnv.ts`, `.env.local.example`). Where a step could not be checked without a hosted account, it says so.

## 1. What you need

| What                           | Version or note                                                                                                                                                   | Where the repository says so                     |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Node.js                        | **22**: CI runs `22.x`, and `.nvmrc` says `22` (`nvm use` picks it).                                                                                              | `.github/workflows/ci.yml`, `.nvmrc`             |
| npm                            | The one that comes with your Node. The lockfile is `package-lock.json`, format version 3; install with `npm ci`. There is no `packageManager` or `engines` field. | `package-lock.json`, `package.json`              |
| Docker                         | For the local Supabase (`npx supabase start`). With colima, give its VM at least 4 CPUs and 6 GiB of memory (`colima start --cpu 6 --memory 8`, once).            | `README.md`, `supabase/config.toml`              |
| git and OpenSSL                | To clone, and to make the encryption secret (`openssl rand -base64 32`).                                                                                          | `.env.local.example`                             |
| A Supabase project             | Only to put pact-web on the web. Locally, Docker runs Supabase for you.                                                                                           | `supabase/config.toml`                           |
| A Vercel account               | Optional, to deploy. Any host that runs `next build` and `next start` should work; only Vercel has been used.                                                     | `package.json`                                   |
| An Anthropic or OpenAI API key | Each user enters their own, in the app, under Account, Keys. The server needs none.                                                                               | `app/api/execute/route.ts`, `.env.local.example` |

npm 11 may warn that it did not run the install scripts of a few packages (`core-js`, `fsevents`, `msw`, `unrs-resolver`). Without them, lint, typecheck, the unit tests, `npm run build` and `npm run dev` all worked (checked with npm 11.17 on Node 22.24). The database and end-to-end tests were not checked that way.

The Supabase CLI and Playwright are development dependencies, so `npm ci` installs them; use them through `npx`. Nothing needs to be installed globally.

## 2. Environment variables

Names only; never commit a value. Copy [`.env.local.example`](.env.local.example) to `.env.local` (git ignores every `.env*` file except the example).

### Required

`next build` and `next dev` stop and name the variable when one of these is missing or malformed (`next.config.ts`, `lib/requiredEnv.ts`).

| Name                                   | What it is                                                                                                                    | Where to find it                                                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | The address of your Supabase project's API.                                                                                   | Locally: `http://127.0.0.1:54321`, already in `.env.local.example`. Hosted: your project's API settings in the Supabase dashboard (the Project URL).                        |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The public (anon or publishable) key the browser and server use with that project. Public by design.                          | Locally: already in `.env.local.example` (Supabase's fixed local demo key; also shown by `npx supabase status`). Hosted: your project's API keys in the Supabase dashboard. |
| `API_KEY_ENCRYPTION_SECRET`            | The AES-256-GCM key that encrypts each user's stored Anthropic or OpenAI key. Must be base64 of exactly 32 bytes. **Secret.** | Make your own: `openssl rand -base64 32`. Use a different value in each environment; changing it makes every stored key unreadable, and users must enter theirs again.      |

### Optional

| Name                                                                                   | What it is                                                                                                                                                                       | Where to find it                    |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`                                                    | Analytics. When it is unset, PostHog does not start at all.                                                                                                                      | Your PostHog project's settings.    |
| `NEXT_PUBLIC_POSTHOG_HOST`                                                             | The PostHog host; PostHog's default is used when unset.                                                                                                                          | Your PostHog project's settings.    |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`                                                       | Cloudflare Turnstile on the sign-in page. When it is unset, there is no widget and no Turnstile script. Set it before switching CAPTCHA on in Supabase (SECURITY.md, checklist). | Cloudflare, Turnstile, your widget. |
| `VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA`, `VERCEL_GIT_REPO_OWNER`, `VERCEL_GIT_REPO_SLUG` | Set by Vercel itself, never by you. The build label in the corner and the database check in section 6 read them.                                                                 | Vercel's system variables.          |

### Only for tests or for the author's own checks

You do not set these to run pact-web.

| Name                                                                                                                     | Used by                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PACT_E2E_ANTHROPIC_URL`, `PACT_E2E_OPENAI_URL`                                                                          | The end-to-end and integration tests set these themselves, to send model calls to a local stand-in (`playwright.config.ts`). Never set them in a deployment. |
| `PACT_E2E_FIRST_KEY`, `U42_CYCLES`, `U42_OUT`, `U20A_SHOTS`, `MODAL_SHOTS_DIR`, `THEME_SWEEP_DIR`, `ROLLUP_SHOTS_DIR`    | Opt-in extras of single end-to-end specs (an extra spec, or a folder for screenshots).                                                                       |
| `PACT_E2E_BASE_URL`, `VERCEL_AUTOMATION_BYPASS_SECRET`, `PROD_SUPABASE_URL`, `PROD_SUPABASE_ANON_KEY`, `TEST_USER_EMAIL` | Only `e2e-prod/`: the author's checks of their own deployment. The app never reads them.                                                                     |
| `PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY`, `PROD_SUPABASE_SECRET_KEY`, `TEST_USER_EMAIL` in `.env.mint.local` | Only `scripts/mint-test-session.mjs`, which reads that one file and nothing else (never `.env.local`). New keys only; it refuses legacy keys.                |

`supabase/config.toml` also names `OPENAI_API_KEY` (for Supabase Studio's own assistant) and a few `SUPABASE_AUTH_*` secrets for sign-in methods that are switched off. pact-web does not need any of them.

## 3. Run it on your computer

```sh
git clone <this repository's address>
cd pactresearch-web
npm ci
npx supabase start                    # the local Supabase, in Docker; applies every migration
cp .env.local.example .env.local      # the two Supabase values in it are already the local ones
openssl rand -base64 32               # put the result after API_KEY_ENCRYPTION_SECRET= in .env.local
npm run dev                           # http://localhost:3000
```

- **Sign in** with any email address. Locally no email leaves the computer: Mailpit catches it at http://127.0.0.1:54324 (`[local_smtp]` in `supabase/config.toml`). Open the message and click "Sign in".
- **Run a prompt:** open Account, Keys and add your own Anthropic or OpenAI key.
- **Stop** with `npx supabase stop`.

Open the app at `http://localhost:3000`: `http://localhost:3000/auth/callback` is the address the local settings (`additional_redirect_urls` in `supabase/config.toml`) allow for the sign-in link.

## 4. The database

Everything the app needs (tables, row-level security, the `prompt-images` storage bucket, the Realtime publication for `responses`) is created by the migrations in [`supabase/migrations/`](supabase/migrations), in file-name order. There is no seed data.

**Locally**, `npx supabase start` applies them. To start again from an empty database: `npx supabase db reset`.

**On a hosted Supabase project** (not checked for this guide; it needs a hosted account):

```sh
npx supabase login
npx supabase link --project-ref <your project ref>
npx supabase db push
```

`db push` applies every migration the project does not have yet. Check that `link` named **your** project before you push.

**An admin** sees the admin page (app-wide settings). No one is an admin by default, and the app cannot make one: it takes one SQL statement, run in the Supabase SQL editor after that person has signed in once:

```sql
insert into public.user_roles (user_id, is_admin)
select id, true from auth.users where email = '<their email address>';
```

## 5. Settings in the Supabase dashboard

These live only in the dashboard, not in the repository. The menu names below are those in `docs/dashboard-settings.md`; Supabase may rename them. Locally, `supabase/config.toml` already holds the matching values. The author's own values are recorded, as an example, in [docs/dashboard-settings.md](docs/dashboard-settings.md).

- **Authentication, URL Configuration:**
  - Site URL: your site's address, for example `https://pact.example.org`.
  - Redirect URLs: `https://pact.example.org/auth/callback`. If you deploy Previews to their own Supabase project, add their pattern there. The sign-in link goes to `<the page's own address>/auth/callback` (`app/login/LoginForm.tsx`); if that is not allowed, Supabase quietly sends the user to the Site URL instead.
- **Authentication, Emails, Magic Link template:** Supabase's default template works, and `/auth/callback` accepts it. The recommended link is the one in [`supabase/templates/magic_link.html`](supabase/templates/magic_link.html) with `id="confirm"`, because a mail scanner that opens it does not use the link up:
  `<a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email">Sign in</a>`
- **Security settings:** row-level security and the Security Advisor, new API keys, rate limits, sign-up and password settings, CAPTCHA, security notification emails, MFA and backups are listed, with the dashboard labels and links, in the [checklist for a deployment owner](SECURITY.md#checklist-for-a-deployment-owner). Redirect URLs: exact addresses, **never a wildcard on `vercel.app`** (the checklist says why).
- **Authentication, Emails, SMTP Settings:** Supabase's built-in mail is for trying things out and has low sending limits. For real use, set up your own SMTP provider there; the author uses Resend. pact-web's code never talks to the mail provider.

## 6. Deploy to Vercel

Not checked for this guide (it needs a Vercel account and a hosted Supabase project).

1. Create the hosted Supabase project, push the migrations (section 4) and make the dashboard settings (section 5).
2. Put the repository on GitHub under your own account, and in Vercel import it from there. Keep the framework Next.js. The build is `npm run build` (`next build`).
3. In Vercel, under Settings, Environment Variables, add the three required variables (section 2) for Production, and the PostHog pair if you use it.
4. Deploy. The build log says the environment check passed, or names the variable that is wrong.
5. Make the Vercel and GitHub settings in the [checklist](SECURITY.md#checklist-for-a-deployment-owner): Secret type for `API_KEY_ENCRYPTION_SECRET`, Deployment Protection, two-factor authentication.

**Security headers.** `next.config.ts` sends `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, no `X-Powered-By`, and a Content-Security-Policy in **report-only** mode (`lib/securityHeaders.ts`). The policy is built at build time from your Supabase URL and, if set, your PostHog host. Browsers send what it would block to `/api/csp-report`, which writes one short line per blocked source to the server log (Vercel, Logs: search for `[csp-report]`).

**The database check.** `lib/requiredEnv.ts` keeps Preview and Production on separate databases for the author's own deployments. It knows the author's Production project (`PRODUCTION_SUPABASE_REF`), and on Vercel it refuses to build when:

- a **Production** deployment of the author's repository points at any other Supabase project;
- a **Preview** deployment points at the author's Production project, or uses its publishable key.

Your copy is not held to the first rule. The check reads `VERCEL_GIT_REPO_OWNER` and `VERCEL_GIT_REPO_SLUG`, which Vercel sets for a deployment from a Git repository, and skips the Production rule when they name another repository. If Vercel does not set them (for example, a deployment made without a connected Git repository), the check still applies, and a Production build of your copy stops with "points this Production deployment at a Supabase project other than Production's"; deploy from your Git repository instead. Local runs and CI do not set `VERCEL_ENV`, so they are not checked.

For Previews, use a second Supabase project with its own variables (Vercel's Preview environment), so nothing done while testing touches real data.

`next.config.ts` turns off Turbopack's build cache on purpose (stale CSS on Vercel); leave it off.

## 7. Run the tests

```sh
npm run lint
npm run typecheck           # needs the three required variables, like the build
npm test                    # unit tests; no database
npm run test:integration    # needs the local Supabase running (npx supabase start)
npx playwright install --with-deps chromium webkit    # once, for the end-to-end tests
npm run test:e2e            # builds and starts the app itself; needs the local Supabase
```

- The end-to-end tests use port 3000 and run `npm run build && npm run start` themselves, so stop `npm run dev` first. Model calls go to a local stand-in; no API key is used.
- CI runs the same groups as the checks `ci`, `integration` and `e2e` (`.github/workflows/ci.yml`), with throwaway values for the three required variables. No secret is used.
- `npm run test:e2e:prod` and `scripts/mint-test-session.mjs` are the author's checks of their own deployment and need its accounts. Skip them.
