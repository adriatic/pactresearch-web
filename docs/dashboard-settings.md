# Dashboard settings (the record)

Every setting that pact-web depends on and that lives only in a dashboard (Supabase, Resend) is written here, as the source of truth, with who checked it and when. A task that needs a dashboard change changes this file in the same pull request and gives Nik the step; after Nik's check, the "Checked" column is updated. **Secrets never appear here**: a row marked **SECRET** names the value and where it lives; the value itself exists only in that dashboard. Never write, ask for or copy it.

Started by task U16b (2026-12-12, Nik's decision U16-D3). Filled in by task U16f: every Supabase value below (SMTP Settings, Rate Limits, URL Configuration, both projects) is what Nik saw in the dashboard on 2026-12-12 between 8:22 and 8:46 PM, read by Claude.ai from Nik's screenshots. Values were not copied from memory, from old reports or from Feedbox. The Resend section and the API key names were added by task U25a (2026-12-16) and updated by task U25b with Nik's Resend and Vercel screenshots of 2026-12-16; every fact there that no one has seen in a dashboard is marked **inferred** or **not confirmed**.

### Supabase (projects pact-web `lznjqrfjgdrmxgzmkfje` and pact-web-preview `sieypdlagwhosqndjuee`)

#### Authentication, Emails, SMTP Settings

| Setting                | pact-web-preview                                                                                                                                                    | pact-web                                                                                                                  | Checked                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Enable Custom SMTP** | on                                                                                                                                                                  | on                                                                                                                        | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Sender email           | `signin@pactresearch.net`                                                                                                                                           | `signin@pactresearch.net`                                                                                                 | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Sender name            | `PACT`                                                                                                                                                              | `PACT` (changed from `SMTP` by Nik, decision U16-D7)                                                                      | pact-web-preview: Nik, 2026-12-12 (screenshots, 8:22-8:46 PM). pact-web: Nik, 2026-12-12 9:00 PM (screenshot; sign-in test 9:05 PM) |
| Host                   | `smtp.resend.com`                                                                                                                                                   | `smtp.resend.com`                                                                                                         | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Port                   | `465`                                                                                                                                                               | `465`                                                                                                                     | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Username               | `resend`                                                                                                                                                            | `resend`                                                                                                                  | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Password               | **SECRET**: stored, hidden. By name, the Resend key `pact-web Preview`; **not confirmed** (see Resend, API keys below); the value lives only in Supabase and Resend | **SECRET**: stored, hidden. By name, the Resend key `pact-web Production`; **not confirmed** (see Resend, API keys below) | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM) (stored; which key not confirmed)                                                       |

#### Authentication, Rate Limits

| Setting                       | pact-web-preview     | pact-web             | Checked                                     |
| ----------------------------- | -------------------- | -------------------- | ------------------------------------------- |
| Rate limit for sending emails | `30` emails per hour | `30` emails per hour | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM) |
| Minimum interval per user     | `60` seconds         | `60` seconds         | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM) |

#### URL Configuration (Authentication, URL Configuration)

| Setting       | pact-web-preview                                     | pact-web                                                                                              | Checked                                                                                                                                                           |
| ------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Site URL      | `http://localhost:3000`                              | `https://pact-web.pactresearch.net`                                                                   | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                                                       |
| Redirect URLs | exactly one: `https://*-<vercel-team>.vercel.app/**` | exactly two: `http://localhost:3000/auth/callback`, `https://pact-web.pactresearch.net/auth/callback` | pact-web-preview: Nik, 2026-12-12 (screenshots, 8:22-8:46 PM). pact-web: Nik, 2026-12-13 11:11 AM (screenshot of both sections after reload; sign-in test U19c-6) |

pact-web's wildcard Redirect URL `https://*-<vercel-team>.vercel.app/**` was removed on 2026-12-13 under Nik's decision U16-D8 (a), because no Preview signs in against Production (task U19a). pact-web-preview keeps it (U19-D1 (a)).

`<vercel-team>` is a placeholder for the Vercel team's slug, the end of every Preview address (`<deployment>-<vercel-team>.vercel.app`); put your own team's slug there. The dashboard holds the real value.

The sign-in link goes to `<the page's own origin>/auth/callback` (`app/login/LoginForm.tsx`). If that address is not allowed by the project's Redirect URLs, Supabase quietly links to the Site URL instead.

