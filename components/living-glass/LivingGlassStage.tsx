'use client';

import React from 'react';
import {
  RoomAudioRenderer,
  StartAudio,
  VideoTrack,
  isTrackReference,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
  useTracks,
  type TrackReference,
} from '@livekit/components-react';
import { Participant, Room, RoomEvent, Track } from 'livekit-client';
import { appendCaption, type CaptionTurn } from '@/lib/captionTurns';
import {
  buildShareMeetingUrl,
  getCaptionEngineLabel,
  parseCaptionEngine,
  resolveRoomCaptionEngine,
} from '@/lib/captionEngine';
import {
  CAPTION_DATA_TOPIC,
  createCaptionTranslator,
  type CaptionTranscriptMessage,
  type TranslatedCaptionTurn,
} from '@/lib/captionTranslator';
import { startRecoverableCaptions } from '@/lib/liveCaptionRecovery';
import { startSonioxSession } from '@/lib/startSonioxSession';
import { captionLanguages } from '@/lib/captionLanguages';
import {
  computeTurnPhase,
  getVisibleStageItems,
  mergeGlassTimeline,
  type GlassStreamItem,
} from '@/lib/livingGlassTurns';
import {
  GLASS_CHAT_TOPIC,
  GLASS_SPOTLIGHT_TOPIC,
  decodePacket,
  encodePacket,
  useComprehensionSync,
  type GlassChatPacket,
  type GlassSpotlightPacket,
} from '@/lib/useComprehensionSync';
import {
  createCaptionEchoBroadcaster,
  useSelfEchoTurns,
  type CaptionEchoPacket,
} from '@/lib/captionEcho';
import { CrystallizingStream } from './CrystallizingStream';
import { MemoryVeil } from './MemoryVeil';
import {
  SharedSpotlightToast,
  WordBridgePopover,
  type SelectedWordContext,
} from './WordBridgePopover';
import styles from '@/styles/LivingGlass.module.css';

function isAgentParticipant(p: Participant): boolean {
  try {
    if (typeof p.metadata === 'string' && p.metadata) {
      const meta = JSON.parse(p.metadata);
      if (meta?.role === 'agent' || meta?.subtype === 'captions') return true;
    }
  } catch {}
  const name = p.name;
  const identity = p.identity;
  return Boolean(
    (name && name.toLowerCase().includes('captions')) ||
      (identity && identity.startsWith('captions-agent')),
  );
}

