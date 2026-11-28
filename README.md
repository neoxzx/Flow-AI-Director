# Flow AI Director Studio v1.8 — Online/Auth Ready

Next.js studio for script/pipeline breakdown into production-ready scene prompts.

## Features

- Username/email + password login, Google OAuth, and admin approval workflow.
- Per-user OpenAI API key saved automatically after a short debounce.
- API keys are encrypted server-side with AES-256-GCM and stored in Supabase; they are not stored in localStorage.
- Breakdown, regenerate, and image routes authenticate the user and load the saved OpenAI key server-side.
- Upload a screenplay PDF directly, add named character photo references, and keep the master/scene reference workflow.
- Character blocking keeps recurring characters in the same position across scenes and separates characters who appear together.
- Video prompt duration is capped at 8 seconds.

## 1. Install

Run npm install and npm run dev.

## 2. Supabase setup

1. Create a Supabase project.
2. In SQL Editor, run supabase/schema.sql.
3. In Authentication → Providers, enable Email and Google.
4. Configure Google OAuth in Supabase.
5. Add your site URL and /auth/callback redirect URL in Supabase Auth URL configuration.

## 3. Environment variables

Copy .env.example to .env.local and fill:

- NEXT_PUBLIC_SUPABASE_URL
- NEXT_PUBLIC_SUPABASE_ANON_KEY
- SUPABASE_SERVICE_ROLE_KEY — server only; never expose it to the browser.
- ADMIN_EMAIL — your bootstrap admin email.
- APP_ENCRYPTION_KEY — 32-byte secret used to encrypt user API keys.
- OPENAI_API_KEY — optional server-only shared key; leave unset to use encrypted per-user keys.

For production, set the same variables in the host dashboard.

## 4. First admin

Set ADMIN_EMAIL to your own email before signing in. Open /admin to approve users.

## 5. API key behavior

The user enters an OpenAI API key from the OpenAI API Platform. The browser sends it to /api/settings/api-key over HTTPS. The server encrypts it with AES-256-GCM and stores only ciphertext in user_secrets. Breakdown, regenerate, and image routes retrieve and decrypt it server-side. A previously saved Google AI Studio key is not used; enter an OpenAI API key to replace it.

OpenAI API usage and billing are separate from a ChatGPT subscription. Do not put a shared API key in client-side code. Per-user encrypted keys are the intended online deployment path.

## 6. PDFs and character photo assets

Upload a screenplay or story PDF (up to 2.5 MB) in Director Controls. The PDF is sent directly to the OpenAI Responses API to extract scene sources, then the app creates scene breakdowns and video/image prompts. When a PDF is selected, it takes priority over pasted script. The PDF itself is not saved with the browser draft; upload it again to process it again.

Add a character name and photo under Character Photo Assets. Up to five compressed photos are stored in this browser's IndexedDB, per signed-in account. The app sends matching photos to OpenAI during breakdown and regeneration as visual references. The total request size is limited to 4 MB.

On a scene's Image Prompt tab, select Generate Image from Character to create a still image from the current prompt and matching character photos using GPT Image 2.6 Sunburst. The generated image is shown in the tab and can be downloaded. It remains in the current browser session until downloaded. GPT Image API access may require organization verification.

## 7. Online deployment

Recommended stack:

- Next.js
- Supabase Auth + Postgres
- Vercel or another Node-compatible Next.js host
- OpenAI API

Set environment variables in the host dashboard, configure Supabase Auth, then deploy.

## 8. Security notes

- Never expose SUPABASE_SERVICE_ROLE_KEY, APP_ENCRYPTION_KEY, or OPENAI_API_KEY to the browser.