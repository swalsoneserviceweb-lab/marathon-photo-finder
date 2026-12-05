import { createClient } from "npm:@supabase/supabase-js@2";
import { GoogleAuth } from "npm:google-auth-library@9.15.1";
import { putPhoto } from "../_shared/r2.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});

function extractFolderId(value: string): string {
  const match = value.match(/(?:folders\/|[?&]id=)([A-Za-z0-9_-]+)/);
  if (!match) throw new Error("Google Drive folder link is not valid. Copy the folder URL, not a file URL.");
  return match[1];
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Sign in as an admin first." }, 401);

    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return json({ error: "Please sign in again." }, 401);
    const userRole = userData.user.app_metadata?.role;

    const { event_id, folder_url, page_token } = await req.json();
    if (!event_id || !folder_url) return json({ error: "event_id and folder_url are required." }, 400);
    const folderId = extractFolderId(String(folder_url));
    const serviceAccountRaw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON");
    if (!serviceAccountRaw) return json({ error: "Google Drive import is not configured. Add GOOGLE_SERVICE_ACCOUNT_JSON to Supabase Edge Function secrets." }, 500);

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: event, error: eventError } = await admin.from("events").select("id").eq("id", event_id).maybeSingle();
    if (eventError || !event) return json({ error: "Selected event was not found." }, 404);

    if (userRole !== "admin") {
      if (userRole !== "photographer") return json({ error: "Admin or assigned Photographer permission is required." }, 403);
      const { data: access, error: accessError } = await admin.from("photographer_event_access")
        .select("event_id").eq("photographer_id", userData.user.id).eq("event_id", event_id).maybeSingle();
      if (accessError) throw accessError;
      if (!access) return json({ error: "You are not assigned to this event." }, 403);
    }

    const auth = new GoogleAuth({ credentials: JSON.parse(serviceAccountRaw), scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
    const authClient = await auth.getClient();
    const tokenResult = await authClient.getAccessToken();
    const accessToken = typeof tokenResult === "string" ? tokenResult : tokenResult.token;
    if (!accessToken) throw new Error("Could not obtain Google Drive access token.");

    const query = encodeURIComponent(`'${folderId}' in parents and trashed = false and mimeType contains 'image/'`);
    const listUrl = new URL(`https://www.googleapis.com/drive/v3/files?q=${query}&pageSize=10&orderBy=name&fields=nextPageToken,files(id,name,mimeType,size)`);
    if (page_token) listUrl.searchParams.set("pageToken", String(page_token));
    const listResponse = await fetch(listUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
    const listBody = await listResponse.json();
    if (!listResponse.ok) throw new Error(listBody.error?.message || "Google Drive could not list this folder. Check sharing permission.");

    const files = (listBody.files || []).slice(0, 10);
    const ids = files.map((f: { id: string }) => f.id);
    const existing = ids.length ? await admin.from("photos").select("source_drive_file_id").in("source_drive_file_id", ids) : { data: [], error: null };
    if (existing.error) throw existing.error;
    const known = new Set((existing.data || []).map((row: { source_drive_file_id: string }) => row.source_drive_file_id));
    let imported = 0;
    let skipped = 0;
    for (const file of files) {
      if (known.has(file.id)) { skipped++; continue; }
      const mediaResponse = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!mediaResponse.ok) { skipped++; continue; }
      const bytes = new Uint8Array(await mediaResponse.arrayBuffer());
      if (!bytes.length || bytes.length > 12 * 1024 * 1024) { skipped++; continue; }
      const mime = file.mimeType || mediaResponse.headers.get("content-type") || "image/jpeg";
      if (!/^image\/(jpeg|png|webp)$/.test(mime)) { skipped++; continue; }
      const extension = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
      const safeName = String(file.name || "drive-photo").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 100);
      const path = `${event_id}/${crypto.randomUUID()}-${safeName || `photo.${extension}`}`;
      await putPhoto(path, bytes, mime);
      const { error: insertError } = await admin.from("photos").insert({
        event_id, storage_path: path, r2_object_key: path, mime_type: mime,
        file_size: bytes.byteLength, backup_status: "complete",
        caption: file.name || "Google Drive photo", source_drive_file_id: file.id,
      });
      if (insertError) {
        if (insertError.code === "23505") skipped++; else throw insertError;
      } else imported++;
    }
    return json({ imported, skipped, next_page_token: listBody.nextPageToken || null });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected Drive import error." }, 500);
  }
});
