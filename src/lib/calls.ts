import { supabase } from './supabase'

export interface CallPermissions {
  allowScreenShare: boolean
  allowAudioShare: boolean
}

type CallFunctionName = 'livekit-token' | 'call-permissions' | 'revoke-call-member' | 'close-call-room'

export async function invokeCallFunction<T>(name: CallFunctionName, body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('O Supabase não está configurado.')
  const { data, error } = await supabase.functions.invoke<T>(name, { body })
  if (error) {
    if (error.context instanceof Response) {
      const responseBody: unknown = await error.context.clone().json().catch(() => null)
      if (responseBody && typeof responseBody === 'object' && 'error' in responseBody
        && typeof responseBody.error === 'string') {
        throw new Error(responseBody.error)
      }
    }
    throw error
  }
  if (data === null) throw new Error(`A função ${name} não retornou dados.`)
  return data
}

export function getCallPublishingSources(isMaster: boolean, permissions: CallPermissions): string[] {
  return [
    'microphone',
    ...(isMaster || permissions.allowScreenShare ? ['screen_share'] : []),
    ...(isMaster || permissions.allowAudioShare ? ['screen_share_audio'] : []),
  ]
}

export async function revokeCallMember(campaignId: string, memberId: string): Promise<void> {
  await invokeCallFunction<{ revoked: boolean }>('revoke-call-member', { campaignId, memberId })
}

export async function closeCallRoom(campaignId: string): Promise<void> {
  await invokeCallFunction<{ closed: boolean }>('close-call-room', { campaignId })
}
