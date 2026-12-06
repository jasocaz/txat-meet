export const runtime = 'nodejs';

const DEFAULT_SONIOX_MODEL = process.env.SONIOX_STT_MODEL || 'stt-rt-v6';

export async function POST() {
  const apiKey = process.env.SONIOX_API_KEY?.trim();
  if (!apiKey) {
    return Response.json(
      { error: 'Soniox API key missing. Set SONIOX_API_KEY in the server environment and redeploy.' },
      { status: 503 },
    );
  }

  const response = await fetch('https://api.soniox.com/v1/auth/temporary-api-key', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      usage_type: 'transcribe_websocket',
      expires_in_seconds: 60,
      single_use: true,
      max_session_duration_seconds: 18000,
    }),
    cache: 'no-store',
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.api_key !== 'string') {
    console.error('[soniox-session]', response.status, result.error_type || result.error);
    return Response.json(
      { error: result.error_message || result.message || 'Could not start Soniox caption session.' },
      { status: response.ok ? 502 : response.status },
    );
  }

  return Response.json(
    { apiKey: result.api_key, model: DEFAULT_SONIOX_MODEL },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
