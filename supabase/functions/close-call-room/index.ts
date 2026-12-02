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
    if (!body || typeof body !== "object" || !("campaignId" in body) || !isUuid(body.campaignId)) {
      return jsonResponse({ error: "A valid campaignId is required." }, 400);
    }

    const campaign = await getOwnedCampaign(context.client, body.campaignId, context.user.id);
    if (!campaign) return jsonResponse({ error: "Only the campaign master can close its call room." }, 403);

    const configuration = liveKitConfiguration();
    if (!configuration) return jsonResponse({ closed: false, callServiceConfigured: false });

    const apiHost = liveKitHttpUrl(configuration.url);
    const { data: members, error: membersError } = await context.client
      .from("campaign_members")
      .select("user_id")
      .eq("campaign_id", body.campaignId);
    if (membersError) throw membersError;

    const roomName = `campaign-${body.campaignId}`;
    const roomService = new RoomServiceClient(
      apiHost,
      configuration.apiKey,
      configuration.apiSecret,
    );
    const rooms = await roomService.listRooms([roomName]);
    if (rooms.length === 0) await roomService.createRoom({ name: roomName, emptyTimeout: 1 });

    const participants = await roomService.listParticipants(roomName);
    const identities = new Set([
      campaign.owner_id,
      ...(members ?? []).map((member) => member.user_id),
      ...participants.map((participant) => participant.identity),
    ]);
    const failures: string[] = [];

    for (const identity of identities) {
      try {
        await roomService.removeParticipant(roomName, identity, {
          revokeTokenTs: BigInt(Math.floor(Date.now() / 1000)),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        // LiveKit Cloud revokes the token even when no active participant exists.
        if (!message.toLowerCase().includes("participant does not exist")) {
          console.error("[close-call-room] Could not revoke participant", identity, error);
          failures.push(identity);
        }
      }
    }

    if (failures.length > 0) {
      return jsonResponse({
        error: "The call room could not be fully secured. The campaign was not deleted.",
        affectedParticipants: failures,
      }, 502);
    }

    await roomService.deleteRoom(roomName);
    return jsonResponse({ closed: true });
  } catch (error) {
    console.error("[close-call-room]", error);
    return jsonResponse({ error: "Could not securely close the campaign call room." }, 500);
  }
});
