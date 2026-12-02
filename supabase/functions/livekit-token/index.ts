import { AccessToken, TrackSource } from "npm:livekit-server-sdk@2.20.1";
import {
  corsHeaders,
  getAuthenticatedClient,
  isUuid,
  jsonResponse,
  liveKitConfiguration,
  liveKitWebSocketUrl,
  parseJsonBody,
} from "../_shared/calls.ts";

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const context = await getAuthenticatedClient(request);
    if ("error" in context) return jsonResponse({ error: context.error }, context.status);

    const body = await parseJsonBody(request);
    if (!body || typeof body !== "object" || !("campaignId" in body) || !isUuid(body.campaignId)) {
      return jsonResponse({ error: "A valid campaignId is required." }, 400);
    }

    const configuration = liveKitConfiguration();
    if (!configuration) return jsonResponse({ error: "LiveKit is not configured on the server." }, 503);

    const { data: campaign, error: campaignError } = await context.client
      .from("campaigns")
      .select("id, owner_id")
      .eq("id", body.campaignId)
      .maybeSingle();
    if (campaignError) throw campaignError;
    if (!campaign) return jsonResponse({ error: "Campaign access denied." }, 403);

    const { data: profile, error: profileError } = await context.client
      .from("profiles")
      .select("is_master, display_name")
      .eq("id", context.user.id)
      .maybeSingle();
    if (profileError) throw profileError;

    const isMaster = campaign.owner_id === context.user.id && profile?.is_master === true;
    let displayName = "MESTRE";
    if (!isMaster) {
      const { data: member, error: memberError } = await context.client
        .from("campaign_members")
        .select("player_name")
        .eq("campaign_id", body.campaignId)
        .eq("user_id", context.user.id)
        .maybeSingle();
      if (memberError) throw memberError;
      if (!member) return jsonResponse({ error: "An active campaign membership is required." }, 403);
      displayName = member.player_name;
    } else if (profile.display_name?.trim()) {
      displayName = profile.display_name.trim();
    }

    const { data: permissions, error: permissionsError } = await context.client
      .from("campaign_call_permissions")
      .select("members_can_share_screen, members_can_share_audio")
      .eq("campaign_id", body.campaignId)
      .maybeSingle();
    if (permissionsError) throw permissionsError;

    const canShareScreen = isMaster || permissions?.members_can_share_screen === true;
    const canShareAudio = isMaster || permissions?.members_can_share_audio === true;
    const sources = [TrackSource.MICROPHONE];
    if (canShareScreen) sources.push(TrackSource.SCREEN_SHARE);
    if (canShareAudio) sources.push(TrackSource.SCREEN_SHARE_AUDIO);

    const roomName = `campaign-${body.campaignId}`;
    const token = new AccessToken(configuration.apiKey, configuration.apiSecret, {
      identity: context.user.id,
      name: displayName,
      ttl: "15m",
    });
    token.addGrant({
      room: roomName,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishData: false,
      canPublishSources: sources,
    });

    return jsonResponse({
      token: await token.toJwt(),
      serverUrl: liveKitWebSocketUrl(configuration.url),
      permissions: {
        allowScreenShare: canShareScreen,
        allowAudioShare: canShareAudio,
      },
    });
  } catch (error) {
    console.error("[livekit-token]", error);
    return jsonResponse({ error: "Could not authorize this call." }, 500);
  }
});
