# Dashboard settings (the record)

Every setting that pact-web depends on and that lives only in a dashboard (Supabase, Resend) is written here, as the source of truth, with who checked it and when. A task that needs a dashboard change changes this file in the same pull request and gives Nik the step; after Nik's check, the "Checked" column is updated. **Secrets never appear here**: a row marked **SECRET** names the value and where it lives; the value itself exists only in that dashboard. Never write, ask for or copy it.

Started by task U16b (2026-12-12, Nik's decision U16-D3). Filled in by task U16f: every Supabase value below (SMTP Settings, Rate Limits, URL Configuration, both projects) is what Nik saw in the dashboard on 2026-12-12 between 8:22 and 8:46 PM, read by Claude.ai from Nik's screenshots. **Not yet checked:** the names of the Resend API keys held as SMTP passwords, and the whole Resend section. Values were not copied from memory, from old reports or from Feedbox.

### Supabase (projects pact-web `lznjqrfjgdrmxgzmkfje` and pact-web-preview `sieypdlagwhosqndjuee`)

#### Authentication, Emails, SMTP Settings

| Setting                | pact-web-preview                                                                                                                    | pact-web                                             | Checked                                                                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Enable Custom SMTP** | on                                                                                                                                  | on                                                   | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Sender email           | `signin@pactresearch.net`                                                                                                           | `signin@pactresearch.net`                            | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Sender name            | `PACT`                                                                                                                              | `PACT` (changed from `SMTP` by Nik, decision U16-D7) | pact-web-preview: Nik, 2026-12-12 (screenshots, 8:22-8:46 PM). pact-web: Nik, 2026-12-12 9:00 PM (screenshot; sign-in test 9:05 PM) |
| Host                   | `smtp.resend.com`                                                                                                                   | `smtp.resend.com`                                    | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Port                   | `465`                                                                                                                               | `465`                                                | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Username               | `resend`                                                                                                                            | `resend`                                             | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                         |
| Password               | **SECRET**: stored, hidden. The name of the Resend API key it holds is not yet checked; the value lives only in Supabase and Resend | **SECRET**: stored, hidden. Key name not yet checked | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM) (stored; key name not yet checked)                                                      |

#### Authentication, Rate Limits

| Setting                       | pact-web-preview     | pact-web             | Checked                                     |
| ----------------------------- | -------------------- | -------------------- | ------------------------------------------- |
| Rate limit for sending emails | `30` emails per hour | `30` emails per hour | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM) |
| Minimum interval per user     | `60` seconds         | `60` seconds         | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM) |

#### URL Configuration (Authentication, URL Configuration)

| Setting       | pact-web-preview                                                 | pact-web                                                                                              | Checked                                                                                                                                                           |
| ------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Site URL      | `http://localhost:3000`                                          | `https://pact-web.pactresearch.net`                                                                   | Nik, 2026-12-12 (screenshots, 8:22-8:46 PM)                                                                                                                       |
| Redirect URLs | exactly one: `https://*-nikolaj-ivancics-projects.vercel.app/**` | exactly two: `http://localhost:3000/auth/callback`, `https://pact-web.pactresearch.net/auth/callback` | pact-web-preview: Nik, 2026-12-12 (screenshots, 8:22-8:46 PM). pact-web: Nik, 2026-12-13 11:11 AM (screenshot of both sections after reload; sign-in test U19c-6) |

pact-web's wildcard Redirect URL `https://*-nikolaj-ivancics-projects.vercel.app/**` was removed on 2026-12-13 under Nik's decision U16-D8 (a), because no Preview signs in against Production (task U19a). pact-web-preview keeps it (U19-D1 (a)).

The sign-in link goes to `<the page's own origin>/auth/callback` (`app/login/LoginForm.tsx`). If that address is not allowed by the project's Redirect URLs, Supabase quietly links to the Site URL instead.

#### Local Supabase (`supabase/config.toml`)

These come from this repository, not from a dashboard. They are for the local stack only and say nothing about the hosted projects.

| Setting                       | Local value                                                                                                    | Where                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Sending                       | Mailpit catches every email; nothing is sent (`[local_smtp]`, `enabled = true`, web interface on port `54324`) | `supabase/config.toml`, lines 105-108 |
| Custom SMTP                   | off (`[auth.email.smtp]` is commented out)                                                                     | `supabase/config.toml`, line 240      |
| Sender                        | Supabase's default (`admin_email` and `sender_name` are commented out)                                         | `supabase/config.toml`, lines 112-113 |
| Rate limit for sending emails | `2` per hour (`[auth.rate_limit]`, `email_sent`)                                                               | `supabase/config.toml`, line 202      |
| Minimum interval per user     | `1s` (`[auth.email]`, `max_frequency`)                                                                         | `supabase/config.toml`, line 233      |
| Site URL                      | `http://127.0.0.1:3000`                                                                                        | `supabase/config.toml`, line 159      |
| Redirect URLs                 | `https://127.0.0.1:3000`, `http://localhost:3000/auth/callback`                                                | `supabase/config.toml`, line 166      |
| Magic Link template           | subject `Your Magic Link`, body `supabase/templates/magic_link.html`                                           | `supabase/config.toml`, lines 252-253 |

### Resend (would send the Supabase emails, if custom SMTP is on)

| Setting                      | Value                            | Checked |
| ---------------------------- | -------------------------------- | ------- |
| Sending domain               | not yet checked                  |         |
| API key for pact-web-preview | **SECRET**: name not yet checked |         |
| API key for pact-web         | **SECRET**: name not yet checked |         |
