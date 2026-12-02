import { RoomServiceClient } from "npm:livekit-server-sdk@2.20.1";
import {
  corsHeaders,
  getAuthenticatedClient,
  getOwnedCampaign,
  isUuid,
  jsonResponse,
  liveKitConfiguration,
  liveKitHttpUrl,
  parseJsonBody,
} from "../_shared/calls.ts";

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const context = await getAuthenticatedClient(request);
    if ("error" in context) return jsonResponse({ error: context.error }, context.status);

    const body = await parseJsonBody(request);
    if (!body || typeof body !== "object"
      || !("campaignId" in body) || !isUuid(body.campaignId)
      || !("memberId" in body) || !isUuid(body.memberId)) {
      return jsonResponse({ error: "A valid campaignId and memberId are required." }, 400);
    }

    const campaign = await getOwnedCampaign(context.client, body.campaignId, context.user.id);
    if (!campaign) return jsonResponse({ error: "Only the campaign master can revoke call access." }, 403);

    const { data: member, error: memberError } = await context.client
      .from("campaign_members")
      .select("user_id")
      .eq("id", body.memberId)
      .eq("campaign_id", body.campaignId)
      .maybeSingle();
    if (memberError) throw memberError;
    if (!member) return jsonResponse({ error: "Campaign membership not found." }, 404);

    const configuration = liveKitConfiguration();
    if (!configuration) return jsonResponse({ revoked: false, callServiceConfigured: false });

    const apiHost = liveKitHttpUrl(configuration.url);
    const roomName = `campaign-${body.campaignId}`;
    const roomService = new RoomServiceClient(
      apiHost,
      configuration.apiKey,
      configuration.apiSecret,
    );
    const rooms = await roomService.listRooms([roomName]);
    if (rooms.length === 0) await roomService.createRoom({ name: roomName, emptyTimeout: 1 });
    try {
      await roomService.removeParticipant(roomName, member.user_id, {
        revokeTokenTs: BigInt(Math.floor(Date.now() / 1000)),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      // LiveKit Cloud revokes the token even when no active participant exists.
      if (!message.toLowerCase().includes("participant does not exist")) throw error;
    }

    if (rooms.length === 0) await roomService.deleteRoom(roomName);
    return jsonResponse({ revoked: true });
  } catch (error) {
    console.error("[revoke-call-member]", error);
    return jsonResponse({ error: "Could not revoke the participant's active call access." }, 500);
  }
});
