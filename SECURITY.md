# Security

## Reporting a security problem

Please report a security problem privately, not in a public issue:

1. Open the **Security** tab of this repository.
2. Click **Report a vulnerability** ([direct link](../../security/advisories/new)).
3. Describe what you found, how to reproduce it, and what it lets someone do.

Only the maintainers see the report. You get an answer there, and the fix is published once it is ready.

## What is in scope

- **The app:** the code in this repository (`app/`, `lib/`, `utils/`, `proxy.ts`, `instrumentation.ts`, `instrumentation-client.ts`).
- **Its SQL:** the migrations in `supabase/migrations/`, which hold the access rules (grants and row-level security).

Examples: reading another person's notebooks, discussions or answers; reading or using another person's stored API key, or reading any stored key back in plain text; acting as another person; becoming an admin from the app; or sending a model call with someone else's key.

Not in scope: the services pact-web runs on (Supabase, Vercel, the email sender, the model providers) and the settings of a particular installation. Report those to the service, or to the person who runs that installation.

## Never in an issue or a report

Never put a secret into an issue, a pull request or a report: no Supabase secret or service-role key, no model provider key (Anthropic or OpenAI), no `API_KEY_ENCRYPTION_SECRET`, no email API key, no password, no sign-in link and no person's email address. If you have pasted one by mistake, revoke it in its dashboard first.

## What the history holds

The repository's history was checked for secrets with gitleaks and trufflehog, and by hand, before it was opened; no live secret was found. The key-shaped values in it are Supabase's fixed local-development demo key, the author's Production publishable key (public by design: every browser receives it) and made-up test values.

The history also holds a few of the author's old contact details and some generated test content. They are not secrets, and the history is left as it is.

## Checklist for a deployment owner

Added by task U64. For anyone who runs their own pact-web (their own Supabase, Vercel and, if wanted, PostHog and Cloudflare). None of these settings live in the repository; make them in each dashboard. Labels were checked against each service's documentation on 2026-12-31; dashboards change, so each item links the page it came from. Where the documentation did not confirm a label, the item says **label not confirmed**.

### Supabase (each project: Production, and Preview if you have one)

