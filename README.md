# Flow AI Director Studio v1.8 — Online/Auth Ready

Next.js studio for script/pipeline breakdown into production-ready scene prompts.

## New in v1.8
- Username/email + password login.
- New user registration with admin approval workflow.
- Google OAuth login (configure Google provider in Supabase).
- Admin console: accept/revoke users and promote users to admin.
- Per-user Google AI Studio (Gemini) API key saved automatically after a short debounce.
- API keys are **encrypted server-side with AES-256-GCM** and stored in Supabase; they are not stored in localStorage.
- Breakdown/regenerate/image API routes authenticate the current user and load the saved Gemini key server-side.
- Configurable branding in `lib/branding.ts`.
- Online deployment scaffold for Vercel/Netlify/any Node-compatible Next.js host + Supabase.
- Upload a screenplay PDF directly, add named character photo references, and keep the master/scene reference workflow.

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
- `GEMINI_API_KEY` — optional server-only shared key; leave unset to use encrypted per-user keys.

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

The user enters a Google AI Studio Gemini key once. The browser sends it to `/api/settings/api-key` over HTTPS. The server encrypts it with AES-256-GCM and stores only the ciphertext in `user_secrets`. Breakdown/regenerate/image routes retrieve and decrypt it server-side. Previously saved OpenAI keys are ignored; replace them with a Gemini key from Google AI Studio.

For a public website, do not put a shared Gemini API key in client-side code. Per-user encrypted keys are the intended online deployment path.


## 7. PDFs and character photo assets

Upload a screenplay or story PDF (up to 2.5 MB) in Director Controls. The PDF is sent inline to the Gemini API to extract scene sources, then the app creates scene breakdowns and video/image prompts. When a PDF is selected, it takes priority over the pasted script. Character photos remain saved locally and are available for image generation after breakdown. The PDF itself is not saved with the browser draft; upload it again to process it again.

Add a character name and photo under Character Photo Assets. Up to five compressed photos are stored in this browser's IndexedDB, per signed-in account. The app sends these photos with breakdown/regenerate requests to Gemini as visual references for the matching named characters. The total request size is limited to 4 MB so the uploads work with common serverless hosting limits. Upload the same photos separately to Flow/Veo if you want those generators to use them as references. They are not uploaded to Supabase Storage.

On a scene's Image Prompt tab, select **Generate Image from Character** to create a still image from the current prompt and matching character photos using Nano Banana 2.1. The generated image is shown in the tab and can be downloaded. It remains in the current browser session until downloaded; it is not added to the saved project/history.

This integration calls the Gemini API and requires a Google AI Studio API key.
## 8. Online deployment

Recommended stack:

- Next.js
- Supabase Auth + Postgres
- Vercel or another Node-compatible host
- Google AI Studio Gemini API

Set the environment variables in the host dashboard, run the Supabase SQL once, configure Google OAuth, then deploy.

## 9. Security notes

- Never expose `SUPABASE_SERVICE_ROLE_KEY` or `APP_ENCRYPTION_KEY` to the client.
- Use HTTPS in production.
- Rotate encryption/API secrets if compromised.
- Add rate limiting/WAF before opening the service publicly at scale.
- Google OAuth still goes through Supabase; Google does not directly manage the app's approval flag.
