# Setup guide (short version)

1. Create a Supabase project: https://supabase.com
2. Run `supabase/schema.sql` in Supabase SQL Editor.
3. Create an admin user under Authentication → Users.
4. Set the admin user's **App Metadata** to `{"role":"admin"}`.
5. Copy the Supabase Project URL and anon/publishable key into `.env`.
6. In PowerShell run:
   ```powershell
   npm install
   .\scripts\download-models.ps1
   Copy-Item .env.example .env
   notepad .env
   npm run dev
   ```
7. Open Admin, sign in, create an event, then upload photos.

Never expose a service-role key in frontend code.

## Google Drive Auto Import (Both upload methods are supported)

The Admin page supports both:
- **Manual Upload:** download the photographer's Drive folder (or ZIP), extract it, then select the images in the existing upload control.
- **Google Drive Import:** paste a Google Drive *folder* URL. The importer copies up to five images per server request and continues page-by-page. It skips files already imported from the same Drive file ID.

### One-time Google Drive setup

1. In [Google Cloud Console](https://console.cloud.google.com/), create/select a project and enable **Google Drive API**.
2. Create a **Service Account** and create a JSON key for it. Keep this JSON private. Do not commit it to GitHub and do not put it in `.env` or frontend code.
3. Give the photographer the Service Account email (it looks like `name@project.iam.gserviceaccount.com`). Ask them to share each event folder with that email as **Viewer**. A normal private folder shared to this account is preferred; public link access is not required.
4. Install the Supabase CLI and sign in/link the project:
   ```powershell
   npm install -g supabase
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   ```
5. Put the downloaded service-account JSON in the project root temporarily, named `google-service-account.json` (this filename is ignored by Git). In PowerShell, set the secret:
   ```powershell
   supabase secrets set GOOGLE_SERVICE_ACCOUNT_JSON="$(Get-Content .\\google-service-account.json -Raw)"
   ```
   Then delete the local key file when finished:
   ```powershell
   Remove-Item .\\google-service-account.json
   ```
6. Deploy the Edge Function:
   ```powershell
   supabase functions deploy drive-import
   ```
7. In Supabase SQL Editor, run the updated `supabase/schema.sql`. If you already ran the old schema, the added column and unique index are included at the end and are safe to run again.
8. Sign in to the website as admin, choose the target event, paste the shared folder URL, and click **Import photos from Drive**.

The Edge Function checks the signed-in user's trusted `app_metadata.role = admin`, reads Drive credentials only from Supabase secrets, and uses the server-side service-role key only inside the function. Never expose either secret in the Vite frontend or GitHub Pages build.

### Import notes

- The importer currently imports image files directly inside the selected folder; it does not recursively scan nested subfolders.
- Supported formats are JPEG, PNG, and WebP, up to 12 MB per image. Other formats and files that cannot be downloaded are skipped.
- Each request handles at most five images to reduce timeout risk. Large folders can take time; keep the browser tab open until the completion message appears.
- The original manual upload remains available and is useful for ZIP downloads, nested folders, or unsupported file types after conversion.
- The Google Service Account needs only Viewer access to the specific event folders. Remove that share when the import is no longer needed.
