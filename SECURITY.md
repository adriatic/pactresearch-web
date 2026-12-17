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

## Supported versions

The latest commit on `main` receives security fixes.
