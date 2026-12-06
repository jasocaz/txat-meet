'use client';

import React from 'react';
import { decodePassphrase } from '@/lib/client-utils';
import { DebugMode } from '@/lib/Debug';
import { KeyboardShortcuts } from '@/lib/KeyboardShortcuts';
import { RecordingIndicator } from '@/lib/RecordingIndicator';
import { SettingsMenu } from '@/lib/SettingsMenu';
import { ConnectionDetails } from '@/lib/types';
import {
  formatChatMessageLinks,
  LocalUserChoices,
  PreJoin,
  RoomContext,
  VideoConference,
  useParticipants,
  useTracks,
  useConnectionState,
} from '@livekit/components-react';
import {
  ExternalE2EEKeyProvider,
  Track,
  RoomOptions,
  VideoCodec,
  VideoPresets,
  Room,
  DeviceUnsupportedError,
  RoomConnectOptions,
  RoomEvent,
  TrackPublishDefaults,
  VideoCaptureOptions,
} from 'livekit-client';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { useSetupE2EE } from '@/lib/useSetupE2EE';
import { useLowCPUOptimizer } from '@/lib/usePerfomanceOptimiser';
import { appendCaption, type CaptionTurn } from '@/lib/captionTurns';
import { startRecoverableCaptions } from '@/lib/liveCaptionRecovery';
import { captionLanguages } from '@/lib/captionLanguages';
import {
  createCaptionEchoBroadcaster,
  languageShortName,
  useSelfEchoTurns,
  type CaptionEchoPacket,
  type SelfEchoTurn,
} from '@/lib/captionEcho';
import { LivingGlassStage } from '@/components/living-glass/LivingGlassStage';

const CONN_DETAILS_ENDPOINT =
  process.env.NEXT_PUBLIC_CONN_DETAILS_ENDPOINT ?? '/api/connection-details';
