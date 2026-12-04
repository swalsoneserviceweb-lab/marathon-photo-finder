# StrideSnap — Marathon Photo Finder

A multi-event marathon photo finder starter project. Public visitors choose an event, upload a selfie, and search event photos. Face detection and matching run in the visitor's browser; selfie files and face descriptors are not uploaded or persisted.

## Features

- Public event selector for multiple marathon events
- Selfie upload with explicit self/permission confirmation
- In-browser face descriptor comparison against photos in the selected event
- Candidate results with preview and download links
- Supabase-backed event and photo metadata
- Admin email/password sign-in, event creation, photo upload and deletion
- Responsive layout for desktop and mobile
- GitHub Pages-compatible Vite build

## Important limitations

- This is a starter implementation, not a verified production service.
- Face matching can miss people or return false matches, especially with motion blur, distance, masks, sunglasses, side profiles, low light, or small faces. Users must visually verify results.
- Browser-side search downloads and processes event images in the browser. Searching thousands of full-resolution images can be slow and consume substantial bandwidth. Start with smaller event albums and optimized images (e.g. 1200–1800 px long edge, JPEG/WebP).
- Public photo URLs mean anyone who knows a photo URL may view it. Only upload event photos for which the organizer has appropriate publication permission. For restricted galleries, change storage to private and implement signed URLs.
- The app does not persist selfie images or face descriptors. Search processing occurs in the visitor's browser memory.
- A public site should include event terms, photo takedown/contact process, retention rules, and local privacy-law review before real-world use. Face templates are sensitive biometric information in many jurisdictions.
- Supabase Free is suitable for testing/small pilots, not a guarantee of unlimited free production use. Check current quotas and inactivity pause behavior.

## Requirements

- Node.js 20+ recommended
- A Supabase project
- GitHub account

## Quick start (Windows PowerShell)

```powershell
# 1. Extract the ZIP, then enter the project directory
cd .\marathon-photo-finder

# 2. Install packages
npm install

# 3. Download face model files (one-time)
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\download-models.ps1

# 4. Create local environment file
Copy-Item .env.example .env

# 5. Edit .env and add your Supabase URL and anon/publishable key
notepad .env

# 6. Start local development server
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`).

## Supabase setup

1. Create a project at https://supabase.com.
2. Open **SQL Editor**, paste `supabase/schema.sql`, and run it.
3. In **Authentication → Users**, create an admin user with email and password.
4. Open that user's details and set **App Metadata** to:
   ```json
   { "role": "admin" }
   ```
   Do not put the role in user-editable metadata. The SQL policies check trusted `app_metadata`.
5. Open **Project Settings → API** and copy the Project URL and anon/publishable key.
6. Put those values in `.env`:
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_OR_PUBLISHABLE_KEY
   ```
7. Restart `npm run dev`.
8. Open **Admin** in the site, sign in, create an event, select it, and upload race photos.

Never put a Supabase `service_role` key in `.env` or browser code. Only the anon/publishable key belongs in this frontend.

## Build

```powershell
npm run build
npm run preview
```

## Deploy to GitHub Pages

1. Create a **public** GitHub repository, e.g. `marathon-photo-finder`.
2. Push the project source to the repository.
3. In the repository, open **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. In **Settings → Pages**, set source to **GitHub Actions**.
5. Add the workflow below as `.github/workflows/deploy.yml` (create folders if needed).
6. Push to `main`. GitHub Actions builds and publishes the site.

Note: GitHub Pages is intended for project/personal sites and has restrictions on sites primarily operating as commercial SaaS. For a public commercial marathon-photo service, keep the source on GitHub but deploy the frontend to a suitable host such as Vercel or Cloudflare Pages after checking its current free-tier terms.

For a project repository, Vite's `base: './'` supports the `/repository-name/` path.

### GitHub Actions workflow

```yaml
name: Deploy StrideSnap
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: true
jobs:
  build:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: npm run build
        env:
          VITE_SUPABASE_URL: ${{ secrets.VITE_SUPABASE_URL }}
          VITE_SUPABASE_ANON_KEY: ${{ secrets.VITE_SUPABASE_ANON_KEY }}
      - uses: actions/upload-pages-artifact@v3
        with:
          path: ./dist
      - id: deployment
        uses: actions/deploy-pages@v4
```

## License

Starter code: MIT. Third-party packages and model weights retain their own licenses; review them before redistribution.

## Photographer Google Drive links

The Admin Dashboard offers **both** manual upload and Google Drive Auto Import. For manual upload, download the photographer's folder/ZIP, extract it, and select the images. For automatic import, configure the Supabase Edge Function and Google Service Account using the steps in [SETUP.md](./SETUP.md#google-drive-auto-import-both-upload-methods-are-supported). Share each photographer folder with the Service Account email as Viewer, then paste its folder URL in Admin. Drive credentials stay in Supabase secrets, not the public frontend.


## Deployment status

This repository publishes the production site from the Vite `dist` build using the GitHub Actions workflow in `.github/workflows/deploy.yml`. In **Settings → Pages**, the deployment source must be **GitHub Actions**.