#### Security settings (task U64, 2026-12-31)

What a deployment owner should set is in the [checklist in SECURITY.md](../SECURITY.md#checklist-for-a-deployment-owner). For these projects, none of the settings below has been seen in a dashboard yet. Each row is filled in after Nik's check.

| Setting                                                                      | pact-web-preview | pact-web      | Checked |
| ---------------------------------------------------------------------------- | ---------------- | ------------- | ------- |
| Security Advisor: no errors or warnings after the U64 migrations             | not checked      | not checked   | -       |
| New API keys in use; legacy `anon` and `service_role` disabled               | not checked      | not checked   | -       |
| CAPTCHA (Attack Protection): on, Cloudflare Turnstile, Secret key **SECRET** | off (not set)    | off (not set) | -       |
| Allow new users to sign up                                                   | not checked      | not checked   | -       |
| Password sign-in off (label not confirmed)                                   | not checked      | not checked   | -       |
| Security notification emails                                                 | not checked      | not checked   | -       |
| Account MFA for each member                                                  | not checked      | not checked   | -       |
| Backups                                                                      | not checked      | not checked   | -       |

The Redirect URLs (above) already have no `vercel.app` wildcard on pact-web. pact-web-preview keeps one that ends in the team's slug; U63-D11 asks for a fixed Preview address instead.

#### U64 migrations, applied by hand (task U66)

Nik applied the two U64 migrations (`20261231120000_rls_parent_owner.sql` and `20261231120100_anon_table_rights.sql`) by hand in each project's SQL editor, using the files in [`supabase/manual/u64/`](../supabase/manual/u64/README.md). They are not recorded in the projects' migration history (U65-D2).

| Project          | Applied (UTC)    | `1-check-before.sql`   | `3-check-after.sql` |
| ---------------- | ---------------- | ---------------------- | ------------------- |
| pact-web-preview | 2027-01-01 04:19 | planted rows 0 (all 4) | `all_ok` true       |
| pact-web         | 2027-01-01 04:57 | planted rows 0 (all 4) | `all_ok` true       |

#### Cloudflare Turnstile (task U64)

| Setting    | Value                                                                  | Checked |
| ---------- | ---------------------------------------------------------------------- | ------- |
| Widget     | not created                                                            | -       |
| Hostnames  | to be: the Production hostname (and a fixed Preview hostname, if used) | -       |
| Site key   | in Vercel as `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public); not set        | -       |
| Secret key | **SECRET**: only in Supabase, CAPTCHA; not set                         | -       |

#### Local Supabase (`supabase/config.toml`)

These come from this repository, not from a dashboard. They are for the local stack only and say nothing about the hosted projects.

| Setting                       | Local value                                                                                                                                  | Where                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Sending                       | Mailpit catches every email; nothing is sent (`[local_smtp]`, `enabled = true`, web interface on port `54324`)                               | `supabase/config.toml`, lines 105-108    |
| Custom SMTP                   | off (`[auth.email.smtp]` is commented out)                                                                                                   | `supabase/config.toml`, line 240         |
| Sender                        | Supabase's default (`admin_email` and `sender_name` are commented out)                                                                       | `supabase/config.toml`, lines 112-113    |
| Rate limit for sending emails | `2` per hour (`[auth.rate_limit]`, `email_sent`)                                                                                             | `supabase/config.toml`, line 202         |
| Minimum interval per user     | `1s` (`[auth.email]`, `max_frequency`)                                                                                                       | `supabase/config.toml`, line 233         |
| Site URL                      | `http://127.0.0.1:3000`                                                                                                                      | `supabase/config.toml`, line 159         |
| Redirect URLs                 | `https://127.0.0.1:3000`, `http://localhost:3000/auth/callback`                                                                              | `supabase/config.toml`, line 166         |
| Magic Link template           | subject `Your Magic Link`, body `supabase/templates/magic_link.html`                                                                         | `supabase/config.toml`, lines 252-253    |
| CAPTCHA                       | off; provider `turnstile` with Cloudflare's public TEST secret (passes every token). `scripts/e2e-captcha-stack.sh` turns it on for its test | `supabase/config.toml`, `[auth.captcha]` |

### Resend (sends the Supabase sign-in emails of both projects)

Added by task U25a (2026-12-16) and updated by task U25b with what Nik's screenshots showed on 2026-12-16 (read by Claude.ai). **seen in Resend** means the value was on Nik's screenshot of that page. **inferred** means it follows from other facts but no one has seen it. **not confirmed** means no screenshot showed it; it is the best reading of the source named.

#### How the sign-in email is sent

| Setting           | Value                                                                                                                                                                                  | Where it is set                                                | Source                                                                                                                                                 | Checked                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Sending path      | Custom SMTP through Resend, in both projects (not Supabase's own mail)                                                                                                                 | Supabase, Authentication, Emails, SMTP Settings (each project) | The SMTP table above (`smtp.resend.com`, custom SMTP on)                                                                                               | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                        |
| What the app does | Only asks Supabase Auth to send (`signInWithOtp`); pact-web's code never talks to Resend and reads no Resend variable                                                                  | `app/login/LoginForm.tsx`, line 26                             | This repository (every `process.env` read in `app`, `lib`, `utils`, `proxy.ts`, `next.config.ts`, `instrumentation*.ts`)                               | Claude Code, 2026-12-16 (code)                                     |
| From address      | `PACT <signin@pactresearch.net>`, both projects                                                                                                                                        | Supabase, SMTP Settings (Sender email, Sender name)            | The SMTP table above                                                                                                                                   | Nik, 2026-12-12 (see that table)                                   |
| Sending domain    | `pactresearch.net`, verified. **inferred**                                                                                                                                             | Resend, Domains                                                | Inferred: sign-in mail is sent from `signin@pactresearch.net`, and the public DNS MX for `send.pactresearch.net` points to amazonses us-east-1 (below) | not seen (the Domains page asked for a GitHub sign-in, 2026-12-16) |
| Region            | North Virginia (`us-east-1`). **inferred**                                                                                                                                             | Resend, Domains (chosen when the domain was added)             | Inferred, as for the sending domain                                                                                                                    | not seen (2026-12-16)                                              |
| Resend account    | The account that holds pact-web's two keys and Feedbox's two keys (see API keys below). Billing email: Nik's own address (seen; not written here, because this repository is public)   | Resend, Settings, Billing                                      | Seen in Resend, API keys and Billing                                                                                                                   | Nik, 2026-12-16 (screenshots)                                      |
| Plan              | Free plan, no payment method. Transactional: 3,000 emails a month at $0. Marketing: 1,000 contacts at $0. Resend's documentation gives the free plan's daily quota as 100 emails a day | Resend, Settings, Usage and Billing                            | Seen in Resend, Usage and Billing; the daily quota from Resend's page "What are Resend account quotas and limits?" (read 2026-12-16)                   | Nik, 2026-12-16 (screenshots)                                      |
| Use this month    | 6 of 3,000 emails (December 2026, at the time of the screenshot)                                                                                                                       | Resend, Settings, Usage                                        | Seen in Resend                                                                                                                                         | Nik, 2026-12-16 (screenshot)                                       |

#### DNS records for the sending domain (public, not secret)

Read with `dig` from Nik's Mac on 2026-12-16 by Claude Code. They live in Namecheap's PremiumDNS for `pactresearch.net`. Public DNS shows that the records exist, not that Resend counts the domain as verified.

| Name                                 | Type | Value                                                              |
| ------------------------------------ | ---- | ------------------------------------------------------------------ |
| `resend._domainkey.pactresearch.net` | TXT  | Resend's DKIM public key (`p=MIGfMA0GCSqGSIb3…`, public by design) |
| `send.pactresearch.net`              | MX   | `10 feedback-smtp.us-east-1.amazonses.com.`                        |
| `send.pactresearch.net`              | TXT  | `v=spf1 include:amazonses.com ~all`                                |
| `_dmarc.pactresearch.net`            | TXT  | none                                                               |

#### API keys (names only; every value is **SECRET**)

Resend's list shows the first characters of each key; they are never copied here. The list does not show each key's domain.

| Key name (seen in Resend) | Permission (seen) | Created (seen, as of 2026-12-16) | Last used (seen, as of 2026-12-16) | Where it is used                                                                                                                        | Checked                      |
| ------------------------- | ----------------- | -------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `pact-web Production`     | Sending access    | 2 months ago                     | 4 days ago                         | By name, Supabase pact-web `lznjqrfjgdrmxgzmkfje`, SMTP Settings, Password. **not confirmed** (the Supabase page never shows which key) | Nik, 2026-12-16 (screenshot) |
| `pact-web Preview`        | Sending access    | 2 months ago                     | 3 days ago                         | By name, Supabase pact-web-preview `sieypdlagwhosqndjuee`, SMTP Settings, Password. **not confirmed**                                   | Nik, 2026-12-16 (screenshot) |
| `feedbox-prod`            | Sending access    | 1 month ago                      | 9 days ago                         | Feedbox, not pact-web. **Do not delete or change it.**                                                                                  | Nik, 2026-12-16 (screenshot) |
| `feedbox-preview`         | Sending access    | 1 month ago                      | no activity                        | Feedbox, not pact-web. **Do not delete or change it.**                                                                                  | Nik, 2026-12-16 (screenshot) |

- **Domain of each key:** not shown in the list. Task 76 C2 asked for `pactresearch.net` on both pact-web keys. **not confirmed.**
- **No Resend key in Vercel:** no `RESEND_API_KEY` in Vercel's Project variables (seen in Vercel, 2026-12-16; see Vercel below), and no code reads one.
- **`.env.local`:** a comment in `__tests__/required-env.test.ts` (lines 56-66) says the name `RESEND_API_KEY` sits in a real `.env.local`. **not confirmed** (the file is never opened). No code reads it.

### Vercel (project pactresearch-web, Settings, Environment Variables)

Names and environments only; every value is **SECRET** or lives only in Vercel. Seen in Vercel by Nik on 2026-12-16 at 9:23 PM, after the removal below (screenshot of the **Project** tab, read by Claude.ai): 8 rows, because a name marked "Preview; Production" has one row per environment and a name marked "Production and Preview" has one row for both. The **Shared** tab was not seen. "Read by" was checked by Claude Code on 2026-12-16 in `app`, `lib`, `utils`, `proxy.ts`, `next.config.ts`, `instrumentation*.ts`, `scripts`, the tests and `.github`.

| Name                                   | Environments (seen in Vercel) | Read by (code, 2026-12-16)                                                                                              |
| -------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Preview; Production           | `utils/supabase/server.ts:8`, `utils/supabase/client.ts:5`, `proxy.ts:15`; checked at build by `lib/requiredEnv.ts:126` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Preview; Production           | `utils/supabase/server.ts:9`, `utils/supabase/client.ts:6`, `proxy.ts:16`; checked at build by `lib/requiredEnv.ts:117` |
| `API_KEY_ENCRYPTION_SECRET`            | Preview; Production           | `lib/apiKeyCrypto.ts:43`; required at build by `lib/requiredEnv.ts:63`                                                  |
| `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`    | Production and Preview        | `instrumentation-client.ts:20` (optional: `lib/requiredEnv.ts:74`)                                                      |
| `NEXT_PUBLIC_POSTHOG_HOST`             | Production and Preview        | `instrumentation-client.ts:21` (optional: `lib/requiredEnv.ts:78`)                                                      |

Not yet in Vercel (task U64): `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (optional; read by `lib/turnstile.ts`, and by `app/login/page.tsx` through it).

No `RESEND_API_KEY` is in the Project tab (seen in Vercel, 2026-12-16).

#### Removed from Vercel

Removed by Nik on 2026-12-16, shortly before 9:23 PM (Nik's decision U25b-D1 (b)); gone from the Project tab in the 9:23 PM screenshot. Both were stored but read by no code (checked by Claude Code, 2026-12-16).

| Name                                 | Environments it had | Why it was unused                                                                                                                                                                                    |
| ------------------------------------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`                  | Preview; Production | Since task 51 each user's own key is used (`app/api/execute/route.ts:101-104`). Only tests set a fake value, to check it never leaks (`__tests__/integration/execute-route.integration.test.ts:171`) |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Production; Preview | The name appears nowhere in the repository; Stripe was removed (commit "Remove now-unused Stripe/Resend/Supabase-SSR dependencies")                                                                  |

The Anthropic key itself was left alone at Anthropic (not disabled, not deleted), by the same decision. Removing a variable reaches only new deployments; older deployments keep it, but no code reads it.
