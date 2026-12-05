import { createClient } from "npm:@supabase/supabase-js@2";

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
    const { data: auth, error: authError } = await userClient.auth.getUser();
    if (authError || auth.user?.app_metadata?.role !== "admin") return json({ error: "Admin permission is required." }, 403);

    const admin = createClient(url, service);
    const body = await req.json();
    const action = String(body.action || "list");

    if (action === "list") {
      const { data: profiles, error } = await admin.from("photographers")
        .select("user_id,display_name,email,created_at").order("created_at", { ascending: false });
      if (error) throw error;
      const { data: access, error: accessError } = await admin.from("photographer_event_access").select("photographer_id,event_id");
      if (accessError) throw accessError;
      return json({ photographers: (profiles || []).map((p: any) => ({
        ...p, event_ids: (access || []).filter((a: any) => a.photographer_id === p.user_id).map((a: any) => a.event_id)
      })) });
    }

    if (action === "create") {
      const displayName = String(body.display_name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const eventId = String(body.event_id || "");
      if (!displayName || !email || !eventId || password.length < 8) {
        return json({ error: "Name, email, event and a password of at least 8 characters are required." }, 400);
      }
      const { data: event } = await admin.from("events").select("id").eq("id", eventId).maybeSingle();
      if (!event) return json({ error: "Selected event was not found." }, 404);
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
        app_metadata: { role: "photographer" },
        user_metadata: { display_name: displayName },
      });
      if (createError || !created.user) return json({ error: createError?.message || "Could not create photographer account." }, 400);
      const { error: profileError } = await admin.from("photographers").insert({
        user_id: created.user.id, display_name: displayName, email,
      });
      if (profileError) {
        await admin.auth.admin.deleteUser(created.user.id);
        throw profileError;
      }
      const { error: accessError } = await admin.from("photographer_event_access").insert({
        photographer_id: created.user.id, event_id: eventId,
      });
      if (accessError) {
        await admin.auth.admin.deleteUser(created.user.id);
        throw accessError;
      }
      return json({ success: true, photographer: { user_id: created.user.id, display_name: displayName, email, event_ids: [eventId] } }, 201);
    }

    if (action === "delete") {
      const userId = String(body.user_id || "");
      if (!userId) return json({ error: "user_id is required." }, 400);
      const { data: target } = await admin.from("photographers").select("user_id").eq("user_id", userId).maybeSingle();
      if (!target) return json({ error: "Photographer account was not found." }, 404);
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw error;
      return json({ success: true });
    }

    return json({ error: "Unsupported action." }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected photographer management error." }, 500);
  }
});
