import { expect, it } from 'vitest';
import {
  DEFAULT_CAPTION_ENGINE,
  parseCaptionEngine,
  resolveRoomCaptionEngine,
} from './captionEngine';

it('defaults to soniox when no engine is specified', () => {
  expect(DEFAULT_CAPTION_ENGINE).toBe('soniox');
  expect(resolveRoomCaptionEngine(null, [])).toBe('soniox');
  expect(parseCaptionEngine('invalid')).toBeUndefined();
});

it('applies the host engine to joiners who connect by meeting ID without a URL param', () => {
  const participants = [
    { attributes: { 'txat.captions': '1', 'txat.engine': 'openai', 'txat.engine_host': '1' } },
    { attributes: { 'txat.captions': '1' } },
  ];
  expect(resolveRoomCaptionEngine(undefined, participants)).toBe('openai');
});

it('prefers the host engine over a conflicting participant attribute or URL param', () => {
  const participants = [
    { attributes: { 'txat.engine': 'soniox' } },
    { attributes: { 'txat.engine': 'openai', 'txat.engine_host': '1' } },
  ];
  expect(resolveRoomCaptionEngine('soniox', participants)).toBe('openai');
});

it('uses the URL engine when no participant has announced one yet', () => {
  expect(resolveRoomCaptionEngine('openai', [{ attributes: { 'txat.captions': '1' } }])).toBe(
    'openai',
  );
});
