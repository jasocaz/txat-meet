import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

const DEFAULT_TRANSLATE_MODEL = process.env.OPENAI_TRANSLATE_MODEL || 'gpt-6-luna';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { text, target } = body || {};
    if (!text || !target) {
      return new NextResponse('Missing text or target', { status: 400 });
    }
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return new NextResponse('Missing OPENAI_API_KEY', { status: 500 });

    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: DEFAULT_TRANSLATE_MODEL,
        messages: [
          { role: 'system', content: `Translate the following text to ${target}. Return only the translation.` },
          { role: 'user', content: text },
        ],
        ...(DEFAULT_TRANSLATE_MODEL === 'gpt-6-luna' && { reasoning_effort: 'none' }),
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return new NextResponse(`OpenAI translate error: ${errText}`, { status: 502 });
    }
    const data = await resp.json();
    const choice = data?.choices?.[0];
    const translated = choice?.message?.content?.trim();
    if (choice?.finish_reason !== 'stop' || !translated) {
      return new NextResponse('Incomplete translation', { status: 502 });
    }
    return NextResponse.json({ translated });
  } catch (e: any) {
    return new NextResponse(e?.message || 'Translate route error', { status: 500 });
  }
}