const SHOW_SETTINGS_MENU = process.env.NEXT_PUBLIC_SHOW_SETTINGS_MENU == 'true';
export function PageClientImpl(props: {
  roomName: string;
  region?: string;
  hq: boolean;
  codec: VideoCodec;
}) {
  const [preJoinChoices, setPreJoinChoices] = React.useState<LocalUserChoices | undefined>(
    undefined,
  );
  const preJoinDefaults = React.useMemo(() => {
    return {
      username: '',
      videoEnabled: true,
      audioEnabled: true,
    };
  }, []);
  const [connectionDetails, setConnectionDetails] = React.useState<ConnectionDetails | undefined>(
    undefined,
  );

  const handlePreJoinSubmit = React.useCallback(async (values: LocalUserChoices) => {
    setPreJoinChoices(values);
    const url = new URL(CONN_DETAILS_ENDPOINT, window.location.origin);
    url.searchParams.append('roomName', props.roomName);
    url.searchParams.append('participantName', values.username);
    // Pass through target language chosen on pre-join if available
    const targetSelect = document.getElementById('target-lang-prejoin') as HTMLSelectElement | null;
    const target = targetSelect?.value;
    if (target) {
      (window as any).__txat_target_lang = target;
      try { localStorage.setItem('txat_target_lang', target); } catch {}
    }
    url.searchParams.set('captions', new URLSearchParams(window.location.search).get('captions') === '1' ? '1' : '0');
    if (props.region) {
      url.searchParams.append('region', props.region);
    }
    const connectionDetailsResp = await fetch(url.toString());
    const connectionDetailsData = await connectionDetailsResp.json();
    setConnectionDetails(connectionDetailsData);
  }, []);
  const handlePreJoinError = React.useCallback((e: any) => console.error(e), []);

  return (
    <main data-lk-theme="default" style={{ height: '100%' }}>
      {connectionDetails === undefined || preJoinChoices === undefined ? (
        <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
            {/* Header logo to match home page */}
            <div className="header" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <h1
                aria-label="Txat"
                style={{
                  fontFamily: 'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial',
                  fontWeight: 600,
                  fontSize: '2rem',
                  letterSpacing: '0.02em',
                  color: '#ff6b5f',
                  margin: 0,
                }}
              >
                Txat
              </h1>
              <span
                style={{
                  fontSize: 11,
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  padding: '3px 10px',
                  borderRadius: 999,
                  background: 'rgba(255, 107, 95, 0.14)',
                  border: '1px solid rgba(255, 107, 95, 0.36)',
                  color: '#ff9d94',
                }}
              >
                Living Glass Preview
              </span>
            </div>
            <PreJoin
              defaults={preJoinDefaults}
              onSubmit={handlePreJoinSubmit}
              onError={handlePreJoinError}
            />
            {/* Language selector moved from home to pre-join */}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label htmlFor="target-lang-prejoin">Your language (read in)</label>
              <select id="target-lang-prejoin" defaultValue={(typeof window !== 'undefined' ? ((window as any).__txat_target_lang || new URLSearchParams(window.location.search).get('target') || (typeof localStorage !== 'undefined' ? localStorage.getItem('txat_target_lang') : null)) : null) ?? 'en'} style={{ padding: '4px 8px' }}>
                {captionLanguages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </select>
            </div>
          </div>
        </div>
      ) : (
        <VideoConferenceComponent
          connectionDetails={connectionDetails}
          userChoices={preJoinChoices}
          options={{ codec: props.codec, hq: props.hq }}
          roomName={props.roomName}
        />
      )}
    </main>
  );
}

function VideoConferenceComponent(props: {
  userChoices: LocalUserChoices;
  connectionDetails: ConnectionDetails;
  options: {
    hq: boolean;
    codec: VideoCodec;
  };
  roomName: string;
}) {
  const keyProvider = new ExternalE2EEKeyProvider();
  const { worker, e2eePassphrase } = useSetupE2EE();
  const e2eeEnabled = !!(e2eePassphrase && worker);

  const [e2eeSetupComplete, setE2eeSetupComplete] = React.useState(false);

  const roomOptions = React.useMemo((): RoomOptions => {
    let videoCodec: VideoCodec | undefined = props.options.codec ? props.options.codec : 'vp9';
    if (e2eeEnabled && (videoCodec === 'av1' || videoCodec === 'vp9')) {
      videoCodec = undefined;
    }
    const videoCaptureDefaults: VideoCaptureOptions = {
      deviceId: props.userChoices.videoDeviceId ?? undefined,
      resolution: props.options.hq ? VideoPresets.h2160 : VideoPresets.h720,
    };
    const publishDefaults: TrackPublishDefaults = {
      dtx: false,
      videoSimulcastLayers: props.options.hq
        ? [VideoPresets.h1080, VideoPresets.h720]
        : [VideoPresets.h540, VideoPresets.h216],
      red: !e2eeEnabled,
      videoCodec,
    };
    return {
      videoCaptureDefaults: videoCaptureDefaults,
      publishDefaults: publishDefaults,
      audioCaptureDefaults: {
        deviceId: props.userChoices.audioDeviceId ?? undefined,
      },
      adaptiveStream: true,
      dynacast: true,
      e2ee: keyProvider && worker && e2eeEnabled ? { keyProvider, worker } : undefined,
    };
  }, [props.userChoices, props.options.hq, props.options.codec]);

  const room = React.useMemo(() => new Room(roomOptions), []);

  // Expose room globally for debugging regardless of connection state
  React.useEffect(() => {
    try { (globalThis as any).__txat_room = room; } catch {}
  }, [room]);

  React.useEffect(() => {
    if (e2eeEnabled) {
      keyProvider
        .setKey(decodePassphrase(e2eePassphrase))
        .then(() => {
          room.setE2EEEnabled(true).catch((e) => {
            if (e instanceof DeviceUnsupportedError) {
              alert(
                `You're trying to join an encrypted meeting, but your browser does not support it. Please update it to the latest version and try again.`,
              );
              console.error(e);
            } else {
              throw e;
            }
          });
        })
        .then(() => setE2eeSetupComplete(true));
    } else {
      setE2eeSetupComplete(true);
    }
  }, [e2eeEnabled, room, e2eePassphrase]);

  const connectOptions = React.useMemo((): RoomConnectOptions => {
    return {
      autoSubscribe: true,
    };
  }, []);

  React.useEffect(() => {
    room.on(RoomEvent.Disconnected, handleOnLeave);
    room.on(RoomEvent.EncryptionError, handleEncryptionError);
    room.on(RoomEvent.MediaDevicesError, handleError);

    if (e2eeSetupComplete) {
      room
        .connect(
          props.connectionDetails.serverUrl,
          props.connectionDetails.participantToken,
          connectOptions,
        )
        .then(() => {
          try { (globalThis as any).__txat_room = room; } catch {}
        })
        .catch((error) => {
          handleError(error);
        });
      if (props.userChoices.videoEnabled) {
        room.localParticipant.setCameraEnabled(true).catch((error) => {
          handleError(error);
        });
      }
      if (props.userChoices.audioEnabled) {
        room.localParticipant.setMicrophoneEnabled(true).catch((error) => {
          handleError(error);
        });
      }

    }
    return () => {
      room.off(RoomEvent.Disconnected, handleOnLeave);
      room.off(RoomEvent.EncryptionError, handleEncryptionError);
      room.off(RoomEvent.MediaDevicesError, handleError);
    };
  }, [e2eeSetupComplete, room, props.connectionDetails, props.userChoices]);

  const lowPowerMode = useLowCPUOptimizer(room);

  const router = useRouter();
  const handleOnLeave = React.useCallback(() => router.push('/'), [router]);
  const handleError = React.useCallback((error: Error) => {
    console.error(error);
    alert(`Encountered an unexpected error, check the console logs for details: ${error.message}`);
  }, []);
  const handleEncryptionError = React.useCallback((error: Error) => {
    console.error(error);
    alert(
      `Encountered an unexpected encryption error, check the console logs for details: ${error.message}`,
    );
  }, []);

  React.useEffect(() => {
    if (lowPowerMode) {
      console.warn('Low power mode enabled');
    }
  }, [lowPowerMode]);

  const chatFormatter = React.useCallback(
    (message: string) => {
      const base = formatChatMessageLinks(message);
      const isTranscript = message.startsWith('[Transcript]');
      const isTranslation = message.startsWith('[Translation]');
      if (message.startsWith('[TL]')) {
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, opacity: 0.9 }}>
            <span style={{ fontSize: 11, lineHeight: 1, padding: '2px 6px', borderRadius: 6, background: 'rgba(0,0,0,0.3)', border: '1px solid rgba(255,255,255,0.25)' }}>
              ↻
            </span>
            {message.slice(4)}
          </span>
        );
      }
      const isTranslatedChat = false;
      if (!isTranscript && !isTranslation) return base;
      const label = isTranscript ? 'Transcript' : 'Translation';
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              fontSize: 11,
              lineHeight: 1,
              padding: '2px 6px',
              borderRadius: 6,
              background: 'rgba(0,0,0,0.35)',
              border: '1px solid var(--lk-border-color, #2a2a2a)',
              opacity: 0.8,
            }}
          >
            {label}
          </span>
          {base}
        </span>
      );
    },
    []
  );

  // Lightweight translated chat renderer (second line under the original)
  const translateChatFormatter = React.useCallback(
    (message: string) => {
      if (!message.startsWith('[TranslateHelper]')) return null as any;
      try {
        const payload = JSON.parse(message.replace(/^\[TranslateHelper\]/, '')) as { translated: string };
        const text = payload?.translated || '';
        if (!text) return null as any;
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, opacity: 0.95 }}>
            <span
              aria-label="Translated"
              title="Translated"
              style={{
                fontSize: 11,
                lineHeight: 1,
                padding: '2px 6px',
                borderRadius: 6,
                background: 'rgba(0,0,0,0.3)',
                border: '1px solid rgba(255,255,255,0.25)'
              }}
            >
              ↻
            </span>
            <span>{text}</span>
          </span>
        );
      } catch {}
      return null as any;
    },
    []
  );

  const [useLivingGlass, setUseLivingGlass] = React.useState<boolean>(() =>
    typeof window === 'undefined'
      ? true
      : new URLSearchParams(window.location.search).get('ui') !== 'classic',
  );
  const captionsEnabled =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('captions') === '1';

  return (
    <div className="lk-room-container" style={{ position: 'relative' }}>
      <RoomContext.Provider value={room}>
        {useLivingGlass ? (
          <LivingGlassStage
            room={room}
            captionsEnabled={captionsEnabled}
            onSwitchToClassic={() => setUseLivingGlass(false)}
            onLeave={handleOnLeave}
          />
        ) : (
          <>
            <KeyboardShortcuts />
            <ChatTranslator room={room} />
            <HideAgentTiles />
            <VideoMirrorAll />
            <VideoConference
              chatMessageFormatter={(m) => translateChatFormatter(m) || chatFormatter(m)}
              SettingsComponent={SHOW_SETTINGS_MENU ? SettingsMenu : undefined}
            />
            <CopyLinkButtonInControlBar />
            {captionsEnabled && <LiveCaptions room={room} />}
            <button
              type="button"
              onClick={() => setUseLivingGlass(true)}
              style={{
                position: 'fixed',
                top: 14,
                right: 16,
                zIndex: 10000,
                padding: '6px 12px',
                borderRadius: 999,
                border: '1px solid rgba(255, 107, 95, 0.45)',
                background: 'rgba(18, 19, 25, 0.78)',
                backdropFilter: 'blur(14px)',
                color: '#ff9d94',
                fontSize: 12,
                fontWeight: 500,
                cursor: 'pointer',
              }}
              title="Switch to Living Glass view"
            >
              Living Glass
            </button>
          </>
        )}
        <DebugMode />
        <RecordingIndicator />
      </RoomContext.Provider>
    </div>
  );
}

