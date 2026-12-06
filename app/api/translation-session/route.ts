import { supportsCaptionLanguage } from '@/lib/captionLanguages';

export async function POST(request: Request) {
  const { language } = await request.json().catch(() => ({})) ?? {};
  if (!supportsCaptionLanguage(language)) {
    return Response.json({ error: 'Choose a supported caption language.' }, { status: 400 });
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return Response.json({ error: 'OpenAI API key missing.' }, { status: 503 });

  const response = await fetch('https://api.openai.com/v1/realtime/translations/client_secrets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      session: {
        model: 'gpt-realtime-translate',
        audio: {
          input: { transcription: { model: 'gpt-realtime-whisper' } },
          output: { language },
        },
      },
    }),
    cache: 'no-store',
  });
  const result = await response.json();
  if (!response.ok || typeof result.value !== 'string') {
    console.error('[translation-session]', response.status, result.error?.code);
    return Response.json({ error: result.error?.message || 'Could not start live captions.' },
      { status: response.ok ? 502 : response.status });
  }
  return Response.json({ value: result.value }, { headers: { 'Cache-Control': 'no-store' } });
}
