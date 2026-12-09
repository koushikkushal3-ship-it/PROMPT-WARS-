# ReliefGrid — Vercel Deployment Guide

## Hosting Decision & Event Rule Note

- **Selected host:** Vercel (explicit user choice; Google Cloud / Cloud Run / Vertex AI / Firestore / GCP billing are excluded).
- **Unresolved event rule conflict:** The earlier PromptWars PDF specified a Cloud Run URL, whereas the newer submission dashboard screenshot labels the field **Deployed Link**. Acceptance of a Vercel URL is **unconfirmed** until verified with event organisers.

## Step-by-Step Vercel Deployment

1. **Ensure clean single-branch GitHub repo**
   - Push `reliefgrid/` as a dedicated **public** GitHub repository with **exactly one branch (`main`)** and repository size well under **10 MB**.
   - Verify `package-lock.json` is committed and `.env*`, `node_modules/`, and `.next/` are ignored.

2. **Import into Vercel**
   - Sign into https://vercel.com/ and select **Add New -> Project**.
   - Import the public ReliefGrid GitHub repository under your personal/intended scope (no paid upgrade required).
   - Framework Preset: **Next.js**.
   - Production Branch: `main`.
   - Root Directory: repository root (or `reliefgrid` if nested).

3. **Optional Server-Side Environment Variables**
   - Leave `GEMINI_API_KEY` unset to run in credential-free deterministic/local-rules mode (`Local rules active; Gemini not connected`).
   - Optionally add `GEMINI_API_KEY` (and `GEMINI_MODEL=gemini-2.5-flash`) as server-only Environment Variables in Vercel Project Settings. **Never** use `NEXT_PUBLIC_GEMINI_API_KEY`.

4. **Deploy & Verify**
   - Click **Deploy** and wait for `next build` to succeed.
   - Open the public `https://...vercel.app` URL in a logged-out/incognito browser.
   - Verify `/api/health` returns `200 OK`, `/api/weather` returns Open-Meteo modelled weather (or honest unavailable state), and the full generate -> approve -> close bridge -> replan -> receipt flow persists across browser reload via IndexedDB.