function ChatTranslator(props: { room: Room }) {
  const { room } = props;
  React.useEffect(() => {
    const onChat = async (msg: any) => {
      try {
        const txt: string = String(msg?.message || '');
        if (!txt || txt.startsWith('[TL]')) return; // ignore helper messages
        const from = msg?.from?.identity;
        const isSelf = !msg?.from || from === room.localParticipant.identity;
        if (!isSelf) return; // only translate our own outgoing here
        const target = (window as any).__txat_target_lang || 'en';
        if (!target) return;
        const r = await fetch('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: txt, target }),
        });
        if (!r.ok) return;
        const j = await r.json();
        const translated = String(j?.translated || '').trim();
        if (!translated) return;
        const helper = `[TL] ${translated}`;
        room.localParticipant.sendChatMessage(helper).catch(() => void 0);
        // Locally insert bubble so sender sees it even if alone
        try { (room as any).emit?.('messageReceived', { from: room.localParticipant, message: helper }); } catch {}
      } catch {}
    };
    (room as any).on('messageReceived', onChat);
    return () => {
      (room as any).off('messageReceived', onChat);
    };
  }, [room]);
  return null;
}

function isAgentParticipant(p: any): boolean {
  try {
    if (typeof p?.metadata === 'string' && p.metadata) {
      const meta = JSON.parse(p.metadata);
      if (meta?.role === 'agent' || meta?.subtype === 'captions') return true;
    }
  } catch {}
  const name: string | undefined = (p as any)?.name;
  const identity: string | undefined = (p as any)?.identity;
  return Boolean(
    (!!name && name.toLowerCase().includes('captions')) ||
      (!!identity && identity.startsWith('captions-agent'))
  );
}

