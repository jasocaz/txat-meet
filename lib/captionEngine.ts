export type CaptionEngine = 'soniox' | 'openai';

export const DEFAULT_CAPTION_ENGINE: CaptionEngine = 'soniox';

export const CAPTION_ENGINES: ReadonlyArray<{
  value: CaptionEngine;
  label: string;
  description: string;
}> = [
  {
    value: 'soniox',
    label: 'Soniox + GPT (Default · Recommended)',
    description: 'Speaker-side streaming STT + contextual GPT translation (~20x lower cost)',
  },
  {
    value: 'openai',
    label: 'OpenAI Realtime (Legacy)',
    description: 'Listener-side gpt-realtime-translate + gpt-realtime-whisper',
  },
];

export function parseCaptionEngine(value: unknown): CaptionEngine | undefined {
  return value === 'soniox' || value === 'openai' ? value : undefined;
}

export function getCaptionEngineLabel(engine: CaptionEngine): string {
  return engine === 'soniox' ? 'Soniox + GPT' : 'OpenAI Realtime';
}

export function buildShareMeetingUrl(href: string, activeEngine: CaptionEngine): string {
  const url = new URL(href);
  url.searchParams.delete('host');
  url.searchParams.delete('ui');
  if (url.searchParams.get('captions') === '1') {
    url.searchParams.set('engine', activeEngine);
  }
  return url.toString();
}

/**
 * Resolves the active caption engine for everyone in a room.
 * Precedence:
 * 1. Host's room-wide engine attribute (`txat.engine_host === '1'`)
 * 2. Any participant's explicit `txat.engine` attribute (e.g., from an invite link)
 * 3. Current URL's explicit `engine` query param
 * 4. Default (`soniox`)
 */
export function resolveRoomCaptionEngine(
  urlEngine: unknown,
  participants: ReadonlyArray<{ attributes?: Record<string, string | undefined> }>,
): CaptionEngine {
  let hostEngine: CaptionEngine | undefined;
  let participantEngine: CaptionEngine | undefined;

  for (const participant of participants) {
    const attrs = participant.attributes;
    const engine = parseCaptionEngine(attrs?.['txat.engine']);
    if (!engine) continue;
    if (attrs?.['txat.engine_host'] === '1') {
      hostEngine = engine;
      break;
    }
    if (!participantEngine) {
      participantEngine = engine;
    }
  }

  return hostEngine ?? participantEngine ?? parseCaptionEngine(urlEngine) ?? DEFAULT_CAPTION_ENGINE;
}