function displayNameFor(p?: Participant): string {
  if (!p) return 'Guest';
  return p.name?.trim() || p.identity.split('__')[0] || 'Guest';
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'T';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

type SpeechTurnRecord = {
  turn: CaptionTurn;
  startedAt: number;
  updatedAt: number;
  lastTranslationAt?: number;
};

function GlassCaptionFeed({
  sessionKey,
  identity,
  speakerName,
  isLocal,
  listenerIdentity,
  listenerName,
  track,
  language,
  onStatus,
  onRecords,
  onRemoteActivity,
  onEmitEcho,
}: {
  sessionKey: string;
  identity: string;
  speakerName: string;
  isLocal: boolean;
  listenerIdentity: string;
  listenerName: string;
  track: MediaStreamTrack;
  language: string;
  onStatus: (key: string, status?: string) => void;
  onRecords: (
    sessionKey: string,
    payload: {
      identity: string;
      speakerName: string;
      isLocal: boolean;
      language: string;
      records: SpeechTurnRecord[];
    } | null,
  ) => void;
  onRemoteActivity: (
    speakerIdentity: string,
    side: 'source' | 'translation',
    turnStart: number,
  ) => void;
  onEmitEcho: (packet: CaptionEchoPacket) => void;
}) {
  const turnsRef = React.useRef<CaptionTurn[]>([]);
  const timingRef = React.useRef<
    Map<number, { startedAt: number; updatedAt: number; lastTranslationAt?: number }>
  >(new Map());

  React.useEffect(() => {
    turnsRef.current = [];
    timingRef.current.clear();

    const close = startRecoverableCaptions(track, language, {
      onLive: () => onStatus(sessionKey, 'live'),
      onError: (message) => onStatus(sessionKey, message),
      onDelta: (side, delta, at) => {
        const now = Date.now();
        const prev = turnsRef.current;
        const next = appendCaption(prev, side, delta, at);
        turnsRef.current = next;

        // Find the turn modified by this delta (typically the last or matching start)
        let targetTurn = next[next.length - 1];
        for (let i = next.length - 1; i >= 0; i--) {
          if (next[i].start <= at) {
            targetTurn = next[i];
            break;
          }
        }

        if (targetTurn) {
          const existing = timingRef.current.get(targetTurn.start);
          timingRef.current.set(targetTurn.start, {
            startedAt: existing?.startedAt ?? now,
            updatedAt: now,
            lastTranslationAt:
              side === 'translation' ? now : existing?.lastTranslationAt,
          });
          if (!isLocal) {
            onRemoteActivity(identity, side, targetTurn.start);
            const translatedText = targetTurn.translation.map((p) => p.text).join('');
            onEmitEcho({
              turnId: `${listenerIdentity}:${sessionKey}:${targetTurn.start}`,
              speakerIdentity: identity,
              listenerIdentity,
              listenerName,
              targetLanguage: language,
              source: targetTurn.source,
              translation: translatedText,
              turnStart: targetTurn.start,
              updatedAt: now,
            });
          }
        }

        const records: SpeechTurnRecord[] = next.map((turn) => {
          const t = timingRef.current.get(turn.start);
          return {
            turn,
            startedAt: t?.startedAt ?? now,
            updatedAt: t?.updatedAt ?? now,
            lastTranslationAt: t?.lastTranslationAt,
          };
        });

        onRecords(sessionKey, {
          identity,
          speakerName,
          isLocal,
          language,
          records,
        });
      },
    });

    return () => {
      close();
      onStatus(sessionKey);
      onRecords(sessionKey, null);
    };
  }, [
    sessionKey,
    identity,
    speakerName,
    isLocal,
    listenerIdentity,
    listenerName,
    track,
    language,
    onStatus,
    onRecords,
    onRemoteActivity,
    onEmitEcho,
  ]);

  return null;
}

function GlassLocalSonioxBroadcaster({
  room,
  identity,
  track,
  sessionKey,
  localTurnListenersRef,
  onStatus,
}: {
  room: Room;
  identity: string;
  track: MediaStreamTrack;
  sessionKey: string;
  localTurnListenersRef: React.MutableRefObject<Set<(msg: CaptionTranscriptMessage) => void>>;
  onStatus: (key: string, status?: string) => void;
}) {
  React.useEffect(() => {
    const encoder = new TextEncoder();
    let lastInterimPublishAt = 0;

    const close = startSonioxSession(track, {
      onLive: () => onStatus(sessionKey, 'live'),
      onError: (message) => onStatus(sessionKey, message),
      onTurn: (turn) => {
        const nowMs = Date.now();
        if (!turn.isFinal && nowMs - lastInterimPublishAt < 100) {
          return;
        }
        if (!turn.isFinal) {
          lastInterimPublishAt = nowMs;
        }
        const msg: CaptionTranscriptMessage = {
          type: 'caption_turn',
          speaker: identity,
          turnId: turn.turnId,
          text: turn.text,
          finalText: turn.finalText,
          isFinal: turn.isFinal,
          languages: turn.languages,
          at: nowMs,
        };
        localTurnListenersRef.current.forEach((listener) => {
          try {
            listener(msg);
          } catch {}
        });
        try {
          room.localParticipant
            .publishData(encoder.encode(JSON.stringify(msg)), {
              reliable: turn.isFinal,
              topic: CAPTION_DATA_TOPIC,
            })
            .catch(() => {});
        } catch {}
      },
    });

    return () => {
      close();
      onStatus(sessionKey);
    };
  }, [room, identity, track, sessionKey, localTurnListenersRef, onStatus]);

  return null;
}

function GlassSonioxCaptionFeed({
  room,
  sessionKey,
  identity,
  speakerName,
  isLocal,
  listenerIdentity,
  listenerName,
  language,
  localTurnListenersRef,
  onStatus,
  onRecords,
  onRemoteActivity,
  onEmitEcho,
}: {
  room: Room;
  sessionKey: string;
  identity: string;
  speakerName: string;
  isLocal: boolean;
  listenerIdentity: string;
  listenerName: string;
  language: string;
  localTurnListenersRef: React.MutableRefObject<Set<(msg: CaptionTranscriptMessage) => void>>;
  onStatus: (key: string, status?: string) => void;
  onRecords: (
    sessionKey: string,
    payload: {
      identity: string;
      speakerName: string;
      isLocal: boolean;
      language: string;
      records: SpeechTurnRecord[];
    } | null,
  ) => void;
  onRemoteActivity: (
    speakerIdentity: string,
    side: 'source' | 'translation',
    turnStart: number,
  ) => void;
  onEmitEcho: (packet: CaptionEchoPacket) => void;
}) {
  const translatorRef = React.useRef<ReturnType<typeof createCaptionTranslator> | null>(null);
  const languageRef = React.useRef(language);
  const timingRef = React.useRef<
    Map<
      number,
      {
        startedAt: number;
        updatedAt: number;
        lastTranslationAt?: number;
        lastSource: string;
        lastTranslation: string;
      }
    >
  >(new Map());

  React.useEffect(() => {
    languageRef.current = language;
    translatorRef.current?.setTargetLanguage(language);
  }, [language]);

  React.useEffect(() => {
    timingRef.current.clear();

    const translator = createCaptionTranslator({
      targetLanguage: languageRef.current,
      onError: (message) => onStatus(sessionKey, message),
      onTurnsChange: (turns: TranslatedCaptionTurn[]) => {
        onStatus(sessionKey);
        const now = Date.now();
        const activeLanguage = languageRef.current;

        const records: SpeechTurnRecord[] = turns.map((turn) => {
          const prev = timingRef.current.get(turn.turnId);
          const sourceChanged = !prev || prev.lastSource !== turn.source;
          const translationChanged =
            (!prev && turn.translation.trim().length > 0) ||
            (Boolean(prev) && prev!.lastTranslation !== turn.translation && turn.translation.trim().length > 0);
          const updatedAt = sourceChanged || translationChanged ? now : prev.updatedAt;
          const lastTranslationAt = translationChanged ? now : prev?.lastTranslationAt;

          timingRef.current.set(turn.turnId, {
            startedAt: prev?.startedAt ?? now,
            updatedAt,
            lastTranslationAt,
            lastSource: turn.source,
            lastTranslation: turn.translation,
          });

          if (!isLocal && (sourceChanged || translationChanged)) {
            onRemoteActivity(
              identity,
              translationChanged ? 'translation' : 'source',
              turn.turnId,
            );
            onEmitEcho({
              turnId: `${listenerIdentity}:soniox:${turn.turnId}`,
              speakerIdentity: identity,
              listenerIdentity,
              listenerName,
              targetLanguage: activeLanguage,
              source: turn.source,
              translation: turn.translation,
              turnStart: turn.turnId,
              updatedAt: now,
            });
          }

          return {
            turn: {
              start: turn.turnId,
              source: turn.source,
              translation: turn.translation ? [{ text: turn.translation, at: updatedAt }] : [],
            },
            startedAt: prev?.startedAt ?? now,
            updatedAt,
            lastTranslationAt,
          };
        });

        onRecords(sessionKey, {
          identity,
          speakerName,
          isLocal,
          language: activeLanguage,
          records,
        });
      },
    });
    translatorRef.current = translator;

    const decoder = new TextDecoder();
    const handleMessage = (msg: CaptionTranscriptMessage) => {
      if (msg.type === 'caption_turn' && msg.speaker === identity) {
        translator.pushTurn(msg);
      }
    };

    const onData = (
      payload: Uint8Array,
      participant?: { identity?: string },
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic !== CAPTION_DATA_TOPIC) return;
      try {
        const parsed = JSON.parse(decoder.decode(payload)) as CaptionTranscriptMessage;
        if (parsed?.type !== 'caption_turn') return;
        const speaker = parsed.speaker || participant?.identity;
        if (speaker === identity) {
          handleMessage({ ...parsed, speaker });
        }
      } catch {}
    };

    localTurnListenersRef.current.add(handleMessage);
    room.on(RoomEvent.DataReceived, onData);

    return () => {
      localTurnListenersRef.current.delete(handleMessage);
      room.off(RoomEvent.DataReceived, onData);
      translator.dispose();
      translatorRef.current = null;
      onStatus(sessionKey);
      onRecords(sessionKey, null);
    };
  }, [
    room,
    sessionKey,
    identity,
    speakerName,
    isLocal,
    listenerIdentity,
    listenerName,
    localTurnListenersRef,
    onStatus,
    onRecords,
    onRemoteActivity,
    onEmitEcho,
  ]);

  return null;
}