function LanguageDropdownInControlBar({ language, onChange, status, error, retry }: {
  language: string; onChange: (value: string) => void; status: string; error?: string; retry: () => void;
}) {
  const [container, setContainer] = React.useState<Element | null>(null);
  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    const el = document.querySelector('.lk-control-bar');
    if (el) { setContainer(el); return; }
    const obs = new MutationObserver(() => {
      const found = document.querySelector('.lk-control-bar');
      if (found) { setContainer(found); obs.disconnect(); }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);

  const borderColor = error ? '#e5484d' : status === 'Live captions connected' ? '#22c55e' : '#f5a524';
  const dropdown = (
    <>
    {error && <button className="lk-button" onClick={retry} title={error}>Retry captions</button>}
    <select
      value={language}
      onChange={event => onChange(event.target.value)}
      aria-label="Caption language"
      title={error || status}
      style={{
        fontSize: 14,
        padding: '8px 10px',
        borderRadius: 8,
        background: 'rgba(255,255,255,0.08)',
        color: 'white',
        border: `2px solid ${borderColor}`,
        order: -1,
        marginRight: 4,
        cursor: 'pointer',
        outline: 'none',
      }}
    >
      {captionLanguages.map(([code, label]) => (
        <option key={code} value={code} style={{ background: '#1a1a1a' }}>{label}</option>
      ))}
    </select>
    </>
  );
  if (container) return createPortal(dropdown, container);
  return null;
}

function CopyLinkButtonInControlBar() {
  const [container, setContainer] = React.useState<Element | null>(null);
  const [mount, setMount] = React.useState<HTMLElement | null>(null);
  const [blink, setBlink] = React.useState(0);
  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    const el = document.querySelector('.lk-control-bar');
    if (el) {
      setContainer(el);
      return;
    }
    const obs = new MutationObserver(() => {
      const found = document.querySelector('.lk-control-bar');
      if (found) {
        setContainer(found);
        obs.disconnect();
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);

  // Create a stable mount point between Share Screen and Chat
  React.useEffect(() => {
    if (!container) return;
    const ensureMount = () => {
      // Prefer to insert before Chat button
      const chatBtn = container.querySelector('button[aria-label="Chat"], button[aria-label="Toggle chat"]');
      // Alternatively, after Share Screen
      const shareBtn = container.querySelector('button[aria-label*="share" i], button[aria-label*="screen" i]');
      let m = mount;
      if (!m) {
        m = document.createElement('span');
        m.style.display = 'inline-flex';
        m.style.alignItems = 'center';
        setMount(m);
      }
      if (chatBtn && chatBtn.parentElement && m.parentElement !== chatBtn.parentElement) {
        chatBtn.parentElement.insertBefore(m, chatBtn);
      } else if (shareBtn && shareBtn.parentElement) {
        // insert after share button
        const parent = shareBtn.parentElement;
        if (shareBtn.nextSibling) parent.insertBefore(m, shareBtn.nextSibling);
        else parent.appendChild(m);
      } else if (!m.parentElement) {
        container.appendChild(m);
      }
    };
    ensureMount();
    const obs = new MutationObserver(() => ensureMount());
    obs.observe(container, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, [container, mount]);

  const handleCopy = React.useCallback(() => {
    try {
      const href = window.location.href;
      navigator.clipboard.writeText(href).then(() => {
        // Blink border red twice
        setBlink(1);
        setTimeout(() => setBlink(0), 150);
        setTimeout(() => setBlink(1), 300);
        setTimeout(() => setBlink(0), 450);
      });
    } catch {}
  }, []);

  const copyIcon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
  );

  const button = (
    <button className="lk-button" onClick={handleCopy} aria-label="Copy meeting link" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, border: blink ? '2px solid #e5484d' : undefined }}>
      {copyIcon}
      <span>Link</span>
    </button>
  );

  if (mount) return createPortal(button, mount);
  return null;
}

function HideAgentTiles() {
  const participants = useParticipants();
  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    const hide = () => {
      // 1) Hide agent tile defensively (if still rendered)
      document.querySelectorAll('.lk-participant-tile').forEach((el) => {
        const txt = el.textContent || '';
        if (/captions agent/i.test(txt)) {
          (el as HTMLElement).style.display = 'none';
        }
      });
      // 2) Adjust grid columns to the number of non-agent participants
      const nonAgentCount = participants.filter((p) => !isAgentParticipant(p)).length;
      const grid = document.querySelector('.lk-grid-layout') as HTMLElement | null;
      if (grid && nonAgentCount > 0) {
        // Force override with !important to win against inline updates
        grid.style.setProperty('--lk-col-count', String(Math.min(nonAgentCount, 4)), 'important');
      }
    };
    hide();
    // Re-apply whenever the grid mutates (e.g., layout recalculates)
    const grid = document.querySelector('.lk-grid-layout');
    const obs = new MutationObserver(hide);
    if (grid) obs.observe(grid, { attributes: true, childList: true, subtree: true });
    const bodyObs = new MutationObserver(hide);
    bodyObs.observe(document.body, { childList: true, subtree: true });
    return () => {
      obs.disconnect();
      bodyObs.disconnect();
    };
  }, [participants]);
  return null;
}

