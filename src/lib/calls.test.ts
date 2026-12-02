import { describe, expect, it } from 'vitest'
import { getCallPublishingSources } from './calls'

describe('getCallPublishingSources', () => {
  it('limits crew members to microphone unless the master grants sharing permissions', () => {
    expect(getCallPublishingSources(false, {
      allowScreenShare: false,
      allowAudioShare: false,
    })).toEqual(['microphone'])

    expect(getCallPublishingSources(false, {
      allowScreenShare: true,
      allowAudioShare: false,
    })).toEqual(['microphone', 'screen_share'])

    expect(getCallPublishingSources(false, {
      allowScreenShare: false,
      allowAudioShare: true,
    })).toEqual(['microphone', 'screen_share_audio'])
  })

  it('allows the master to share audio and screen regardless of crew permissions', () => {
    expect(getCallPublishingSources(true, {
      allowScreenShare: false,
      allowAudioShare: false,
    })).toEqual(['microphone', 'screen_share', 'screen_share_audio'])
  })
})
