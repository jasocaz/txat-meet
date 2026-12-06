import { describe, expect, it } from 'vitest';
import {
  decodePacket,
  encodePacket,
  reduceComprehensionState,
  type SyncPacket,
} from './useComprehensionSync';

describe('useComprehensionSync helpers', () => {
  it('encodes and decodes sync packets losslessly', () => {
    const packet: SyncPacket = {
      type: 'translating',
      speaker: 'alice__1234',
      turnStart: 4200,
      listenerName: 'Bob',
    };
    const bytes = encodePacket(packet);
    expect(decodePacket<SyncPacket>(bytes)).toEqual(packet);
  });

  it('returns null for corrupted bytes', () => {
    const bad = new TextEncoder().encode('{not-json');
    expect(decodePacket(bad)).toBeNull();
  });

  it('transitions comprehension state safely', () => {
    expect(reduceComprehensionState('idle', 'translating')).toBe('translating');
    expect(reduceComprehensionState('translating', 'landed')).toBe('landed');
    expect(reduceComprehensionState('landed', 'timeout')).toBe('idle');
    // Receiving landed while already idle should stay idle
    expect(reduceComprehensionState('idle', 'landed')).toBe('idle');
  });
});
