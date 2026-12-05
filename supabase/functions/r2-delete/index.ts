import { createClient } from "npm:@supabase/supabase-js@2";
import { deletePhotoObject } from "../_shared/r2.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) return json({ error: "Sign in as admin first." }, 401);
    const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || authData.user?.app_metadata?.role !== "admin") return json({ error: "Admin permission is required." }, 403);
    const { photo_ids } = await req.json();
    if (!Array.isArray(photo_ids) || !photo_ids.length || photo_ids.length > 100) return json({ error: "photo_ids must contain 1 to 100 IDs." }, 400);
    const admin = createClient(url, service);
    const { data: rows, error: queryError } = await admin.from("photos").select("id,r2_object_key").in("id", photo_ids);
    if (queryError) throw queryError;
    for (const row of rows || []) if (row.r2_object_key) await deletePhotoObject(row.r2_object_key);
    const { error: deleteError } = await admin.from("photos").delete().in("id", (rows || []).map((r: {id:string}) => r.id));
    if (deleteError) throw deleteError;
    return json({ deleted: rows?.length || 0 });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "R2 delete failed." }, 500);
  }
});
