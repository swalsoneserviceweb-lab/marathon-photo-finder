import { createClient } from "npm:@supabase/supabase-js@2";
import { getPhoto } from "../_shared/r2.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, x-client-info" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: cors });
  try {
    const key = new URL(req.url).searchParams.get("key") || "";
    if (!key || key.startsWith("/") || key.split("/").includes("..")) return new Response("Invalid photo key", { status: 400, headers: cors });
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: photo, error } = await admin.from("photos")
      .select("r2_object_key,mime_type,event_id,events!inner(is_published)")
      .eq("r2_object_key", key).maybeSingle();
    if (error || !photo || !photo.events?.is_published) return new Response("Photo not found", { status: 404, headers: cors });
    const object = await getPhoto(key);
    const headers = new Headers(cors);
    headers.set("Content-Type", photo.mime_type || object.ContentType || "application/octet-stream");
    headers.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
    headers.set("X-Content-Type-Options", "nosniff");
    if (object.ContentLength) headers.set("Content-Length", String(object.ContentLength));
    if (req.method === "HEAD") return new Response(null, { headers });
    const bytes = await object.Body?.transformToByteArray();
    if (!bytes) return new Response("Photo object is empty", { status: 404, headers });
    return new Response(bytes, { headers });
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "Photo read failed", { status: 500, headers: cors });
  }
});