function VideoMirrorAll() {
  return (
    <style>{`
      .lk-room-container video { transform: scaleX(-1) !important; }
      .lk-control-bar {
        position: relative !important;
        z-index: 100 !important;
      }
      @media (max-width: 600px) {
        .lk-button-group-menu { display: none !important; }
      }
      .lk-device-menu { z-index: 99999 !important; }
      @media (max-width: 1024px) {
        .lk-control-bar button.lk-button { font-size: 0 !important; }
      }
      /* Hide browser extension overlays that get blocked by COEP on the room page */
      bit-notification-bar-root,
      com-1password-notification,
      [data-1p-root],
      #com-1password-op-press-key-toast,
      #__lpform_root,
      [id^="lpchrome"],
      [id^="__lpform"],
      dashlanefield,
      #dashlane-extension,
      [id^="dashlane"],
      protonpass-root,
      [id^="protonpass"],
      grammarly-desktop-integration,
      grammarly-extension,
      grammarly-mirror,
      [data-grammarly-shadow-root],
      [id^="languagetool"],
      [id^="honey-"],
      honey-extension,
      [id^="rakuten-"],
      rakuten-ios-root,
      [id^="capitalone-"] {
        display: none !important;
      }
    `}</style>
  );
}

function LiveCaptions({ room }: { room: Room }) {
  const participants = useParticipants();
  const microphones = useTracks([Track.Source.Microphone]);
  const connected = useConnectionState(room) === 'connected';
  const [language, setLanguage] = React.useState<string>(() => (window as any).__txat_target_lang || 'en');
  const [attempt, setAttempt] = React.useState(0);
  const [statuses, setStatuses] = React.useState<Record<string, string>>({});
  const selfEchoTurns = useSelfEchoTurns(room);
  const echoBroadcaster = React.useMemo(() => createCaptionEchoBroadcaster(room), [room]);
  React.useEffect(() => () => echoBroadcaster.dispose(), [echoBroadcaster]);
  const emitEcho = React.useCallback(
    (packet: CaptionEchoPacket) => echoBroadcaster.emit(packet),
    [echoBroadcaster],
  );
  const report = React.useCallback((key: string, status?: string) => {
    setStatuses(prev => {
      const next = { ...prev };
      if (status) next[key] = status;
      else delete next[key];
      return next;
    });
  }, []);
  const solo = participants.every(p => p.isLocal);
  const sources = microphones.filter(({ participant, publication }) =>
    connected && participant.isLocal === solo && participant.attributes['txat.captions'] === '1' &&
    !publication.isMuted && publication.track?.mediaStreamTrack.readyState === 'live');
  const change = (value: string) => {
    setLanguage(value);
    (window as any).__txat_target_lang = value;
    try { localStorage.setItem('txat_target_lang', value); } catch {}
  };
  const keys = sources.map(({ publication }) => [publication.trackSid, language, attempt].join(':'));
  const error = keys.map(key => statuses[key]).find(state => state && state !== 'live');
  const status = !keys.length ? 'Waiting for a caption-enabled microphone' :
    keys.every(key => statuses[key] === 'live') ? 'Live captions connected' : 'Connecting live captions';
  return <>
    <LanguageDropdownInControlBar language={language} onChange={change} status={status}
      error={error} retry={() => setAttempt(n => n + 1)} />
    {sources.map(({ participant, publication }, index) => <SpeakerCaptions
      key={keys[index]} sessionKey={keys[index]} identity={participant.identity}
      isRemote={!participant.isLocal}
      listenerIdentity={room.localParticipant.identity}
      listenerName={room.localParticipant.name || ''}
      track={publication.track!.mediaStreamTrack} language={language} report={report}
      onEmitEcho={emitEcho} />)}
    {!solo && selfEchoTurns.length > 0 && (
      <SelfEchoCaptions identity={room.localParticipant.identity} turns={selfEchoTurns} />
    )}
  </>;
}