export function LivingGlassStage({
  room,
  captionsEnabled,
  onSwitchToClassic,
  onLeave,
}: {
  room: Room;
  captionsEnabled: boolean;
  onSwitchToClassic: () => void;
  onLeave: () => void;
}) {
  const participants = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } =
    useLocalParticipant();
  const connectionState = useConnectionState(room);
  const connected = connectionState === 'connected';

  const videoTracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: false },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const microphones = useTracks([Track.Source.Microphone]);

  const humanParticipants = React.useMemo(
    () => participants.filter((p) => !isAgentParticipant(p)),
    [participants],
  );
  const remoteParticipants = React.useMemo(
    () => humanParticipants.filter((p) => !p.isLocal),
    [humanParticipants],
  );
  const isSolo = remoteParticipants.length === 0;

  // Language + caption status state
  const [language, setLanguage] = React.useState<string>(() => {
    if (typeof window === 'undefined') return 'en';
    return (
      (window as any).__txat_target_lang ||
      localStorage.getItem('txat_target_lang') ||
      'en'
    );
  });
  const [attempt, setAttempt] = React.useState(0);
  const [statuses, setStatuses] = React.useState<Record<string, string>>({});
  const [showOriginal, setShowOriginal] = React.useState(true);
  const localTurnListenersRef = React.useRef(new Set<(msg: CaptionTranscriptMessage) => void>());

  const urlEngine = React.useMemo(
    () =>
      typeof window !== 'undefined'
        ? parseCaptionEngine(new URLSearchParams(window.location.search).get('engine'))
        : undefined,
    [],
  );
  const latchedEngineRef = React.useRef<ReturnType<typeof parseCaptionEngine>>(urlEngine);
  const resolvedEngine = resolveRoomCaptionEngine(latchedEngineRef.current, participants);
  const hasRemoteRoomEngine = participants.some((p) => Boolean(parseCaptionEngine(p.attributes?.['txat.engine'])));
  if (hasRemoteRoomEngine) {
    latchedEngineRef.current = resolvedEngine;
  }
  const engine = resolvedEngine;
  const engineLabel = getCaptionEngineLabel(engine);

  React.useEffect(() => {
    try {
      (window as any).__txat_caption_engine = engine;
    } catch {}
  }, [engine]);

  const handleLanguageChange = (value: string) => {
    setLanguage(value);
    if (typeof window !== 'undefined') {
      (window as any).__txat_target_lang = value;
      try {
        localStorage.setItem('txat_target_lang', value);
      } catch {}
    }
  };

  const reportStatus = React.useCallback((key: string, status?: string) => {
    setStatuses((prev) => {
      const next = { ...prev };
      if (status) next[key] = status;
      else delete next[key];
      return next;
    });
  }, []);

  // Comprehension pulse sync & self-capture echo
  const { comprehensionState, listenerName, reportRemoteTurnActivity } =
    useComprehensionSync(room);
  const selfEchoTurns = useSelfEchoTurns(room);
  const echoBroadcaster = React.useMemo(() => createCaptionEchoBroadcaster(room), [room]);
  React.useEffect(() => () => echoBroadcaster.dispose(), [echoBroadcaster]);
  const emitEcho = React.useCallback(
    (packet: CaptionEchoPacket) => echoBroadcaster.emit(packet),
    [echoBroadcaster],
  );

  // Unified timeline storage (speech records + typed messages)
  const [speechBuckets, setSpeechBuckets] = React.useState<
    Record<
      string,
      {
        identity: string;
        speakerName: string;
        isLocal: boolean;
        language: string;
        records: SpeechTurnRecord[];
      }
    >
  >({});
  const [typedItems, setTypedItems] = React.useState<GlassStreamItem[]>([]);

  const handleSpeechRecords = React.useCallback(
    (
      sessionKey: string,
      payload: {
        identity: string;
        speakerName: string;
        isLocal: boolean;
        language: string;
        records: SpeechTurnRecord[];
      } | null,
    ) => {
      setSpeechBuckets((prev) => {
        if (!payload) {
          if (!(sessionKey in prev)) return prev;
          const next = { ...prev };
          delete next[sessionKey];
          return next;
        }
        return { ...prev, [sessionKey]: payload };
      });
    },
    [],
  );

  // Periodic ticker for smooth crystallizing -> settled -> evaporating -> archived transitions
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 450);
    return () => clearInterval(id);
  }, []);

  // UI overlays & interactive states
  const [selectedWord, setSelectedWord] = React.useState<SelectedWordContext | null>(null);
  const [sharedSpotlight, setSharedSpotlight] = React.useState<
    Extract<GlassSpotlightPacket, { type: 'open' }> | null
  >(null);
  const [veilOpen, setVeilOpen] = React.useState(false);
  const [composerOpen, setComposerOpen] = React.useState(false);
  const [composerText, setComposerText] = React.useState('');
  const [composerSending, setComposerSending] = React.useState(false);
  const [copiedLink, setCopiedLink] = React.useState(false);
  const [pinnedHeroIdentity, setPinnedHeroIdentity] = React.useState<string | null>(null);
  const [activeSpeakerId, setActiveSpeakerId] = React.useState<string | null>(null);

  // Responsive mobile + capability detection
  const [isMobile, setIsMobile] = React.useState(false);
  const [canScreenShare, setCanScreenShare] = React.useState(true);
  const [moreMenuOpen, setMoreMenuOpen] = React.useState(false);
  const [keyboardInset, setKeyboardInset] = React.useState(0);

  React.useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia('(max-width: 767px)');
    const update = () => {
      setIsMobile(mql.matches);
      if (!mql.matches) {
        setMoreMenuOpen(false);
      }
    };
    update();
    mql.addEventListener?.('change', update);
    return () => mql.removeEventListener?.('change', update);
  }, []);

  React.useEffect(() => {
    if (typeof navigator === 'undefined') return;
    setCanScreenShare(typeof navigator.mediaDevices?.getDisplayMedia === 'function');
  }, []);

  React.useEffect(() => {
    if (!isMobile || typeof window === 'undefined' || !window.visualViewport) {
      setKeyboardInset(0);
      return;
    }
    const vv = window.visualViewport;
    const update = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKeyboardInset(inset > 80 ? inset : 0);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [isMobile]);

  // Auto-hide chrome after stillness
  const [chromeVisible, setChromeVisible] = React.useState(true);
  const idleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverChromeRef = React.useRef(false);

  const bumpChrome = React.useCallback(() => {
    setChromeVisible(true);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      if (!hoverChromeRef.current) {
        setChromeVisible(false);
      }
    }, isMobile ? 4500 : 3500);
  }, [isMobile]);

  React.useEffect(() => {
    bumpChrome();
    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
  }, [bumpChrome]);

  // Track active speakers for multi-participant hero switching
  React.useEffect(() => {
    const onSpeakers = (speakers: Participant[]) => {
      const remoteSpeaker = speakers.find((p) => !p.isLocal && !isAgentParticipant(p));
      if (remoteSpeaker) setActiveSpeakerId(remoteSpeaker.identity);
    };
    room.on(RoomEvent.ActiveSpeakersChanged, onSpeakers);
    return () => {
      room.off(RoomEvent.ActiveSpeakersChanged, onSpeakers);
    };
  }, [room]);

  // Listen for unified typed messages and shared word spotlights
  React.useEffect(() => {
    const onData = async (
      payload: Uint8Array,
      participant?: Participant,
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic === GLASS_SPOTLIGHT_TOPIC) {
        const packet = decodePacket<GlassSpotlightPacket>(payload);
        if (!packet) return;
        if (packet.type === 'dismiss') {
          setSharedSpotlight((curr) => (curr?.id === packet.id ? null : curr));
        } else if (packet.fromIdentity !== room.localParticipant.identity) {
          setSharedSpotlight(packet);
        }
        return;
      }

      if (topic === GLASS_CHAT_TOPIC) {
        const packet = decodePacket<GlassChatPacket>(payload);
        if (!packet || packet.senderIdentity === room.localParticipant.identity) return;

        const arrivedAt = Date.now();
        const senderName = packet.senderName || displayNameFor(participant);
        // Insert immediately as whispering so the user sees it crystallize into their language
        setTypedItems((prev) => [
          ...prev,
          {
            id: packet.id,
            kind: 'typed',
            speakerIdentity: packet.senderIdentity,
            speakerName: senderName,
            isLocal: false,
            source: packet.source,
            translation: '',
            language,
            startedAt: arrivedAt,
            updatedAt: arrivedAt,
            phase: 'whispering',
          },
        ]);

        try {
          const res = await fetch('/api/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: packet.source, target: language }),
          });
          const data = res.ok ? await res.json() : null;
          const translated = String(data?.translated || packet.source).trim();
          const doneAt = Date.now();
          setTypedItems((prev) =>
            prev.map((item) =>
              item.id === packet.id
                ? {
                    ...item,
                    translation: translated,
                    language,
                    updatedAt: doneAt,
                    lastTranslationAt: doneAt,
                  }
                : item,
            ),
          );
        } catch {
          const doneAt = Date.now();
          setTypedItems((prev) =>
            prev.map((item) =>
              item.id === packet.id
                ? {
                    ...item,
                    translation: packet.source,
                    updatedAt: doneAt,
                    lastTranslationAt: doneAt,
                  }
                : item,
            ),
          );
        }
      }
    };

    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, language]);

  // Send a typed message directly into the living stream
  const handleSendTyped = async () => {
    const text = composerText.trim();
    if (!text || composerSending) return;
    setComposerSending(true);
    const id = `typed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const sentAt = Date.now();
    const myName = displayNameFor(localParticipant);

    // Show immediately in our own stream
    setTypedItems((prev) => [
      ...prev,
      {
        id,
        kind: 'typed',
        speakerIdentity: localParticipant.identity,
        speakerName: myName,
        isLocal: true,
        source: text,
        translation: text,
        language,
        startedAt: sentAt,
        updatedAt: sentAt,
        lastTranslationAt: sentAt,
        phase: 'crystallizing',
      },
    ]);
    setComposerText('');
    setComposerOpen(false);

    try {
      const packet: GlassChatPacket = {
        id,
        senderIdentity: localParticipant.identity,
        senderName: myName,
        source: text,
        sourceLanguage: language,
        sentAt,
      };
      if (room.state === 'connected') {
        await room.localParticipant.publishData(encodePacket(packet), {
          reliable: true,
          topic: GLASS_CHAT_TOPIC,
        });
        // Classic UI interoperability fallback
        room.localParticipant.sendChatMessage(text).catch(() => void 0);
      }
    } catch {
      // Ignore transient publish failure
    } finally {
      setComposerSending(false);
    }
  };

  // Broadcast word bridge spotlight to everyone
  const handleShareSpotlight = (payload: {
    word: string;
    translatedSentence: string;
    sourceSentence: string;
    nuanceData?: {
      originalPhrase: string;
      literal: string;
      nuance: string;
      rephrases: string[];
    };
  }) => {
    if (room.state !== 'connected') return;
    const packet: GlassSpotlightPacket = {
      type: 'open',
      id: `spot-${Date.now()}`,
      word: payload.word,
      translatedSentence: payload.translatedSentence,
      sourceSentence: payload.sourceSentence,
      originalPhrase: payload.nuanceData?.originalPhrase,
      literal: payload.nuanceData?.literal,
      nuance: payload.nuanceData?.nuance,
      rephrases: payload.nuanceData?.rephrases,
      fromName: displayNameFor(localParticipant),
      fromIdentity: localParticipant.identity,
    };
    room.localParticipant
      .publishData(encodePacket(packet), {
        reliable: true,
        topic: GLASS_SPOTLIGHT_TOPIC,
      })
      .catch(() => void 0);
  };

  // Keyboard shortcuts (/, Escape, H, Space peek)
  const spacePeekRef = React.useRef(false);
  React.useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (moreMenuOpen) {
          setMoreMenuOpen(false);
        } else if (selectedWord) {
          setSelectedWord(null);
        } else if (composerOpen) {
          setComposerOpen(false);
        } else if (veilOpen) {
          setVeilOpen(false);
        }
        return;
      }
      if (isTypingTarget(e.target)) return;

      if (e.key === '/') {
        e.preventDefault();
        setComposerOpen(true);
        bumpChrome();
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setVeilOpen((v) => !v);
      } else if (e.code === 'Space' && !e.repeat && !veilOpen) {
        e.preventDefault();
        spacePeekRef.current = true;
        setVeilOpen(true);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && spacePeekRef.current) {
        spacePeekRef.current = false;
        setVeilOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [moreMenuOpen, selectedWord, composerOpen, veilOpen, bumpChrome]);

  // Draggable floating self-pill positioning (corner-snapping)
  const [pillPos, setPillPos] = React.useState<{ x: number; y: number } | null>(null);
  const dragRef = React.useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const pillRef = React.useRef<HTMLDivElement | null>(null);

  // Reset custom PiP position if switching mobile/desktop breakpoints so it snaps cleanly
  React.useEffect(() => {
    setPillPos(null);
  }, [isMobile]);

  // Keep dragged PiP within viewport on orientation/resize changes
  React.useEffect(() => {
    if (!pillPos) return;
    const clamp = () => {
      const el = pillRef.current;
      if (!el) return;
      const edgePad = isMobile ? 12 : 18;
      const minY = isMobile ? 58 : 68;
      const maxY = Math.max(minY, window.innerHeight - el.offsetHeight - (isMobile ? 96 : 92));
      setPillPos((curr) =>
        curr
          ? {
              x: Math.max(edgePad, Math.min(window.innerWidth - el.offsetWidth - edgePad, curr.x)),
              y: Math.max(minY, Math.min(maxY, curr.y)),
            }
          : null,
      );
    };
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }, [pillPos, isMobile]);

  const onPillPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = pillRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
    };
  };

  const onPillPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = pillRef.current;
    if (!d || !el || d.pointerId !== e.pointerId) return;
    const edgePad = isMobile ? 10 : 12;
    const minY = isMobile ? 56 : 68;
    const maxY = Math.max(minY, window.innerHeight - el.offsetHeight - (isMobile ? 92 : 88));
    const nextX = Math.max(
      edgePad,
      Math.min(window.innerWidth - el.offsetWidth - edgePad, d.origX + (e.clientX - d.startX)),
    );
    const nextY = Math.max(minY, Math.min(maxY, d.origY + (e.clientY - d.startY)));
    setPillPos({ x: nextX, y: nextY });
  };

  const onPillPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = pillRef.current;
    if (!d || !el || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      el.releasePointerCapture(e.pointerId);
    } catch {}
    // Gentle horizontal edge snap
    const rect = el.getBoundingClientRect();
    const edgePad = isMobile ? 12 : 18;
    const minY = isMobile ? 58 : 70;
    const maxY = Math.max(minY, window.innerHeight - rect.height - (isMobile ? 96 : 92));
    const snapLeft = rect.left + rect.width / 2 < window.innerWidth / 2;
    setPillPos({
      x: snapLeft ? edgePad : Math.max(edgePad, window.innerWidth - rect.width - edgePad),
      y: Math.max(minY, Math.min(maxY, rect.top)),
    });
  };

  // Caption microphone sources (identical consent logic to Classic Txat)
  const localSonioxMic = React.useMemo(() => {
    if (!captionsEnabled || !connected || engine !== 'soniox') return undefined;
    return microphones.find(
      ({ participant, publication }) =>
        participant.isLocal &&
        participant.attributes['txat.captions'] === '1' &&
        !publication.isMuted &&
        publication.track?.mediaStreamTrack.readyState === 'live',
    );
  }, [captionsEnabled, connected, engine, microphones]);

  const localSonioxKey = localSonioxMic
    ? ['glass-soniox-mic', localSonioxMic.publication.trackSid, attempt].join(':')
    : undefined;

  const sonioxParticipants = React.useMemo(() => {
    if (!captionsEnabled || !connected || engine !== 'soniox') return [];
    return humanParticipants.filter(
      (participant) =>
        participant.isLocal === isSolo && participant.attributes['txat.captions'] === '1',
    );
  }, [captionsEnabled, connected, engine, humanParticipants, isSolo]);

  const captionSources = React.useMemo(() => {
    if (!captionsEnabled || !connected || engine !== 'openai') return [];
    return microphones.filter(
      ({ participant, publication }) =>
        !isAgentParticipant(participant) &&
        participant.isLocal === isSolo &&
        participant.attributes['txat.captions'] === '1' &&
        !publication.isMuted &&
        publication.track?.mediaStreamTrack.readyState === 'live',
    );
  }, [captionsEnabled, connected, engine, microphones, isSolo]);

  const sessionKeys = React.useMemo(
    () =>
      captionSources.map(({ publication }) =>
        [publication.trackSid, language, attempt].join(':'),
      ),
    [captionSources, language, attempt],
  );

  const activeStatusKeys =
    engine === 'soniox'
      ? [
          ...(localSonioxKey ? [localSonioxKey] : []),
          ...sonioxParticipants.map((p) => `glass-soniox-tl:${p.identity}`),
        ]
      : sessionKeys;

  const captionError = activeStatusKeys
    .map((key) => statuses[key])
    .find((state) => state && state !== 'live');

  const captionStatus = !captionsEnabled
    ? 'Captions off'
    : engine === 'soniox'
      ? !connected
        ? `Connecting… (${engineLabel})`
        : localSonioxKey
          ? statuses[localSonioxKey] === 'live'
            ? `Live · ${engineLabel}`
            : `Connecting… (${engineLabel})`
          : sonioxParticipants.length > 0
            ? `Live · ${engineLabel}`
            : `Listening for speech (${engineLabel})`
      : !sessionKeys.length
        ? `Listening for speech (${engineLabel})`
        : sessionKeys.every((key) => statuses[key] === 'live')
          ? `Live · ${engineLabel}`
          : `Connecting… (${engineLabel})`;

  // Compute full unified timeline + currently visible floating turns
  const fullTimeline = React.useMemo(() => {
    const items: GlassStreamItem[] = [];

    for (const [sessionKey, bucket] of Object.entries(speechBuckets)) {
      for (const rec of bucket.records) {
        const translation = rec.turn.translation.map((p) => p.text).join('');
        const id = `${sessionKey}:${rec.turn.start}`;
        const phase = computeTurnPhase({
          source: rec.turn.source,
          translation,
          updatedAt: rec.updatedAt,
          lastTranslationAt: rec.lastTranslationAt,
          now,
          pinned: selectedWord?.turnId === id,
        });
        items.push({
          id,
          kind: 'speech',
          speakerIdentity: bucket.identity,
          speakerName: bucket.speakerName,
          isLocal: bucket.isLocal,
          source: rec.turn.source,
          translation,
          language: bucket.language,
          startedAt: rec.startedAt,
          updatedAt: rec.updatedAt,
          lastTranslationAt: rec.lastTranslationAt,
          phase,
        });
      }
    }

    if (!isSolo) {
      for (const echo of selfEchoTurns) {
        const id = `echo:${echo.turnId}`;
        const phase = computeTurnPhase({
          source: echo.source,
          translation: echo.translation,
          updatedAt: echo.updatedAt,
          lastTranslationAt: echo.lastTranslationAt,
          now,
          pinned: selectedWord?.turnId === id,
        });
        items.push({
          id,
          kind: 'speech',
          speakerIdentity: localParticipant.identity,
          speakerName: displayNameFor(localParticipant),
          isLocal: true,
          isEcho: true,
          echoTargetLanguage: echo.targetLanguage,
          echoListenerName: echo.listenerName,
          source: echo.source,
          translation: echo.translation,
          language: echo.targetLanguage,
          startedAt: echo.startedAt,
          updatedAt: echo.updatedAt,
          lastTranslationAt: echo.lastTranslationAt,
          phase,
        });
      }
    }

    for (const typed of typedItems) {
      const phase = computeTurnPhase({
        source: typed.source,
        translation: typed.translation,
        updatedAt: typed.updatedAt,
        lastTranslationAt: typed.lastTranslationAt,
        now,
        pinned: selectedWord?.turnId === typed.id,
      });
      items.push({ ...typed, phase });
    }

    return mergeGlassTimeline(items);
  }, [speechBuckets, selfEchoTurns, isSolo, localParticipant, typedItems, now, selectedWord?.turnId]);

  const visibleStageItems = React.useMemo(
    () => getVisibleStageItems(fullTimeline, isMobile ? 2 : 3),
    [fullTimeline, isMobile],
  );

  // Select hero video track & secondary participants
  const screenShareTrack = React.useMemo(
    () =>
      videoTracks.find(
        (t): t is TrackReference =>
          isTrackReference(t) &&
          t.source === Track.Source.ScreenShare &&
          !t.publication.isMuted,
      ),
    [videoTracks],
  );

  const cameraTrackFor = React.useCallback(
    (identity: string): TrackReference | undefined =>
      videoTracks.find(
        (t): t is TrackReference =>
          isTrackReference(t) &&
          t.source === Track.Source.Camera &&
          t.participant.identity === identity &&
          !t.publication.isMuted,
      ),
    [videoTracks],
  );

  const heroParticipant: Participant | undefined = React.useMemo(() => {
    if (isSolo) return localParticipant;
    if (pinnedHeroIdentity) {
      const pinned = remoteParticipants.find((p) => p.identity === pinnedHeroIdentity);
      if (pinned) return pinned;
    }
    if (activeSpeakerId) {
      const speaker = remoteParticipants.find((p) => p.identity === activeSpeakerId);
      if (speaker) return speaker;
    }
    return remoteParticipants[0];
  }, [isSolo, localParticipant, pinnedHeroIdentity, activeSpeakerId, remoteParticipants]);

  const heroVideoTrack = screenShareTrack ?? (heroParticipant ? cameraTrackFor(heroParticipant.identity) : undefined);
  const localCameraTrack = cameraTrackFor(localParticipant.identity);

  const secondaryRemotes = React.useMemo(() => {
    if (screenShareTrack) return remoteParticipants;
    return remoteParticipants.filter((p) => p.identity !== heroParticipant?.identity);
  }, [screenShareTrack, remoteParticipants, heroParticipant]);

  const forceChromeVisible =
    chromeVisible ||
    !isMicrophoneEnabled ||
    composerOpen ||
    veilOpen ||
    moreMenuOpen ||
    Boolean(selectedWord) ||
    Boolean(captionError) ||
    isSolo;

  const showScreenShareBtn = (!isMobile && canScreenShare) || isScreenShareEnabled;
  const hideDockForKeyboard = isMobile && composerOpen && keyboardInset > 0;

  const handleCopyLink = () => {
    try {
      const shareUrl = buildShareMeetingUrl(window.location.href, engine);
      navigator.clipboard.writeText(shareUrl).then(() => {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 1800);
      });
    } catch {}
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!veilOpen && e.deltaY < -35 && !selectedWord) {
      setVeilOpen(true);
    }
  };

  const statusDotClass = captionError
    ? styles.statusError
    : captionStatus.startsWith('Live')
      ? styles.statusLive
      : styles.statusConnecting;

  const pillPositionStyle: React.CSSProperties | undefined = pillPos
    ? { left: pillPos.x, top: pillPos.y }
    : undefined;

  return (
    <div
      className={styles.stage}
      onPointerMove={bumpChrome}
      onPointerDown={bumpChrome}
      onWheel={handleWheel}
    >
      {/* Essential LiveKit audio playback */}
      <RoomAudioRenderer />

      {/* Headless caption sessions feeding the Crystallizing Stream */}
      {engine === 'soniox' && localSonioxMic && localSonioxKey && (
        <GlassLocalSonioxBroadcaster
          key={localSonioxKey}
          room={room}
          identity={localSonioxMic.participant.identity}
          track={localSonioxMic.publication.track!.mediaStreamTrack}
          sessionKey={localSonioxKey}
          localTurnListenersRef={localTurnListenersRef}
          onStatus={reportStatus}
        />
      )}
      {engine === 'soniox' &&
        sonioxParticipants.map((participant) => (
          <GlassSonioxCaptionFeed
            key={`glass-soniox-tl:${participant.identity}`}
            room={room}
            sessionKey={`glass-soniox-tl:${participant.identity}`}
            identity={participant.identity}
            speakerName={displayNameFor(participant)}
            isLocal={participant.isLocal}
            listenerIdentity={localParticipant.identity}
            listenerName={displayNameFor(localParticipant)}
            language={language}
            localTurnListenersRef={localTurnListenersRef}
            onStatus={reportStatus}
            onRecords={handleSpeechRecords}
            onRemoteActivity={reportRemoteTurnActivity}
            onEmitEcho={emitEcho}
          />
        ))}
      {engine === 'openai' &&
        captionSources.map(({ participant, publication }, idx) => (
          <GlassCaptionFeed
            key={sessionKeys[idx]}
            sessionKey={sessionKeys[idx]}
            identity={participant.identity}
            speakerName={displayNameFor(participant)}
            isLocal={participant.isLocal}
            listenerIdentity={localParticipant.identity}
            listenerName={displayNameFor(localParticipant)}
            track={publication.track!.mediaStreamTrack}
            language={language}
            onStatus={reportStatus}
            onRecords={handleSpeechRecords}
            onRemoteActivity={reportRemoteTurnActivity}
            onEmitEcho={emitEcho}
          />
        ))}

      {/* Full-bleed Cinema Hero Layer */}
      <div className={styles.heroLayer}>
        {heroVideoTrack ? (
          <VideoTrack
            trackRef={heroVideoTrack}
            className={[
              styles.heroVideo,
              screenShareTrack ? styles.heroVideoContain : '',
              !screenShareTrack && !heroVideoTrack.participant.isLocal
                ? styles.heroVideoUnmirrored
                : '',
              veilOpen
                ? heroVideoTrack.participant.isLocal && !screenShareTrack
                  ? styles.heroVideoDimmed
                  : styles.heroVideoDimmedUnmirrored
                : '',
            ]
              .filter(Boolean)
              .join(' ')}
          />
        ) : (
          <div className={styles.heroAvatarFallback}>
            <div className={styles.heroAvatarOrb}>
              {initialsFor(displayNameFor(heroParticipant))}
            </div>
            <div className={styles.heroAvatarName}>{displayNameFor(heroParticipant)}</div>
            <div className={styles.heroAvatarSub}>
              {isSolo
                ? 'Camera off · share the link to invite someone'
                : 'Camera is turned off'}
            </div>
          </div>
        )}
        <div className={styles.vignette} />
      </div>

      {/* Ambient coral comprehension pulse along bottom viewport edge */}
      <div
        className={[
          styles.ambientEdge,
          comprehensionState === 'translating' ? styles.ambientEdgeTranslating : '',
          comprehensionState === 'landed' ? styles.ambientEdgeLanded : '',
        ]
          .filter(Boolean)
          .join(' ')}
      />

      {/* Top Whisper Bar */}
      <header
        className={`${styles.topBar} ${!forceChromeVisible ? styles.chromeHidden : ''}`}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') hoverChromeRef.current = true;
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') {
            hoverChromeRef.current = false;
            bumpChrome();
          }
        }}
      >
        <div className={styles.topLeft}>
          <div
            className={`${styles.brandMark} ${captionsEnabled ? styles.desktopOnlyInline : ''}`}
          >
            <span className={styles.brandDot} />
            <span>Txat</span>
          </div>

          {captionsEnabled && (
            <div
              className={`${styles.glassPill} ${styles.langPill}`}
              title={captionError || captionStatus}
            >
              <span className={`${styles.statusDot} ${statusDotClass}`} />
              <span className={styles.langLabel}>Read in</span>
              <span className={styles.langSelectWrap}>
                <select
                  aria-label="Your language (read captions in)"
                  className={styles.langSelect}
                  value={language}
                  onChange={(e) => handleLanguageChange(e.target.value)}
                >
                  {captionLanguages.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
                <svg
                  className={styles.langChevron}
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </span>
            </div>
          )}

          {captionError && (
            <button
              type="button"
              className={`${styles.glassPill} ${styles.glassPillActive}`}
              onClick={() => setAttempt((n) => n + 1)}
            >
              Retry<span className={styles.desktopOnlyText}> captions</span>
            </button>
          )}

          <StartAudio
            label={isMobile ? 'Audio' : 'Enable audio'}
            className={styles.glassPill}
          />
        </div>

        <div className={styles.topRight}>
          {captionsEnabled && (
            <button
              type="button"
              className={`${styles.glassPill} ${styles.desktopOnlyInline} ${showOriginal ? styles.glassPillActive : ''}`}
              onClick={() => setShowOriginal((v) => !v)}
              title="Toggle original spoken line under translation"
            >
              Orig
            </button>
          )}

          <button
            type="button"
            className={`${styles.glassPill} ${styles.desktopOnlyInline}`}
            onClick={handleCopyLink}
          >
            {copiedLink ? 'Link copied ✓' : 'Copy link'}
          </button>

          <button
            type="button"
            className={`${styles.glassPill} ${styles.desktopOnlyInline}`}
            onClick={onSwitchToClassic}
            title="Switch back to classic grid view"
          >
            Classic
          </button>

          {/* Compact Mobile Controls */}
          <button
            type="button"
            className={`${styles.glassIconBtn} ${styles.mobileOnlyInline} ${copiedLink ? styles.glassIconBtnSuccess : ''}`}
            onClick={handleCopyLink}
            aria-label={copiedLink ? 'Link copied' : 'Copy invite link'}
            title={copiedLink ? 'Link copied' : 'Copy invite link'}
          >
            {copiedLink ? (
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            ) : (
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
            )}
          </button>

          <button
            type="button"
            className={`${styles.glassIconBtn} ${styles.mobileOnlyInline} ${moreMenuOpen ? styles.glassPillActive : ''}`}
            onClick={() => setMoreMenuOpen((v) => !v)}
            aria-label="More meeting options"
            aria-expanded={moreMenuOpen}
            aria-haspopup="menu"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="1" />
              <circle cx="19" cy="12" r="1" />
              <circle cx="5" cy="12" r="1" />
            </svg>
          </button>
        </div>
      </header>

      {/* Mobile Overflow Menu */}
      {moreMenuOpen && (
        <>
          <div
            className={styles.moreMenuBackdrop}
            onClick={() => setMoreMenuOpen(false)}
          />
          <div
            className={styles.moreMenu}
            role="menu"
            aria-label="Meeting options"
          >
            <div className={styles.moreMenuHeader}>
              <span className={styles.moreMenuBrand}>
                <span className={styles.brandDot} />
                Txat
              </span>
              <span className={styles.moreMenuStatus}>
                {captionError || captionStatus}
              </span>
            </div>

            {captionsEnabled && (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={showOriginal}
                className={styles.moreMenuItem}
                onClick={() => setShowOriginal((v) => !v)}
              >
                <span>Show original text</span>
                <span
                  className={`${styles.moreMenuToggle} ${showOriginal ? styles.moreMenuToggleOn : ''}`}
                >
                  <span className={styles.moreMenuToggleKnob} />
                </span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              className={styles.moreMenuItem}
              onClick={() => {
                handleCopyLink();
                setTimeout(() => setMoreMenuOpen(false), 600);
              }}
            >
              <span>{copiedLink ? 'Invite link copied ✓' : 'Copy invite link'}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className={styles.moreMenuItem}
              onClick={() => {
                setMoreMenuOpen(false);
                onSwitchToClassic();
              }}
            >
              <span>Classic grid view</span>
            </button>

            {captionError && (
              <button
                type="button"
                role="menuitem"
                className={`${styles.moreMenuItem} ${styles.moreMenuItemAccent}`}
                onClick={() => {
                  setAttempt((n) => n + 1);
                  setMoreMenuOpen(false);
                }}
              >
                <span>Retry captions</span>
              </button>
            )}
          </div>
        </>
      )}

      {/* Secondary Participants Strip (3+ participants or screen share) */}
      {secondaryRemotes.length > 0 && (
        <div className={styles.secondaryStrip}>
          {secondaryRemotes.map((p) => {
            const cam = cameraTrackFor(p.identity);
            const speaking = p.isSpeaking;
            return (
              <button
                key={p.identity}
                type="button"
                className={`${styles.secondaryTile} ${speaking ? styles.secondaryTileSpeaking : ''}`}
                onClick={() => setPinnedHeroIdentity(p.identity)}
                title={`Focus on ${displayNameFor(p)}`}
              >
                {cam ? (
                  <VideoTrack trackRef={cam} className={styles.secondaryTileVideo} />
                ) : (
                  <div className={styles.selfPillFallback} style={{ fontSize: 18 }}>
                    {initialsFor(displayNameFor(p))}
                  </div>
                )}
                <span className={styles.secondaryTileName}>{displayNameFor(p)}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Shared Word Spotlight from peer */}
      {sharedSpotlight && (
        <SharedSpotlightToast
          spotlight={sharedSpotlight}
          onDismiss={() => setSharedSpotlight(null)}
        />
      )}

      {/* Draggable Floating Self Pill (visible whenever a remote participant is present) */}
      {!isSolo && (
        <div
          ref={pillRef}
          className={[
            styles.selfPill,
            !pillPos ? styles.selfPillDefault : '',
            !pillPos && secondaryRemotes.length > 0 ? styles.selfPillBelowStrip : '',
            comprehensionState === 'translating' ? styles.selfPillTranslating : '',
            comprehensionState === 'landed' ? styles.selfPillLanded : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={pillPositionStyle}
          onPointerDown={onPillPointerDown}
          onPointerMove={onPillPointerMove}
          onPointerUp={onPillPointerUp}
          title="Drag to move your video"
        >
          {localCameraTrack ? (
            <VideoTrack trackRef={localCameraTrack} className={styles.selfPillVideo} />
          ) : (
            <div className={styles.selfPillFallback}>
              {initialsFor(displayNameFor(localParticipant))}
            </div>
          )}
          <div className={styles.selfPillBadge}>
            <span
              className={`${styles.selfPillLabel} ${
                isMobile && (comprehensionState === 'translating' || comprehensionState === 'landed')
                  ? styles.selfPillLabelHiddenMobile
                  : ''
              }`}
            >
              {isMicrophoneEnabled ? 'You' : 'Muted'}
            </span>
            {comprehensionState === 'translating' && (
              <span className={styles.pulseBadge} title={`Translating for ${listenerName || 'peer'}`}>
                Translating
              </span>
            )}
            {comprehensionState === 'landed' && (
              <span className={`${styles.pulseBadge} ${styles.pulseBadgeLanded}`}>
                Landed
              </span>
            )}
          </div>
        </div>
      )}

      {/* Eye-Line Crystallizing Speech + Unified Inline Composer */}
      {!veilOpen && (
        <CrystallizingStream
          items={visibleStageItems}
          showOriginal={showOriginal}
          showSpeakerNames={humanParticipants.length > 2}
          selectedWord={selectedWord}
          onSelectWord={(ctx) => setSelectedWord(ctx)}
          composerOpen={composerOpen}
          composerText={composerText}
          composerSending={composerSending}
          onComposerTextChange={setComposerText}
          onComposerSubmit={handleSendTyped}
          onComposerClose={() => setComposerOpen(false)}
          bottomLiftPx={composerOpen && keyboardInset > 0 ? keyboardInset + 12 : 0}
        />
      )}

      {/* Subtle discovery hint when chrome is visible and stream is quiet */}
      {!veilOpen && !composerOpen && visibleStageItems.length === 0 && (
        <div className={`${styles.hintBar} ${!forceChromeVisible ? styles.chromeHidden : ''}`}>
          {isSolo
            ? 'Speak to preview crystallizing captions · press / to type · hold Space for Memory Veil'
            : 'Tap any translated word to bridge nuance · press / to type · scroll up for Memory Veil'}
        </div>
      )}

      {/* Bottom Floating Glass Dock */}
      <nav
        aria-label="Meeting controls"
        className={`${styles.dock} ${!forceChromeVisible || hideDockForKeyboard ? styles.chromeHiddenBottom : ''}`}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') hoverChromeRef.current = true;
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') {
            hoverChromeRef.current = false;
            bumpChrome();
          }
        }}
      >
        <button
          type="button"
          className={`${styles.dockBtn} ${!isMicrophoneEnabled ? styles.dockBtnOff : ''}`}
          onClick={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
          aria-label={isMicrophoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
          title={isMicrophoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
        >
          {isMicrophoneEnabled ? (
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" x2="12" y1="19" y2="22" />
            </svg>
          ) : (
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="2" x2="22" y1="2" y2="22" />
              <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" />
              <path d="M5 10v2a7 7 0 0 0 12 5" />
              <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
              <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
              <line x1="12" x2="12" y1="19" y2="22" />
            </svg>
          )}
        </button>

        <button
          type="button"
          className={`${styles.dockBtn} ${!isCameraEnabled ? styles.dockBtnOff : ''}`}
          onClick={() => localParticipant.setCameraEnabled(!isCameraEnabled)}
          aria-label={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
          title={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
        >
          {isCameraEnabled ? (
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m22 8-6 4 6 4V8Z" />
              <rect width="14" height="12" x="2" y="6" rx="2" ry="2" />
            </svg>
          ) : (
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.66 6H14a2 2 0 0 1 2 2v2.34l1 1L22 8v8" />
              <path d="M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2l10 10Z" />
              <line x1="2" x2="22" y1="2" y2="22" />
            </svg>
          )}
        </button>

        {showScreenShareBtn && (
          <button
            type="button"
            className={`${styles.dockBtn} ${isScreenShareEnabled ? styles.dockBtnActive : ''}`}
            onClick={() => localParticipant.setScreenShareEnabled(!isScreenShareEnabled)}
            aria-label={isScreenShareEnabled ? 'Stop sharing screen' : 'Share screen'}
            title={isScreenShareEnabled ? 'Stop sharing screen' : 'Share screen'}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect width="20" height="14" x="2" y="3" rx="2" />
              <line x1="8" x2="16" y1="21" y2="21" />
              <line x1="12" x2="12" y1="17" y2="21" />
            </svg>
          </button>
        )}

        <span className={styles.dockDivider} />

        <button
          type="button"
          className={`${styles.dockBtn} ${composerOpen ? styles.dockBtnActive : ''}`}
          onClick={() => setComposerOpen((v) => !v)}
          aria-label="Type into live stream"
          title="Type into live stream (/)"
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        </button>

        <button
          type="button"
          className={`${styles.dockBtn} ${veilOpen ? styles.dockBtnActive : ''}`}
          onClick={() => setVeilOpen((v) => !v)}
          aria-label="Open Memory Veil history"
          title="Memory Veil history (H or hold Space)"
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M12 7v5l4 2" />
          </svg>
        </button>

        <span className={styles.dockDivider} />

        <button
          type="button"
          className={`${styles.dockBtn} ${styles.dockBtnLeave}`}
          onClick={() => {
            room.disconnect().catch(() => void 0);
            onLeave();
          }}
          aria-label="Leave meeting"
          title="Leave meeting"
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
            <line x1="22" x2="2" y1="2" y2="22" />
          </svg>
        </button>
      </nav>

      {/* Pull-Down Bilingual Memory Veil */}
      {veilOpen && (
        <MemoryVeil
          items={fullTimeline}
          selectedWord={selectedWord}
          onSelectWord={(ctx) => setSelectedWord(ctx)}
          onClose={() => setVeilOpen(false)}
        />
      )}

      {/* Private Word Bridge Popover */}
      {selectedWord && (
        <WordBridgePopover
          selection={selectedWord}
          targetLanguage={language}
          onClose={() => setSelectedWord(null)}
          onShareSpotlight={handleShareSpotlight}
          onUseRephrase={(phrase) => {
            setVeilOpen(false);
            setComposerOpen(true);
            setComposerText(phrase);
          }}
        />
      )}
    </div>
  );
}
