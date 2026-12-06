'use client';

import React from 'react';
import { Room, RoomEvent } from 'livekit-client';
import type { TranscriptSide } from './startCaptionSession';

export const GLASS_SYNC_TOPIC = 'txat.glass.sync';
export const GLASS_CHAT_TOPIC = 'txat.glass.chat';
export const GLASS_SPOTLIGHT_TOPIC = 'txat.glass.spotlight';

export type ComprehensionState = 'idle' | 'translating' | 'landed';

export type SyncPacket = {
  type: 'translating' | 'landed';
  speaker: string;
  turnStart: number;
  listenerName?: string;
};

export type GlassChatPacket = {
  id: string;
  senderIdentity: string;
  senderName: string;
  source: string;
  sourceLanguage?: string;
  sentAt: number;
};

export type GlassSpotlightPacket =
  | {
      type: 'open';
      id: string;
      word: string;
      translatedSentence: string;
      sourceSentence: string;
      originalPhrase?: string;
      literal?: string;
      nuance?: string;
      rephrases?: string[];
      fromName: string;
      fromIdentity: string;
    }
  | {
      type: 'dismiss';
      id: string;
    };

export const TRANSLATING_SAFETY_TIMEOUT_MS = 4500;
export const LANDED_HOLD_MS = 1200;
export const TRANSLATING_THROTTLE_MS = 350;
export const LANDED_QUIET_DELAY_MS = 650;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodePacket<T>(payload: T): Uint8Array {
  return encoder.encode(JSON.stringify(payload));
}

export function decodePacket<T>(bytes: Uint8Array): T | null {
  try {
    return JSON.parse(decoder.decode(bytes)) as T;
  } catch {
    return null;
  }
}

export function reduceComprehensionState(
  current: ComprehensionState,
  event: 'translating' | 'landed' | 'timeout',
): ComprehensionState {
  if (event === 'translating') return 'translating';
  if (event === 'landed') return current === 'idle' ? 'idle' : 'landed';
  return 'idle';
}

export function useComprehensionSync(room: Room) {
  const [comprehensionState, setComprehensionState] =
    React.useState<ComprehensionState>('idle');
  const [listenerName, setListenerName] = React.useState<string | undefined>(undefined);

  const safetyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const landedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Outbound tracking per remote speaker
  const lastEmitRef = React.useRef<Map<string, number>>(new Map());
  const quietTimersRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  const clearInboundTimers = React.useCallback(() => {
    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    if (landedTimerRef.current) {
      clearTimeout(landedTimerRef.current);
      landedTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    const quietTimers = quietTimersRef.current;
    const onData = (
      payload: Uint8Array,
      participant?: { name?: string; identity?: string },
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic !== GLASS_SYNC_TOPIC) return;
      const packet = decodePacket<SyncPacket>(payload);
      if (!packet || packet.speaker !== room.localParticipant.identity) return;

      clearInboundTimers();
      if (packet.listenerName || participant?.name) {
        setListenerName(packet.listenerName || participant?.name);
      }

      if (packet.type === 'translating') {
        setComprehensionState((prev) => reduceComprehensionState(prev, 'translating'));
        safetyTimerRef.current = setTimeout(() => {
          setComprehensionState('idle');
        }, TRANSLATING_SAFETY_TIMEOUT_MS);
      } else if (packet.type === 'landed') {
        setComprehensionState((prev) => reduceComprehensionState(prev, 'landed'));
        landedTimerRef.current = setTimeout(() => {
          setComprehensionState('idle');
        }, LANDED_HOLD_MS);
      }
    };

    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
      clearInboundTimers();
      for (const timer of quietTimers.values()) {
        clearTimeout(timer);
      }
      quietTimers.clear();
    };
  }, [room, clearInboundTimers]);

  const publishSync = React.useCallback(
    (packet: SyncPacket) => {
      if (room.state !== 'connected') return;
      try {
        void room.localParticipant
          .publishData(encodePacket(packet), {
            reliable: false,
            topic: GLASS_SYNC_TOPIC,
          })
          .catch(() => void 0);
      } catch {
        // Ignore transient publish errors during reconnect
      }
    },
    [room],
  );

  const reportRemoteTurnActivity = React.useCallback(
    (speakerIdentity: string, side: TranscriptSide, turnStart: number) => {
      if (!speakerIdentity || speakerIdentity === room.localParticipant.identity) {
        return;
      }

      const now = Date.now();
      const myName = room.localParticipant.name || undefined;

      if (side === 'source') {
        const prevQuiet = quietTimersRef.current.get(speakerIdentity);
        if (prevQuiet) {
          clearTimeout(prevQuiet);
          quietTimersRef.current.delete(speakerIdentity);
        }
        const lastSent = lastEmitRef.current.get(speakerIdentity) ?? 0;
        if (now - lastSent >= TRANSLATING_THROTTLE_MS) {
          lastEmitRef.current.set(speakerIdentity, now);
          publishSync({
            type: 'translating',
            speaker: speakerIdentity,
            turnStart,
            listenerName: myName,
          });
        }
        return;
      }

      // Translation delta arrived: schedule a quiet check to signal 'landed'
      const prevQuiet = quietTimersRef.current.get(speakerIdentity);
      if (prevQuiet) clearTimeout(prevQuiet);
      const timer = setTimeout(() => {
        quietTimersRef.current.delete(speakerIdentity);
        publishSync({
          type: 'landed',
          speaker: speakerIdentity,
          turnStart,
          listenerName: myName,
        });
      }, LANDED_QUIET_DELAY_MS);
      quietTimersRef.current.set(speakerIdentity, timer);
    },
    [room, publishSync],
  );

  return {
    comprehensionState,
    listenerName,
    reportRemoteTurnActivity,
  };
}
