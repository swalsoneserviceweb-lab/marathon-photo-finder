import { createClient } from "npm:@supabase/supabase-js@2";
import { putPhoto } from "../_shared/r2.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) return json({ error: "Sign in as admin first." }, 401);
    const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "Please sign in first." }, 401);
    const role = authData.user.app_metadata?.role;
    if (role !== "admin" && role !== "photographer") return json({ error: "Upload permission is required." }, 403);

    const form = await req.formData();
    const eventId = String(form.get("event_id") || "");
    const file = form.get("file");
    if (!eventId || !(file instanceof File)) return json({ error: "event_id and file are required." }, 400);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return json({ error: "Only JPEG, PNG and WebP images are supported." }, 400);
    if (file.size < 1 || file.size > 12 * 1024 * 1024) return json({ error: "Photo must be 12 MB or smaller." }, 400);

    const admin = createClient(url, service);
    const { data: event } = await admin.from("events").select("id").eq("id", eventId).maybeSingle();
    if (!event) return json({ error: "Selected event was not found." }, 404);
    const safeName = file.name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 100) || "race-photo";
    const key = `${eventId}/${crypto.randomUUID()}-${safeName}`;
    await putPhoto(key, new Uint8Array(await file.arrayBuffer()), file.type);
    const { data: row, error: insertError } = await admin.from("photos").insert({
      event_id: eventId, storage_path: key, r2_object_key: key,
      mime_type: file.type, file_size: file.size, backup_status: "complete",
      caption: file.name,
    }).select("id,event_id,storage_path,r2_object_key,mime_type,file_size,caption,created_at").single();
    if (insertError) {
      return json({ error: `Photo uploaded to R2 but database insert failed: ${insertError.message}`, orphaned_key: key }, 500);
    }
    return json({ photo: row });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected R2 upload error." }, 500);
  }
});
