# Accomplish AI

Accomplish AI is a Next.js internship workspace for weekly reports and on-the-job training (OJT) hours. Start a report from typed or spoken notes, review its fields, and export it as Word or PDF using the bundled 2026 Weekly Accomplishment Report template.

## Local setup

1. Run `npm ci`.
2. Copy `.env.example` to `.env.local`. Add your Clerk publishable and secret keys, Supabase URL and anon key, and the shared AI configuration below.
3. Apply the migrations in `supabase/migrations` in order, or run `supabase db push` against your configured project. New installations need every migration through `0021_private_ai_providers.sql`. For existing installations, apply both pending calendar and provider migrations before deploying the matching application code.
4. Configure Google as a sign-in option in Clerk if you want Google OAuth. The app returns through `/sso-callback`, so confirm your Clerk instance accepts your local and deployment origins. If you use the anon-key path for authenticated database calls, configure the Clerk third-party auth integration in Supabase.
5. Run `npm run dev` and open `http://localhost:3000/login`. Sign in using an approved account or submit an access request.

## FreeAI for chat and report drafting

Create a [FreeAI token](https://www.freeai.com/settings/api) and choose one setup method.

- **Server** — Set `FREEAI_API_KEY` in `.env.local` or the deployment environment. Restart or redeploy, then use **Admin → AI connections → Test FreeAI**. This route uses `auto/coding:free` before other shared providers.
- **Admin** — With `SUPABASE_SERVICE_ROLE_KEY` configured, open **Admin → AI connections → Connect API → FreeAI**. Enter the token, test the connection, then save. The preset starts at priority 1. Saved providers follow the workspace routing rules.

Use a sample report with fictional details to test. [FreeAI's API documentation](https://www.freeai.com/docs) says downstream providers receive inputs and may train on them. Avoid sending sensitive reports or confidential data. Never put tokens in public environment variables.

Personal Groq and connected local ChatGPT sessions keep precedence for chat and drafting. Workspace quotas remain in effect for shared requests. Existing providers can serve as fallbacks. Keep `GROQ_API_KEY` for Groq fallback and audio transcription. Migration `0021` moves previous connections into a restricted table. Rotate any provider keys that were stored under the old access policy.

## Use a ChatGPT plan on localhost

Set `ACCOMPLISH_LOCAL_CHATGPT=1` in `.env.local`, run `npm run dev -- --hostname localhost`, and visit **Profile → ChatGPT plan**. Use **Continue with ChatGPT** and allow plan usage on an eligible Plus or Pro account. Once connected, the assistant, report chat, and **Paste Notes** use that plan. Local credentials stay in the ignored `.accomplish-local/` directory and are protected by Windows DPAPI on Windows. Sign out from the same panel or manage grants in ChatGPT settings. Keep the server bound to localhost.

## Personal Groq keys

Apply `0022_personal_groq.sql` and set `PERSONAL_GROQ_ENCRYPTION_KEY` to 32 random bytes encoded as base64url. Use the same server-side encryption key for all app instances sharing the Supabase project. Keep a secure backup of this key. If it changes, users must reconnect.

Members can connect their own key under **Profile → Personal Groq**. Assistant chat, report chat, and **Paste Notes** use that key when connected. This usage appears in Profile and doesn't count toward workspace prompt caps. The Groq organization’s limits and AccomplishAI account access rules still apply.

## Using the calendar

Open **My Reports → Internship Calendar** or **Profile → Calendar**. Choose **Holidays & events**, then select the date. A holiday marks that day off. An event leaves it on the work schedule. Use **Mark Mon–Fri off** for a full break. A week remains available for a report while it has at least one working weekday.

My Reports saves calendar changes immediately. In Profile, use **Save Profile** to commit changes. Report edits made without a connection can be restored from browser storage when you reopen the same report on the same device.

## Checks

- `npm run lint`
- `npm run build`
- `npx tsx --test scripts/test-internship-calendar.ts`
- `npx tsx scripts/test-template.ts` to verify the offline Word template pipeline

## Deployment

Add the environment variables to your deployment, apply database migrations, and set the Clerk production domain and Google configuration. Next.js includes the bundled `templates/` files in the relevant server routes.