1. **Row-level security and the Security Advisor.** Every table the migrations create has RLS on, and `__tests__/migrations-rls.test.ts` fails if a new migration forgets it. After each migration, open **Advisors, Security Advisor** (`/dashboard/project/_/advisors/security`) and expect no errors or warnings. [Database linter](https://supabase.com/docs/guides/database/database-linter)
2. **API keys.** Use the new keys (**Settings, API Keys**): a publishable key (`sb_publishable_...`) for `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and a secret key (`sb_secret_...`) only where a script truly needs one, one key per use, so each can be revoked alone. Once nothing uses the legacy `anon` and `service_role` keys, disable them on the Legacy API Keys tab (**label not confirmed**; Supabase shows no "last used" mark, so check your own code and services first; disabling can be undone). [API keys](https://supabase.com/docs/guides/api/api-keys), [Migrating to new API keys](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys)
3. **Redirect URLs** (**Authentication, URL Configuration**). Site URL: your site's address. Redirect URLs: exact addresses only, for example `https://pact.example.org/auth/callback`. **No wildcard on `vercel.app`**: anyone can deploy a project whose address matches `https://*.vercel.app/**`, and a sign-in link that redirects there hands that site the person's sign-in code. If Previews need sign-in, give them their own Supabase project, and either a fixed Preview address or a pattern that ends in your own team's slug (`https://*-<your-team>.vercel.app/**`). In Supabase, `*` matches any characters except `.` and `/`; `**` matches anything. [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
4. **Rate limits** (**Authentication, Rate Limits**). pact-web signs in only by email link, so the email limits matter most. Suggested: emails sent 30 per hour (what Supabase sets once custom SMTP is on); "Minimum interval per user" 60 seconds; sign-ups and sign-ins (OTP) 30 per 5 minutes per IP (the default); token verifications 30 per 5 minutes (the default). [Rate limits](https://supabase.com/docs/guides/auth/rate-limits)
5. **Sign-up and sign-in methods** (**Authentication, Sign In / Providers**). Keep Email on, with "Confirm Email" on. pact-web needs no password: switch password sign-in off if your dashboard offers it (**label not confirmed**), and leave every other provider off. "Allow new users to sign up": on if anyone may make an account, off for a private deployment (then you invite people). Email OTP expiration: the default 3600 seconds or shorter. [General configuration](https://supabase.com/docs/guides/auth/general-configuration)
6. **CAPTCHA** (**Authentication, Attack Protection** or **Bot and Abuse Protection**, at `/dashboard/project/_/auth/protection`): "Enable CAPTCHA protection" on, provider Cloudflare Turnstile, Secret key from Cloudflare (see below). Switch it on only after the site key is set in Vercel and deployed, or no one can sign in. [CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha)
7. **Security notification emails** (**Authentication, Emails**, at `/dashboard/project/_/auth/templates`): switch on the notices for email address changed, identity linked or removed, and MFA factor added or removed (and password or phone changed, if you use them). Exact toggle labels **not confirmed**; the page may show them as a feature preview. [Email templates](https://supabase.com/docs/guides/auth/auth-email-templates)
8. **MFA for the people who run the project**: each member turns it on under the account's **Security** page (`/dashboard/account/security`); on Pro or higher the organization can "Require MFA to access organization". [MFA](https://supabase.com/docs/guides/platform/multi-factor-authentication), [Org MFA](https://supabase.com/docs/guides/platform/mfa/org-mfa-enforcement)
9. **Backups** (**Database, Backups**): the Free plan has none (export yourself, for example with `supabase db dump`); Pro keeps 7 days; Point-in-Time Recovery is an add-on. [Backups](https://supabase.com/docs/guides/platform/backups)

Supabase's own list: [Production checklist](https://supabase.com/docs/guides/security/production-checklist).

### Cloudflare Turnstile (optional, recommended)

1. **Turnstile, Add widget**: a Widget name; **Hostname management**: your site's hostname (and a fixed Preview hostname if Previews sign in); **Widget mode**: Managed or Invisible (pact-web runs the check when "Send me a link" is pressed and shows the widget only if Cloudflare wants an answer). [Widget management](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/)
2. Put the **site key** in Vercel as `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and redeploy; put the **secret key** only in Supabase (CAPTCHA, above). Without the site key, pact-web loads no Turnstile script and shows no widget.
3. The Content-Security-Policy already allows `https://challenges.cloudflare.com` ([Turnstile and CSP](https://developers.cloudflare.com/turnstile/reference/content-security-policy/)).

### Vercel

1. **Environment variables**: mark `API_KEY_ENCRYPTION_SECRET` (and any other secret) with the type **Secret**; the older "Sensitive" is treated as Secret. `NEXT_PUBLIC_` values are public by design. [Sensitive environment variables](https://vercel.com/docs/environment-variables/sensitive-environment-variables)
2. **Deployment Protection**: keep **Vercel Authentication** on with **Standard Protection**, so Previews need a Vercel sign-in; use **Protection Bypass for Automation** for tests, never a public link. [Deployment Protection](https://vercel.com/docs/deployment-protection)
3. **Two-factor authentication** for every member, and the team's **Two-Factor Authentication Enforcement**. [2FA](https://vercel.com/docs/two-factor-authentication), [Enforcement](https://vercel.com/docs/two-factor-enforcement)
4. **Git Fork Protection** stays on (the default), so a fork's pull request cannot deploy with your variables. [Security settings](https://vercel.com/docs/project-configuration/security-settings)

### GitHub (your fork)

1. **Settings, Advanced Security** (older name: Code security): Dependabot alerts on; Dependabot security updates on; Secret scanning (Secret Protection) with push protection on; Private vulnerability reporting on. [Securing your repository](https://docs.github.com/en/code-security/getting-started/securing-your-repository)
2. `.github/dependabot.yml` (in this repository) asks for weekly, grouped update pull requests for npm and GitHub Actions. Dependabot never merges; review each pull request after CI. [Dependabot options](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference)
3. **Settings, Actions, General, Workflow permissions**: "Read repository contents and packages permissions". The CI workflow also asks for `contents: read` itself. Keep approval required for workflows from outside contributors. [Actions settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)

### PostHog (optional)

1. Without `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`, PostHog does not load at all (no script, no request).
2. With it, events (page views, clicks) are sent for every signed-in person but hold no page text and no element attributes (`mask_all_text`, `mask_all_element_attributes` in `instrumentation-client.ts`): the event name, the element's tag, the page's address (at most ids, never text), browser and screen, and PostHog's anonymous id. The sign-in pages never start PostHog.
3. **Session recording starts only for an admin** (a row in `user_roles` with `is_admin`, normally the owner alone). Recordings are unmasked (they show prompts and answers, to find bugs), so anyone you make an admin is recorded; tell them. Key fields (`ph-no-capture`) are never recorded.
4. If your deployment is used by others, say in your privacy notice that PostHog collects these events. [Controlling which sessions are recorded](https://posthog.com/docs/session-replay/how-to-control-which-sessions-you-record), [Autocapture](https://posthog.com/docs/product-analytics/autocapture)

## Supported versions

The latest commit on `main` receives security fixes.
