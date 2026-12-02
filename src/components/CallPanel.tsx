import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Room,
  RoomEvent,
  Track,
  type LocalTrack,
  type RemoteParticipant,
} from 'livekit-client'
import { getCallPublishingSources, invokeCallFunction } from '../lib/calls'
import type { CallPermissions } from '../lib/calls'
import { supabase } from '../lib/supabase'
import './CallPanel.css'

interface CallPanelProps {
  campaignId: string
  campaignName: string
  userId: string
  identityName: string
  isMaster: boolean
}

interface CallTokenResponse {
  token: string
  serverUrl: string
  permissions: CallPermissions
}

interface ParticipantRow {
  identity: string
  name: string
  speaking: boolean
  microphone: boolean
  screen: boolean
  screenAudio: boolean
  participant: RemoteParticipant
}

const noSharing: CallPermissions = { allowScreenShare: false, allowAudioShare: false }

export function CallPanel({ campaignId, campaignName, userId, identityName, isMaster }: CallPanelProps) {
  const roomRef = useRef<Room | null>(null)
  const localShareTracks = useRef<LocalTrack[]>([])
  const audioContainerRef = useRef<HTMLDivElement>(null)
  const screenContainerRef = useRef<HTMLDivElement>(null)
  const [permissions, setPermissions] = useState<CallPermissions>(noSharing)
  const [connection, setConnection] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting'>('idle')
  const [micEnabled, setMicEnabled] = useState(false)
  const [screenSharing, setScreenSharing] = useState(false)
  const [audioSharing, setAudioSharing] = useState(false)
  const [participants, setParticipants] = useState<ParticipantRow[]>([])
  const [volumes, setVolumes] = useState<Record<string, number>>({})
  const [shareVolumes, setShareVolumes] = useState<Record<string, number>>({})
  const [expandedScreenTrack, setExpandedScreenTrack] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [permissionBusy, setPermissionBusy] = useState(false)
  const [renderRevision, setRenderRevision] = useState(0)

  const refreshParticipants = useCallback((room: Room) => {
    setParticipants(Array.from(room.remoteParticipants.values(), (participant) => ({
      identity: participant.identity,
      name: participant.name || 'TRIPULANTE',
      speaking: participant.isSpeaking,
      microphone: participant.isMicrophoneEnabled,
      screen: participant.isScreenShareEnabled,
      screenAudio: Array.from(participant.trackPublications.values()).some(
        (publication) => publication.source === Track.Source.ScreenShareAudio && publication.isSubscribed,
      ),
      participant,
    })))
    setRenderRevision((revision) => revision + 1)
  }, [])

  const removeScreenTile = useCallback((trackSid: string) => {
    const tiles = screenContainerRef.current?.querySelectorAll<HTMLElement>('.call-screen-tile') ?? []
    for (const tile of tiles) {
      if (tile.dataset.trackSid === trackSid) tile.remove()
    }
    setExpandedScreenTrack((current) => current === trackSid ? null : current)
  }, [])

  const stopLocalSource = useCallback(async (source: Track.Source) => {
    const room = roomRef.current
    if (!room) return
    const publication = room.localParticipant.getTrackPublication(source)
    if (!publication?.track) return
    await room.localParticipant.unpublishTrack(publication.track)
    publication.track.stop()
    localShareTracks.current = localShareTracks.current.filter((track) => track !== publication.track)
  }, [])

  useEffect(() => {
    const tiles = screenContainerRef.current?.querySelectorAll<HTMLElement>('.call-screen-tile') ?? []
    for (const tile of tiles) {
      const expanded = tile.dataset.trackSid === expandedScreenTrack
      tile.classList.toggle('expanded', expanded)
      const button = tile.querySelector<HTMLButtonElement>('.call-screen-expand')
      if (button) {
        button.textContent = expanded ? 'FECHAR AMPLIAÇÃO' : 'EXPANDIR TELA'
        button.setAttribute('aria-label', expanded ? 'Fechar tela ampliada' : 'Expandir tela compartilhada')
      }
    }
  }, [expandedScreenTrack, renderRevision])

  useEffect(() => {
    if (!expandedScreenTrack) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpandedScreenTrack(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [expandedScreenTrack])

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    let receivedRealtimeUpdate = false
    const loadPermissions = async () => {
      const { data, error: loadError } = await client
        .from('campaign_call_permissions')
        .select('members_can_share_screen, members_can_share_audio')
        .eq('campaign_id', campaignId)
        .maybeSingle()
      if (loadError) throw loadError
      if (active && !receivedRealtimeUpdate) {
        setPermissions({
          allowScreenShare: data?.members_can_share_screen ?? false,
          allowAudioShare: data?.members_can_share_audio ?? false,
        })
      }
    }

    void loadPermissions().catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar as permissões da chamada.')
    })
    const channel = client.channel(`call-permissions-${campaignId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'campaign_call_permissions',
        filter: `campaign_id=eq.${campaignId}`,
      }, (payload) => {
        receivedRealtimeUpdate = true
        const values = payload.new as {
          members_can_share_screen?: boolean
          members_can_share_audio?: boolean
        }
        setPermissions({
          allowScreenShare: values.members_can_share_screen ?? false,
          allowAudioShare: values.members_can_share_audio ?? false,
        })
      })
      .subscribe((status) => {
        if (active && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          setError('A sincronização das permissões da chamada falhou. Tentando reconectar.')
        }
      })

    return () => {
      active = false
      void client.removeChannel(channel)
    }
  }, [campaignId])

  useEffect(() => {
    const room = roomRef.current
    if (!room || connection !== 'connected' || isMaster) return
    void (async () => {
      try {
        if (!permissions.allowScreenShare) await stopLocalSource(Track.Source.ScreenShare)
        if (!permissions.allowAudioShare) await stopLocalSource(Track.Source.ScreenShareAudio)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Não foi possível interromper o compartilhamento revogado.')
      }
    })()
  }, [connection, isMaster, permissions, stopLocalSource])

  useEffect(() => {
    const audioContainer = audioContainerRef.current
    const screenContainer = screenContainerRef.current
    return () => {
      const room = roomRef.current
      roomRef.current = null
      localShareTracks.current = []
      for (const track of room?.localParticipant.trackPublications.values() ?? []) {
        track.track?.stop()
      }
      room?.disconnect()
      audioContainer?.replaceChildren()
      screenContainer?.replaceChildren()
    }
  }, [])

  async function connect() {
    if (!supabase) {
      setError('O Supabase não está configurado.')
      return
    }
    setBusy(true)
    setError('')
    setConnection('connecting')
    try {
      const data = await invokeCallFunction<CallTokenResponse>('livekit-token', { campaignId })
      if (!data.token || !data.serverUrl) throw new Error('O serviço de chamadas retornou uma credencial inválida.')

      const room = new Room({ adaptiveStream: true, dynacast: true })
      roomRef.current = room
      room
        .on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
          if (track.kind === Track.Kind.Audio) {
            const element = track.attach()
            if (element instanceof HTMLAudioElement) {
              element.autoplay = true
              audioContainerRef.current?.append(element)
            }
          } else if (track.source === Track.Source.ScreenShare) {
            const existingTiles = screenContainerRef.current?.querySelectorAll<HTMLElement>('.call-screen-tile') ?? []
            for (const existingTile of existingTiles) {
              if (existingTile.dataset.trackSid === publication.trackSid) existingTile.remove()
            }
            const element = track.attach()
            if (element instanceof HTMLVideoElement) {
              const tile = document.createElement('article')
              const label = document.createElement('p')
              const expandButton = document.createElement('button')
              label.className = 'call-screen-label'
              label.textContent = participant.name || 'TRIPULANTE'
              expandButton.type = 'button'
              expandButton.className = 'call-screen-expand'
              expandButton.textContent = 'EXPANDIR TELA'
              expandButton.setAttribute('aria-label', 'Expandir tela compartilhada')
              expandButton.addEventListener('click', () => {
                setExpandedScreenTrack((current) => current === publication.trackSid ? null : publication.trackSid)
              })
              element.autoplay = true
              element.playsInline = true
              element.className = 'call-screen-video'
              tile.className = 'call-screen-tile'
              tile.dataset.trackSid = publication.trackSid
              tile.dataset.participantIdentity = participant.identity
              tile.append(label, expandButton, element)
              screenContainerRef.current?.append(tile)
            }
          }
          refreshParticipants(room)
        })
        .on(RoomEvent.TrackUnsubscribed, (track, publication) => {
          if (publication.source === Track.Source.ScreenShare) removeScreenTile(publication.trackSid)
          for (const element of track.detach()) {
            element.remove()
          }
          refreshParticipants(room)
        })
        .on(RoomEvent.ParticipantConnected, () => refreshParticipants(room))
        .on(RoomEvent.ParticipantDisconnected, (participant) => {
          const tiles = screenContainerRef.current?.querySelectorAll<HTMLElement>('.call-screen-tile') ?? []
          for (const tile of tiles) {
            if (tile.dataset.participantIdentity === participant.identity) tile.remove()
          }
          setExpandedScreenTrack(null)
          refreshParticipants(room)
        })
        .on(RoomEvent.TrackPublished, () => refreshParticipants(room))
        .on(RoomEvent.TrackUnpublished, (publication) => {
          if (publication.source === Track.Source.ScreenShare) removeScreenTile(publication.trackSid)
          refreshParticipants(room)
        })
        .on(RoomEvent.ActiveSpeakersChanged, () => refreshParticipants(room))
        .on(RoomEvent.LocalTrackPublished, () => {
          setMicEnabled(room.localParticipant.isMicrophoneEnabled)
          setScreenSharing(room.localParticipant.isScreenShareEnabled)
          setAudioSharing(Array.from(room.localParticipant.trackPublications.values()).some(
            (publication) => publication.source === Track.Source.ScreenShareAudio,
          ))
        })
        .on(RoomEvent.LocalTrackUnpublished, () => {
          setMicEnabled(room.localParticipant.isMicrophoneEnabled)
          setScreenSharing(room.localParticipant.isScreenShareEnabled)
          setAudioSharing(Array.from(room.localParticipant.trackPublications.values()).some(
            (publication) => publication.source === Track.Source.ScreenShareAudio,
          ))
        })
        .on(RoomEvent.Reconnecting, () => setConnection('reconnecting'))
        .on(RoomEvent.Reconnected, () => setConnection('connected'))
        .on(RoomEvent.Disconnected, () => {
          setConnection('idle')
          setMicEnabled(false)
          setScreenSharing(false)
          setAudioSharing(false)
          setParticipants([])
          setExpandedScreenTrack(null)
          localShareTracks.current = []
          roomRef.current = null
          audioContainerRef.current?.replaceChildren()
          screenContainerRef.current?.replaceChildren()
        })

      await room.connect(data.serverUrl, data.token)
      setPermissions(data.permissions)
      setConnection('connected')
      refreshParticipants(room)
    } catch (cause) {
      roomRef.current?.disconnect()
      roomRef.current = null
      setConnection('idle')
      setError(cause instanceof Error ? cause.message : 'Não foi possível conectar à chamada.')
    } finally {
      setBusy(false)
    }
  }

  async function disconnect() {
    setBusy(true)
    setError('')
    try {
      const room = roomRef.current
      if (room) await room.localParticipant.setMicrophoneEnabled(false)
      room?.disconnect()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível encerrar a chamada corretamente.')
    } finally {
      roomRef.current = null
      localShareTracks.current = []
      setConnection('idle')
      setMicEnabled(false)
      setScreenSharing(false)
      setAudioSharing(false)
      setParticipants([])
      setExpandedScreenTrack(null)
      audioContainerRef.current?.replaceChildren()
      screenContainerRef.current?.replaceChildren()
      setBusy(false)
    }
  }

  async function toggleMicrophone() {
    const room = roomRef.current
    if (!room) return
    setError('')
    try {
      const enabled = !room.localParticipant.isMicrophoneEnabled
      await room.localParticipant.setMicrophoneEnabled(enabled)
      setMicEnabled(enabled)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível alterar o microfone.')
    }
  }

  async function toggleScreenShare() {
    const room = roomRef.current
    if (!room || !canShareScreen || screenSharing) return
    await startSharing(true, canShareAudio)
  }

  async function toggleAudioShare() {
    const room = roomRef.current
    if (!room || !canShareAudio || audioSharing) return
    await startSharing(false, true)
  }

  async function startSharing(includeScreen: boolean, includeAudio: boolean) {
    const room = roomRef.current
    if (!room) return
    setError('')
    const created: LocalTrack[] = []
    try {
      const tracks = await room.localParticipant.createScreenTracks({
        video: true,
        audio: includeAudio,
        systemAudio: includeAudio ? 'include' : 'exclude',
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
        contentHint: 'detail',
      })
      created.push(...tracks)
      const videoTrack = tracks.find((track) => track.kind === Track.Kind.Video)
      const audioTrack = tracks.find((track) => track.kind === Track.Kind.Audio)
      if (videoTrack && includeScreen) {
        await room.localParticipant.publishTrack(videoTrack, { source: Track.Source.ScreenShare })
        localShareTracks.current.push(videoTrack)
      } else {
        videoTrack?.stop()
      }
      if (audioTrack && includeAudio) {
        await room.localParticipant.publishTrack(audioTrack, { source: Track.Source.ScreenShareAudio })
        localShareTracks.current.push(audioTrack)
      } else {
        audioTrack?.stop()
      }
      setScreenSharing(Boolean(videoTrack && includeScreen))
      setAudioSharing(Boolean(audioTrack && includeAudio))
      if (includeAudio && !audioTrack) {
        setError('O navegador não forneceu uma faixa de áudio. Tente compartilhar uma aba compatível ou confira o suporte do dispositivo.')
      }
    } catch (cause) {
      for (const track of created) {
        if (localShareTracks.current.includes(track)) {
          try {
            await room.localParticipant.unpublishTrack(track)
          } catch (cleanupError) {
            console.error('[CHAMADA.SYS] Falha ao cancelar uma faixa de compartilhamento após erro.', cleanupError)
          }
          localShareTracks.current = localShareTracks.current.filter((current) => current !== track)
        }
        track.stop()
      }
      setError(cause instanceof Error ? cause.message : 'Não foi possível iniciar o compartilhamento de tela/áudio.')
    }
  }

  async function stopScreenShare() {
    try {
      await stopLocalSource(Track.Source.ScreenShare)
      await stopLocalSource(Track.Source.ScreenShareAudio)
      setScreenSharing(false)
      setAudioSharing(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível encerrar o compartilhamento.')
    }
  }

  async function updatePermissions(next: CallPermissions) {
    if (!supabase) return
    setPermissionBusy(true)
    setError('')
    try {
      await invokeCallFunction<{ permissions: CallPermissions }>('call-permissions', {
        campaignId,
        allowScreenShare: next.allowScreenShare,
        allowAudioShare: next.allowAudioShare,
      })
      setPermissions(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível salvar as permissões.')
    } finally {
      setPermissionBusy(false)
    }
  }

  function updateVoiceVolume(identity: string, value: number, participant: RemoteParticipant) {
    const volume = value / 100
    participant.setVolume(volume, Track.Source.Microphone)
    setVolumes((current) => ({ ...current, [identity]: volume }))
  }

  function updateShareVolume(identity: string, value: number, participant: RemoteParticipant) {
    const volume = value / 100
    participant.setVolume(volume, Track.Source.ScreenShareAudio)
    setShareVolumes((current) => ({ ...current, [identity]: volume }))
  }

  const allowedPublishingSources = getCallPublishingSources(isMaster, permissions)
  const canShareScreen = allowedPublishingSources.includes('screen_share')
  const canShareAudio = allowedPublishingSources.includes('screen_share_audio')

  return <section className="call-panel" aria-label="CHAMADA.SYS">
    <header className="call-heading">
      <div>
        <p className="eyebrow">CHAMADA.SYS // CANAL PRIVADO DA OPERAÇÃO</p>
        <h1>Comunicação de voz</h1>
        <p>Uma sala de áudio isolada para <strong>{campaignName}</strong>. Câmera desativada.</p>
      </div>
      <span className={`call-connection ${connection}`} role="status">
        <i />{connection === 'connected' ? 'CONECTADO' : connection === 'connecting' ? 'CONECTANDO' : connection === 'reconnecting' ? 'RECONECTANDO' : 'DESLIGADO'}
      </span>
    </header>

    {error && <p className="call-error" role="alert">{error}</p>}

    <section className="call-controls" aria-label="Controles da chamada">
      {connection === 'idle'
        ? <button className="primary-button" type="button" disabled={busy} onClick={() => void connect()}>{busy ? 'CONECTANDO…' : 'ENTRAR NA CHAMADA'}</button>
        : <>
          <button className={`secondary-button ${micEnabled ? 'call-control-active' : ''}`} type="button" onClick={() => void toggleMicrophone()}>{micEnabled ? 'DESLIGAR MICROFONE' : 'LIGAR MICROFONE'}</button>
          {canShareScreen && <button className="secondary-button" type="button" disabled={screenSharing || connection !== 'connected'} onClick={() => void toggleScreenShare()}>{screenSharing ? 'TELA COMPARTILHADA' : 'COMPARTILHAR TELA'}</button>}
          {canShareAudio && <button className="secondary-button" type="button" disabled={audioSharing || connection !== 'connected'} onClick={() => void toggleAudioShare()}>{audioSharing ? 'ÁUDIO COMPARTILHADO' : 'COMPARTILHAR ÁUDIO DO SISTEMA'}</button>}
          {(screenSharing || audioSharing) && <button className="secondary-button" type="button" onClick={() => void stopScreenShare()}>PARAR COMPARTILHAMENTO</button>}
          <button className="danger-button" type="button" disabled={busy} onClick={() => void disconnect()}>SAIR DA CHAMADA</button>
        </>}
    </section>

    <p className="call-identity">IDENTIDADE // {identityName} · {userId.slice(0, 8).toUpperCase()}</p>

    {isMaster && <section className="call-permission-panel">
      <p className="eyebrow">CONTROLE DO MESTRE // TRANSMISSÃO DA TRIPULAÇÃO</p>
      <label><input type="checkbox" checked={permissions.allowScreenShare} disabled={permissionBusy} onChange={(event) => void updatePermissions({ ...permissions, allowScreenShare: event.currentTarget.checked })} /> Permitir compartilhamento de tela</label>
      <label><input type="checkbox" checked={permissions.allowAudioShare} disabled={permissionBusy} onChange={(event) => void updatePermissions({ ...permissions, allowAudioShare: event.currentTarget.checked })} /> Permitir compartilhamento de áudio do sistema</label>
      <p>Ao revogar uma permissão, o servidor interrompe as transmissões ativas e atualiza os privilégios da sala.</p>
    </section>}

    <section className="call-participants">
      <div className="call-section-heading"><p className="eyebrow">TRIPULAÇÃO CONECTADA</p><span>{connection === 'connected' ? participants.length + 1 : 0} NA SALA</span></div>
      {connection !== 'connected'
        ? <p className="call-empty">Entre no canal para ver a tripulação conectada.</p>
        : <div className="call-participant-list">
          <article className="call-participant-row call-participant-self">
            <span className="call-avatar">{identityName.slice(0, 1).toUpperCase()}</span>
            <div className="call-participant-details"><strong>{identityName} (você)</strong><small>{isMaster ? 'COMANDO' : 'TRIPULAÇÃO'} · MICROFONE {micEnabled ? 'ATIVO' : 'DESLIGADO'}</small></div>
            <span className={micEnabled ? 'call-mic-state active' : 'call-mic-state'}>{micEnabled ? 'MIC ON' : 'MIC OFF'}</span>
            {(screenSharing || audioSharing) && <span className="call-share-state">{screenSharing ? 'TELA' : ''}{screenSharing && audioSharing ? ' + ' : ''}{audioSharing ? 'ÁUDIO' : ''}</span>}
          </article>
          {participants.flatMap((participant) => [
            <article className="call-participant-row" key={participant.identity}>
              <span className="call-avatar">{participant.name.slice(0, 1).toUpperCase()}</span>
              <div className="call-participant-details"><strong>{participant.name}</strong><small>{participant.speaking ? 'FALANDO' : participant.microphone ? 'MICROFONE ATIVO' : 'MICROFONE DESLIGADO'}{participant.screen ? ' · COMPARTILHANDO TELA' : ''}</small></div>
              <label className="call-volume"><span>VOZ</span><input aria-label={`Volume da voz de ${participant.name}`} type="range" min="0" max="100" value={Math.round((volumes[participant.identity] ?? 1) * 100)} onChange={(event) => updateVoiceVolume(participant.identity, Number(event.currentTarget.value), participant.participant)} /></label>
            </article>,
            ...(participant.screenAudio ? [<article className="call-participant-row call-share-participant" key={`${participant.identity}-screen-audio`}>
              <span className="call-avatar">C</span>
              <div className="call-participant-details"><strong>COMPARTILHAMENTO</strong><small>ÁUDIO DA TELA · {participant.name}</small></div>
              <label className="call-volume"><span>ÁUDIO</span><input aria-label={`Volume do compartilhamento de ${participant.name}`} type="range" min="0" max="100" value={Math.round((shareVolumes[participant.identity] ?? 1) * 100)} onChange={(event) => updateShareVolume(participant.identity, Number(event.currentTarget.value), participant.participant)} /></label>
            </article>] : []),
          ])}
        </div>}
    </section>
    <div ref={screenContainerRef} className="call-screen-tiles" aria-label="Telas compartilhadas" />
    <div ref={audioContainerRef} className="call-audio-output" aria-label="Áudio dos participantes" />
    <span className="visually-hidden" aria-live="polite">{renderRevision ? `${participants.length} participantes remotos` : ''}</span>
    <p className="call-footnote">Microfone e captura de tela exigem permissão do navegador. O áudio da tela depende do navegador e da fonte escolhida; em celulares, a captura pode não estar disponível.</p>
  </section>
}
