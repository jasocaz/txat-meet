import { describe, expect, it } from 'vitest';
import {
  decodeEchoPacket,
  encodeEchoPacket,
  languageShortName,
  upsertSelfEchoTurn,
  type CaptionEchoPacket,
} from './captionEcho';

describe('captionEcho protocol', () => {
  it('encodes and decodes caption echo packets losslessly', () => {
    const packet: CaptionEchoPacket = {
      turnId: 'bob:track1:es:0:1200',
      speakerIdentity: 'alice__1234',
      listenerIdentity: 'bob__5678',
      listenerName: 'Bob',
      targetLanguage: 'es',
      source: 'Can you hear me clearly?',
      translation: '¿Me escuchas bien?',
      turnStart: 1200,
      updatedAt: 5000,
    };
    const bytes = encodeEchoPacket(packet);
    expect(decodeEchoPacket(bytes)).toEqual(packet);
  });

  it('rejects malformed packets cleanly', () => {
    expect(decodeEchoPacket(new TextEncoder().encode('nope'))).toBeNull();
    expect(decodeEchoPacket(new TextEncoder().encode('{}'))).toBeNull();
  });

  it('upserts and updates the same turn in place without duplicating', () => {
    const first: CaptionEchoPacket = {
      turnId: 't-1',
      speakerIdentity: 'alice',
      listenerIdentity: 'bob',
      listenerName: 'Bob',
      targetLanguage: 'es',
      source: 'Hello there',
      translation: '',
      turnStart: 0,
      updatedAt: 1000,
    };
    const state1 = upsertSelfEchoTurn([], first, 1000);
    expect(state1).toHaveLength(1);
    expect(state1[0].source).toBe('Hello there');
    expect(state1[0].lastTranslationAt).toBeUndefined();

    const second: CaptionEchoPacket = {
      ...first,
      source: 'Hello there, friend',
      translation: 'Hola, amigo',
      updatedAt: 1400,
    };
    const state2 = upsertSelfEchoTurn(state1, second, 1400);
    expect(state2).toHaveLength(1);
    expect(state2[0].startedAt).toBe(1000);
    expect(state2[0].updatedAt).toBe(1400);
    expect(state2[0].lastTranslationAt).toBe(1400);
    expect(state2[0].translation).toBe('Hola, amigo');
  });

  it('formats supported language names cleanly', () => {
    expect(languageShortName('es')).toBe('Spanish');
    expect(languageShortName('ja')).toBe('Japanese');
  });
});
