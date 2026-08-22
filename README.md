# Flow AI Director Studio v1.7 — Online/Auth Ready

Next.js studio for script/pipeline breakdown into production-ready scene prompts.

## New in v1.7
- Username/email + password login.
- New user registration with admin approval workflow.
- Google OAuth login (configure Google provider in Supabase).
- Admin console: accept/revoke users and promote users to admin.
- Per-user Gemini API key saved automatically after a short debounce.
- API keys are **encrypted server-side with AES-256-GCM** and stored in Supabase; they are not stored in localStorage.
- Breakdown/regenerate API routes authenticate the current user and load the saved Gemini key server-side.
- Configurable branding in `lib/branding.ts`.
- Online deployment scaffold for Vercel/Netlify/any Node-compatible Next.js host + Supabase.
- Existing reference image, character blocking, prompt preview, regenerate-scene workflow preserved.

## 1. Install

```bash
npm install
npm run dev
```

## 2. Supabase setup

1. Create a Supabase project.
2. In SQL Editor, run `supabase/schema.sql`.
3. In Authentication → Providers, enable **Email** and **Google**.
4. Configure the Google OAuth client in Google Cloud and add the Supabase callback URL shown by Supabase.
5. Add your site URL and `/auth/callback` redirect URL in Supabase Auth URL configuration.

## 3. Environment variables

Copy `.env.example` to `.env.local` and fill:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` — server only; never expose it to the browser.
- `ADMIN_EMAIL` — your bootstrap admin email.
- `APP_ENCRYPTION_KEY` — 32-byte secret used to encrypt user Gemini keys.

For production, set the same variables in your hosting provider's server environment.

## 4. First admin

Set `ADMIN_EMAIL` to your own email before signing in. The server treats that account as an admin even if its database role is still `user`. Open `/admin`, then accept users and optionally promote them to admin.

## 5. Branding

Edit:

```text
lib/branding.ts
```

Change `APP_NAME`, `APP_SHORT_NAME`, `APP_LOGO_TEXT`, or `APP_LOGO_EMOJI`.

To use an image logo, put it in `public/logo.png` and replace the logo JSX in the header with an `<img>` element.

## 6. API key behavior

The user enters the Gemini key once. The browser sends it to `/api/settings/api-key` over HTTPS. The server encrypts it with AES-256-GCM and stores only the ciphertext in `user_secrets`. Breakdown/regenerate routes retrieve and decrypt it server-side.

For a public website, do not put a shared Gemini API key in client-side code. Per-user encrypted keys are the intended online deployment path.

## 7. Online deployment

Recommended stack:

- Next.js
- Supabase Auth + Postgres
- Vercel or another Node-compatible host
- Gemini API

Set the environment variables in the host dashboard, run the Supabase SQL once, configure Google OAuth, then deploy.

## 8. Security notes

- Never expose `SUPABASE_SERVICE_ROLE_KEY` or `APP_ENCRYPTION_KEY` to the client.
- Use HTTPS in production.
- Rotate encryption/API secrets if compromised.
- Add rate limiting/WAF before opening the service publicly at scale.
- Google OAuth still goes through Supabase; Google does not directly manage the app's approval flag.
