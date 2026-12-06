import { NextRequest, NextResponse } from 'next/server';
import { getCaptionLanguageName } from '@/lib/captionLanguages';

export const runtime = 'nodejs';

const DEFAULT_TRANSLATE_MODEL = process.env.OPENAI_TRANSLATE_MODEL || 'gpt-6-luna';
const CAPTION_TRANSLATE_MODEL =
  process.env.OPENAI_CAPTION_TRANSLATE_MODEL || DEFAULT_TRANSLATE_MODEL;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { text, target, context, mode, sourceLang } = body || {};
    if (!text || !target) {
      return new NextResponse('Missing text or target', { status: 400 });
    }
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return new NextResponse('Missing OPENAI_API_KEY', { status: 500 });

    const isCaption = mode === 'caption';
    const model = isCaption ? CAPTION_TRANSLATE_MODEL : DEFAULT_TRANSLATE_MODEL;
    const targetName = getCaptionLanguageName(String(target));

    const recentContext = Array.isArray(context)
      ? context
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(-5)
      : [];

    const systemContent = isCaption
      ? [
          `You are a live video-call caption translator. Translate the speaker's latest spoken utterance naturally and idiomatically into ${targetName}.`,
          'Preserve conversational tone, register, intent, names, and technical terms.',
          'If the utterance is already completely in the target language, return it cleanly as spoken.',
          'If recent conversation context is provided, use it only to disambiguate pronouns, references, and tone—never translate or repeat the context itself.',
          'Return only the translated utterance with no quotes, labels, or commentary.',
        ].join(' ')
      : `Translate the following text to ${targetName}. Return only the translation.`;

    const userContent =
      isCaption && recentContext.length > 0
        ? [
            'Recent context (do not translate):',
            ...recentContext.map((line) => `- ${line}`),
            '',
            sourceLang ? `Utterance to translate (detected: ${sourceLang}):` : 'Utterance to translate:',
            String(text),
          ].join('\n')
        : String(text);

    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemContent },
          { role: 'user', content: userContent },
        ],
        ...(model === 'gpt-6-luna' && { reasoning_effort: 'none' }),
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
