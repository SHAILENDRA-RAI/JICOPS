import { createClient } from "jsr:@supabase/supabase-js@2.49.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const CONFIRMATION = "DELETE MY JICOPS ACCOUNT";

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const authorization = request.headers.get("Authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return jsonResponse({ error: "You must be signed in to delete your account." }, 401);

  let payload: { confirmation?: string };
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "A valid JSON confirmation is required." }, 400);
  }

  if (payload.confirmation !== CONFIRMATION) {
    return jsonResponse({ error: "The confirmation phrase did not match." }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("delete-account is missing Supabase service environment variables.");
    return jsonResponse({ error: "Account deletion is not configured on the server." }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: authData, error: authError } = await admin.auth.getUser(token);
  const user = authData.user;
  if (authError || !user) {
    return jsonResponse({ error: "Your session is invalid or expired. Sign in again and retry." }, 401);
  }

  // Delete all profile-photo objects before database cleanup. The bucket is
  // private; using the service client avoids relying on the user's RLS policies.
  const { data: photoObjects, error: listError } = await admin.storage
    .from("profile-photos")
    .list(user.id, { limit: 1000 });

  if (listError) {
    console.error("Could not list profile photos for deletion:", listError.message);
    return jsonResponse({ error: "Could not remove your profile photo files. No account was deleted." }, 500);
  }

  const photoPaths = (photoObjects ?? [])
    .filter((object) => object.name && object.id)
    .map((object) => `${user.id}/${object.name}`);

  if (photoPaths.length > 0) {
    const { error: removeError } = await admin.storage.from("profile-photos").remove(photoPaths);
    if (removeError) {
      console.error("Could not remove profile photos:", removeError.message);
      return jsonResponse({ error: "Could not remove your profile photo files. No account was deleted." }, 500);
    }
  }

  // The SQL function is service-role-only. It preserves shared crew records
  // where possible and removes the departing member's personal relationships.
  const { error: cleanupError } = await admin.rpc("prepare_jicops_account_deletion", {
    p_profile_id: user.id,
  });
  if (cleanupError) {
    console.error("Account cleanup failed:", cleanupError.message);
    return jsonResponse({ error: `Account cleanup failed: ${cleanupError.message}` }, 500);
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) {
    console.error("Auth user deletion failed:", deleteError.message);
    return jsonResponse({ error: "Your data cleanup was prepared, but Supabase could not delete the sign-in account. Contact JICOPS support." }, 500);
  }

  return jsonResponse({ success: true });
});
