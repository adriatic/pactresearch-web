# pact-web

pact-web is a web app for research with large language models. You keep your work in notebooks; each notebook holds discussions, and each discussion is a series of prompts and the answers to them, run against Claude or ChatGPT with your own API key. It is for people who ask a model the same kind of question many times and want to keep, compare and reuse what they asked and what came back.

It is built with Next.js, Supabase and Vercel.

Status: in use by its author, and open source under the MIT licence. Sign-in is by an email link. What works today:

- notebooks and discussions in a tree, with prompts written in a rich-text composer (images included) and answers shown as Markdown with LaTeX;
- running a prompt against Claude or ChatGPT, each person with their own key, stored encrypted (Account, Keys);
- "Refine with AI": the model asks a few questions and writes a system prompt from the answers;
- comparing two answers side by side;
- exporting a notebook to a `.pact` file and importing it again;
- an admin page for app-wide settings, for people marked as admins in the database.

**https://pact-web.pactresearch.net is the author's own deployment**, not a public service. To run your own, follow [INSTALL.md](INSTALL.md): what you need, every setting, the database, deploying and the tests. "Run it locally" below is the short version. Its dashboard settings (Supabase, Resend, Vercel) are recorded in [docs/dashboard-settings.md](docs/dashboard-settings.md) as an example.

To report a security problem privately: [SECURITY.md](SECURITY.md). Licence: MIT, see [LICENSE](LICENSE).

## Run it locally

CI runs Node 22 (`.github/workflows/ci.yml`). You also need Docker for the local Supabase. If you use colima, give its VM at least 4 CPUs and 6 GiB of memory (`colima start --cpu 6 --memory 8`, once); on colima's defaults the Supabase containers and the end-to-end suite run out of memory and tests fail at random.

The app needs three settings, all explained in [`.env.local.example`](.env.local.example): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `API_KEY_ENCRYPTION_SECRET`. The build stops, naming the setting, when one is missing.

```sh
npm ci
npx supabase start                    # the local Supabase in Docker
cp .env.local.example .env.local      # the Supabase values in it are already the local ones
openssl rand -base64 32               # paste the result as API_KEY_ENCRYPTION_SECRET in .env.local
npm run dev                           # http://localhost:3000
```

`.env.local` is never committed. Locally, sign-in emails do not leave the computer: Mailpit catches them (its address is in `npx supabase status`). To run a prompt, sign in and add your own Anthropic or OpenAI key under Account, Keys.

The tests:

```sh
npm run lint
npm run typecheck
npm test                    # unit tests
npm run test:integration    # against the local Supabase
npm run test:e2e            # Playwright, against the local Supabase
```

CI runs the same three groups (the checks `ci`, `integration` and `e2e`) on every pull request to `main`, from a branch or a fork, and on `main` itself.

## For contributors

[CLAUDE.md](CLAUDE.md) and [AGENTS.md](AGENTS.md) are the author's working instructions for the AI coding agent that helps build pact-web. They hold no secret; you can ignore them.

The `e2e-prod/` specs and `scripts/mint-test-session.mjs` are the author's own checks of their deployment and need its accounts; the rest of the suite needs none.