function SpeakerCaptions({
  identity,
  isRemote,
  listenerIdentity,
  listenerName,
  track,
  language,
  sessionKey,
  report,
  onEmitEcho,
}: {
  identity: string;
  isRemote: boolean;
  listenerIdentity: string;
  listenerName: string;
  track: MediaStreamTrack;
  language: string;
  sessionKey: string;
  report: (key: string, status?: string) => void;
  onEmitEcho: (packet: CaptionEchoPacket) => void;
}) {
  const [turns, setTurns] = React.useState<CaptionTurn[]>([]);
  const turnsRef = React.useRef<CaptionTurn[]>([]);
  React.useEffect(() => {
    turnsRef.current = [];
    setTurns([]);
    const close = startRecoverableCaptions(track, language, {
      onLive: () => report(sessionKey, 'live'),
      onError: message => report(sessionKey, message),
      onDelta: (side, delta, at) => {
        const next = appendCaption(turnsRef.current, side, delta, at);
        turnsRef.current = next;
        setTurns(next);
        if (isRemote && next.length > 0) {
          let targetTurn = next[next.length - 1];
          for (let i = next.length - 1; i >= 0; i--) {
            if (next[i].start <= at) {
              targetTurn = next[i];
              break;
            }
          }
          if (targetTurn) {
            onEmitEcho({
              turnId: `${listenerIdentity}:${sessionKey}:${targetTurn.start}`,
              speakerIdentity: identity,
              listenerIdentity,
              listenerName: listenerName || undefined,
              targetLanguage: language,
              source: targetTurn.source,
              translation: targetTurn.translation.map((part) => part.text).join(''),
              turnStart: targetTurn.start,
              updatedAt: Date.now(),
            });
          }
        }
      },
    });
    return () => { close(); report(sessionKey); };
  }, [track, language, sessionKey, report, isRemote, listenerIdentity, listenerName, identity, onEmitEcho]);
  const participants = useParticipants();
  const [container, setContainer] = React.useState<Element | null>(null);
  const [isDesktop, setIsDesktop] = React.useState(false);
  React.useEffect(() => {
    const check = () => setIsDesktop(window.innerWidth >= 768);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    const escId = (window as any).CSS?.escape
      ? (window as any).CSS.escape(identity)
      : identity.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
    const tryFind = () => {
      // 1) Preferred: tile exposes data-lk-identity
      let tile: Element | null = document.querySelector(
        `.lk-participant-tile[data-lk-identity="${escId}"]`,
      );

      // 2) Fallback: find by participant-name span when tile lacks identity attrs
      if (!tile) {
        const p = participants.find((pp) => pp.identity === identity);
        const displayName = p?.name ?? identity.split('__')[0];
        if (displayName) {
          const escName = (window as any).CSS?.escape
            ? (window as any).CSS.escape(displayName)
            : displayName.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
          const nameEl =
            document.querySelector(
              `.lk-participant-name[data-lk-participant-name="${escName}"]`,
            ) ||
            Array.from(document.querySelectorAll('.lk-participant-name')).find(
              (el) => el.textContent?.trim().toLowerCase() === displayName.toLowerCase(),
            ) || null;
          if (nameEl) {
            tile = (nameEl as HTMLElement).closest('.lk-participant-tile');
          }
        }
      }

      if (tile) {
        const h = tile as HTMLElement;
        if (getComputedStyle(h).position === 'static') {
          h.style.position = 'relative';
          h.style.overflow = 'visible';
        }
        setContainer(h);
      } else {
        // If not found yet, keep waiting for future mutations without falling back to local tile
      }
    };
    tryFind();
    const obs = new MutationObserver(tryFind);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, [identity, participants]);

  const bubblesRef = React.useRef<HTMLDivElement | null>(null);
  const bubblesAtBottom = React.useRef(true);
  const [showJump, setShowJump] = React.useState(false);

  React.useEffect(() => {
    const el = bubblesRef.current;
    if (!el) return;
    const onScroll = () => {
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 10;
      bubblesAtBottom.current = atBottom;
      if (atBottom) setShowJump(false);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [container]);

  React.useEffect(() => {
    const el = bubblesRef.current;
    if (!el) return;
    if (bubblesAtBottom.current) {
      requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
    } else {
      setShowJump(true);
    }
  }, [turns]);

  const isLocal = participants.some((p) => p.identity === identity && p.isLocal);
  const bubbleBg = isLocal ? 'rgba(0,122,255,0.75)' : 'rgba(60,60,67,0.75)';
  const bubbleRadius = isLocal ? '16px 16px 4px 16px' : '16px 16px 16px 4px';
  const bubbleAlign = isLocal ? 'flex-end' : 'flex-start';

  if (!container) return null;
  return createPortal(
    <div
      style={{
        position: 'absolute',
        left: 8,
        right: 8,
        bottom: 40,
        zIndex: 9999,
        pointerEvents: 'auto',
        maxHeight: isDesktop ? 260 : 200,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        ref={bubblesRef}
        style={{
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          alignItems: bubbleAlign,
          padding: '4px 0',
        }}
      >
        {turns.map(turn => <div key={turn.start} data-caption-turn style={{
          background: bubbleBg, borderRadius: bubbleRadius, padding: '8px 14px',
          maxWidth: '88%', color: 'white', lineHeight: 1.45, whiteSpace: 'pre-wrap',
        }}>
          <div style={{ fontSize: 13, opacity: 0.8 }}>{turn.source}</div>
          <div lang={language} style={{ fontSize: isDesktop ? 15 : 14, fontWeight: 600 }}>{turn.translation.map(part => part.text).join('')}</div>
        </div>)}
      </div>
      {showJump && (
        <button
          onClick={() => {
            if (bubblesRef.current) {
              bubblesRef.current.scrollTop = bubblesRef.current.scrollHeight;
              bubblesAtBottom.current = true;
              setShowJump(false);
            }
          }}
          style={{
            alignSelf: 'center',
            marginTop: 4,
            width: 28,
            height: 28,
            borderRadius: 14,
            border: '1.5px solid #22c55e',
            background: 'rgba(34,197,94,0.15)',
            color: '#22c55e',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 14,
            lineHeight: 1,
            padding: 0,
          }}
          aria-label="Jump to latest"
        >
          ↓
        </button>
      )}
    </div>,
    container,
  );
}

// Classic self-tile echo captions: shows the local speaker what their partner's
// interpreter actually heard and translated, right on their own video tile.
function SelfEchoCaptions({ identity, turns }: { identity: string; turns: SelfEchoTurn[] }) {
  const participants = useParticipants();
  const [container, setContainer] = React.useState<Element | null>(null);
  const [isDesktop, setIsDesktop] = React.useState(false);

  React.useEffect(() => {
    const check = () => setIsDesktop(window.innerWidth >= 768);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    const escId = (window as any).CSS?.escape
      ? (window as any).CSS.escape(identity)
      : identity.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
    const tryFind = () => {
      let tile: Element | null = document.querySelector(
        `.lk-participant-tile[data-lk-identity="${escId}"]`,
      );
      if (!tile) {
        const p = participants.find((pp) => pp.identity === identity);
        const displayName = p?.name ?? identity.split('__')[0];
        if (displayName) {
          const escName = (window as any).CSS?.escape
            ? (window as any).CSS.escape(displayName)
            : displayName.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
          const nameEl =
            document.querySelector(
              `.lk-participant-name[data-lk-participant-name="${escName}"]`,
            ) ||
            Array.from(document.querySelectorAll('.lk-participant-name')).find(
              (el) => el.textContent?.trim().toLowerCase() === displayName.toLowerCase(),
            ) ||
            null;
          if (nameEl) tile = (nameEl as HTMLElement).closest('.lk-participant-tile');
        }
      }
      if (tile) {
        const h = tile as HTMLElement;
        if (getComputedStyle(h).position === 'static') {
          h.style.position = 'relative';
          h.style.overflow = 'visible';
        }
        setContainer(h);
      }
    };
    tryFind();
    const obs = new MutationObserver(tryFind);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, [identity, participants]);

  const bubblesRef = React.useRef<HTMLDivElement | null>(null);
  const bubblesAtBottom = React.useRef(true);
  const [showJump, setShowJump] = React.useState(false);

  React.useEffect(() => {
    const el = bubblesRef.current;
    if (!el) return;
    const onScroll = () => {
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 10;
      bubblesAtBottom.current = atBottom;
      if (atBottom) setShowJump(false);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [container]);

  React.useEffect(() => {
    const el = bubblesRef.current;
    if (!el) return;
    if (bubblesAtBottom.current) {
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight;
      });
    } else {
      setShowJump(true);
    }
  }, [turns]);

  if (!container) return null;
  return createPortal(
    <div
      style={{
        position: 'absolute',
        left: 8,
        right: 8,
        bottom: 40,
        zIndex: 9999,
        pointerEvents: 'auto',
        maxHeight: isDesktop ? 240 : 180,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        ref={bubblesRef}
        style={{
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          alignItems: 'flex-end',
          padding: '4px 0',
        }}
      >
        {turns.map((turn) => (
          <div
            key={turn.turnId}
            data-self-echo-turn
            style={{
              background: 'rgba(0,122,255,0.72)',
              border: '1px solid rgba(255,255,255,0.16)',
              borderRadius: '16px 16px 4px 16px',
              padding: '8px 14px',
              maxWidth: '88%',
              color: 'white',
              lineHeight: 1.42,
              whiteSpace: 'pre-wrap',
            }}
          >
            <div
              style={{
                fontSize: 10.5,
                letterSpacing: '0.03em',
                opacity: 0.78,
                marginBottom: 2,
                display: 'flex',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span>Captured</span>
              <span>→ {languageShortName(turn.targetLanguage)}</span>
            </div>
            {turn.source.trim() && (
              <div style={{ fontSize: isDesktop ? 14 : 13, fontWeight: 500 }}>
                {turn.source}
              </div>
            )}
            {turn.translation.trim() && (
              <div
                lang={turn.targetLanguage}
                style={{ fontSize: 12.5, opacity: 0.86, marginTop: 2 }}
              >
                {turn.translation}
              </div>
            )}
          </div>
        ))}
      </div>
      {showJump && (
        <button
          onClick={() => {
            if (bubblesRef.current) {
              bubblesRef.current.scrollTop = bubblesRef.current.scrollHeight;
              bubblesAtBottom.current = true;
              setShowJump(false);
            }
          }}
          style={{
            alignSelf: 'center',
            marginTop: 4,
            width: 28,
            height: 28,
            borderRadius: 14,
            border: '1.5px solid #22c55e',
            background: 'rgba(34,197,94,0.15)',
            color: '#22c55e',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 14,
            lineHeight: 1,
            padding: 0,
          }}
          aria-label="Jump to latest"
        >
          ↓
        </button>
      )}
    </div>,
    container,
  );
}
