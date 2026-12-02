import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.118.0";

type AuthenticatedClient = SupabaseClient<any, "public", any, any, any>;

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function getAuthenticatedClient(request: Request) {
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return { error: "Authentication required", status: 401 as const };
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    return { error: "Supabase function configuration is incomplete", status: 503 as const };
  }

  const client = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) {
    return { error: "Authentication required", status: 401 as const };
  }

  return { client, user: data.user };
}

export async function getOwnedCampaign(client: AuthenticatedClient, campaignId: string, userId: string) {
  const { data: campaign, error } = await client
    .from("campaigns")
    .select("id, owner_id")
    .eq("id", campaignId)
    .maybeSingle();
  if (error) throw error;
  if (!campaign || campaign.owner_id !== userId) return null;

  const { data: profile, error: profileError } = await client
    .from("profiles")
    .select("is_master")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) throw profileError;
  return profile?.is_master ? campaign : null;
}

export function liveKitConfiguration() {
  const url = Deno.env.get("LIVEKIT_URL");
  const apiKey = Deno.env.get("LIVEKIT_API_KEY");
  const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!url || !apiKey || !apiSecret) return null;
  return { url, apiKey, apiSecret };
}

export function liveKitHttpUrl(value: string) {
  const url = new URL(value);
  if (url.protocol === "wss:") url.protocol = "https:";
  if (url.protocol === "ws:") url.protocol = "http:";
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("LIVEKIT_URL must use HTTPS or WSS.");
  }
  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error("LIVEKIT_URL must use HTTPS or WSS outside localhost.");
  }
  return url.toString().replace(/\/$/, "");
}

export function liveKitWebSocketUrl(value: string) {
  const url = new URL(value);
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol !== "wss:" && url.protocol !== "ws:") {
    throw new Error("LIVEKIT_URL must use HTTPS or WSS.");
  }
  if (url.protocol === "ws:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error("LIVEKIT_URL must use HTTPS or WSS outside localhost.");
  }
  return url.toString().replace(/\/$/, "");
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
