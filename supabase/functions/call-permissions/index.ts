import { RoomServiceClient, TrackSource } from "npm:livekit-server-sdk@2.20.1";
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
      || !("allowScreenShare" in body) || typeof body.allowScreenShare !== "boolean"
      || !("allowAudioShare" in body) || typeof body.allowAudioShare !== "boolean") {
      return jsonResponse({ error: "A campaignId and boolean sharing permissions are required." }, 400);
    }

    const campaign = await getOwnedCampaign(context.client, body.campaignId, context.user.id);
    if (!campaign) return jsonResponse({ error: "Only the campaign master can change call permissions." }, 403);

    const configuration = liveKitConfiguration();
    if (!configuration) return jsonResponse({ error: "LiveKit server credentials are not configured." }, 503);
    const apiHost = liveKitHttpUrl(configuration.url);

    const { data: saved, error: saveError } = await context.client
      .from("campaign_call_permissions")
      .upsert({
        campaign_id: body.campaignId,
        members_can_share_screen: body.allowScreenShare,
        members_can_share_audio: body.allowAudioShare,
        updated_at: new Date().toISOString(),
        updated_by: context.user.id,
      }, { onConflict: "campaign_id" })
      .select("members_can_share_screen, members_can_share_audio")
      .single();
    if (saveError) throw saveError;

    const roomName = `campaign-${body.campaignId}`;
    const roomService = new RoomServiceClient(
      apiHost,
      configuration.apiKey,
      configuration.apiSecret,
    );
    const rooms = await roomService.listRooms([roomName]);
    if (rooms.length > 0) {
      const participants = await roomService.listParticipants(roomName);
      const allowedSources = [TrackSource.MICROPHONE];
      if (saved.members_can_share_screen) allowedSources.push(TrackSource.SCREEN_SHARE);
      if (saved.members_can_share_audio) allowedSources.push(TrackSource.SCREEN_SHARE_AUDIO);
      const failures: string[] = [];

      for (const participant of participants) {
        if (participant.identity === context.user.id) continue;
        let failed = false;
        for (const track of participant.tracks) {
          const deniedScreen = track.source === TrackSource.SCREEN_SHARE && !saved.members_can_share_screen;
          const deniedAudio = track.source === TrackSource.SCREEN_SHARE_AUDIO && !saved.members_can_share_audio;
          if ((deniedScreen || deniedAudio) && track.sid) {
            try {
              await roomService.mutePublishedTrack(roomName, participant.identity, track.sid, true);
            } catch (error) {
              console.error("[call-permissions] Could not mute revoked track", participant.identity, track.sid, error);
              failed = true;
            }
          }
        }
        try {
          await roomService.updateParticipant(roomName, participant.identity, undefined, {
            canPublish: true,
            canPublishData: false,
            canSubscribe: true,
            canPublishSources: allowedSources,
          });
        } catch (error) {
          console.error("[call-permissions] Could not update active participant permissions", participant.identity, error);
          failed = true;
        }
        if (failed) failures.push(participant.identity);
      }

      if (failures.length > 0) {
        return jsonResponse({
          error: "Permissions were saved, but active sharing could not be revoked for every participant.",
          affectedParticipants: failures,
        }, 502);
      }
    }

    return jsonResponse({
      permissions: {
        allowScreenShare: saved.members_can_share_screen,
        allowAudioShare: saved.members_can_share_audio,
      },
    });
  } catch (error) {
    console.error("[call-permissions]", error);
    return jsonResponse({ error: "Could not save or enforce call permissions." }, 500);
  }
});
