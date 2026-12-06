'use client';

import React from 'react';
import { Room, RoomEvent } from 'livekit-client';
import { captionLanguages } from './captionLanguages';

export const CAPTION_ECHO_TOPIC = 'txat.caption.echo';
export const ECHO_THROTTLE_MS = 180;

export type CaptionEchoPacket = {
  turnId: string;
  speakerIdentity: string;
  listenerIdentity: string;
  listenerName?: string;
  targetLanguage: string;
  source: string;
  translation: string;
  turnStart: number;
  updatedAt: number;
};

export type SelfEchoTurn = {
  turnId: string;
  listenerIdentity: string;
  listenerName: string;
  targetLanguage: string;
  source: string;
  translation: string;
  startedAt: number;
  updatedAt: number;
  lastTranslationAt?: number;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeEchoPacket(packet: CaptionEchoPacket): Uint8Array {
  return encoder.encode(JSON.stringify(packet));
}

export function decodeEchoPacket(bytes: Uint8Array): CaptionEchoPacket | null {
  try {
    const parsed = JSON.parse(decoder.decode(bytes)) as Partial<CaptionEchoPacket>;
    if (
      !parsed ||
      typeof parsed.turnId !== 'string' ||
      typeof parsed.speakerIdentity !== 'string' ||
      typeof parsed.targetLanguage !== 'string'
    ) {
      return null;
    }
    return {
      turnId: parsed.turnId,
      speakerIdentity: parsed.speakerIdentity,
      listenerIdentity: String(parsed.listenerIdentity || ''),
      listenerName: parsed.listenerName ? String(parsed.listenerName) : undefined,
      targetLanguage: parsed.targetLanguage,
      source: String(parsed.source || ''),
      translation: String(parsed.translation || ''),
      turnStart: Number(parsed.turnStart || 0),
      updatedAt: Number(parsed.updatedAt || Date.now()),
    };
  } catch {
    return null;
  }
}

export function languageShortName(code: string): string {
  const found = captionLanguages.find(([c]) => c === code);
  return found ? found[1] : code.toUpperCase();
}

export function upsertSelfEchoTurn(
  prev: SelfEchoTurn[],
  packet: CaptionEchoPacket,
  now: number,
  maxTurns = 60,
): SelfEchoTurn[] {
  const hasText = packet.source.trim().length > 0 || packet.translation.trim().length > 0;
  if (!hasText) return prev;

  const idx = prev.findIndex((t) => t.turnId === packet.turnId);
  if (idx === -1) {
    const created: SelfEchoTurn = {
      turnId: packet.turnId,
      listenerIdentity: packet.listenerIdentity,
      listenerName: packet.listenerName || 'Partner',
      targetLanguage: packet.targetLanguage,
      source: packet.source,
      translation: packet.translation,
      startedAt: now,
      updatedAt: now,
      lastTranslationAt: packet.translation.trim() ? now : undefined,
    };
    return [...prev, created].slice(-maxTurns);
  }

  const existing = prev[idx];
  const translationChanged = packet.translation !== existing.translation;
  const next = prev.slice();
  next[idx] = {
    ...existing,
    listenerName: packet.listenerName || existing.listenerName,
    targetLanguage: packet.targetLanguage,
    source: packet.source,
    translation: packet.translation,
    updatedAt: now,
    lastTranslationAt:
      translationChanged && packet.translation.trim()
        ? now
        : existing.lastTranslationAt,
  };
  return next;
}

/**
 * Throttled broadcaster (with trailing flush) so the listener's existing
 * OpenAI caption session echoes back the captured source + translation to
 * the speaker with zero extra API calls.
 */
export function createCaptionEchoBroadcaster(room: Room) {
  const lastSentByTurn = new Map<string, number>();
  const pendingByTurn = new Map<string, CaptionEchoPacket>();
  const timersByTurn = new Map<string, ReturnType<typeof setTimeout>>();

  const sendNow = (packet: CaptionEchoPacket) => {
    if (room.state !== 'connected') return;
    lastSentByTurn.set(packet.turnId, Date.now());
    try {
      void room.localParticipant
        .publishData(encodeEchoPacket(packet), {
          reliable: true,
          topic: CAPTION_ECHO_TOPIC,
        })
        .catch(() => void 0);
    } catch {
      // Ignore transient disconnect errors
    }
  };

  const emit = (packet: CaptionEchoPacket) => {
    if (!packet.speakerIdentity || packet.speakerIdentity === room.localParticipant.identity) {
      return;
    }
    const now = Date.now();
    const lastSent = lastSentByTurn.get(packet.turnId) ?? 0;
    const elapsed = now - lastSent;

    if (elapsed >= ECHO_THROTTLE_MS) {
      const pendingTimer = timersByTurn.get(packet.turnId);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        timersByTurn.delete(packet.turnId);
      }
      pendingByTurn.delete(packet.turnId);
      sendNow(packet);
      return;
    }

    pendingByTurn.set(packet.turnId, packet);
    if (!timersByTurn.has(packet.turnId)) {
      const wait = Math.max(20, ECHO_THROTTLE_MS - elapsed);
      const timer = setTimeout(() => {
        timersByTurn.delete(packet.turnId);
        const latest = pendingByTurn.get(packet.turnId);
        pendingByTurn.delete(packet.turnId);
        if (latest) sendNow(latest);
      }, wait);
      timersByTurn.set(packet.turnId, timer);
    }
  };

  const dispose = () => {
    for (const timer of timersByTurn.values()) {
      clearTimeout(timer);
    }
    timersByTurn.clear();
    pendingByTurn.clear();
    lastSentByTurn.clear();
  };

  return { emit, dispose };
}

/**
 * Subscribes to echoed captures of the local participant's own speech
 * sent back by remote listeners.
 */
export function useSelfEchoTurns(room: Room): SelfEchoTurn[] {
  const [turns, setTurns] = React.useState<SelfEchoTurn[]>([]);

  React.useEffect(() => {
    const onData = (
      payload: Uint8Array,
      participant?: { name?: string; identity?: string },
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic !== CAPTION_ECHO_TOPIC) return;
      const packet = decodeEchoPacket(payload);
      if (!packet) return;
      if (packet.speakerIdentity !== room.localParticipant.identity) return;

      const enriched: CaptionEchoPacket = {
        ...packet,
        listenerIdentity: packet.listenerIdentity || participant?.identity || '',
        listenerName: packet.listenerName || participant?.name || undefined,
      };
      setTurns((prev) => upsertSelfEchoTurn(prev, enriched, Date.now()));
    };

    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room]);

  return turns;
}
