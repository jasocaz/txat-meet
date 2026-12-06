import { NextRequest, NextResponse } from 'next/server';
import { captionLanguages } from '@/lib/captionLanguages';

export const runtime = 'nodejs';

const DEFAULT_TRANSLATE_MODEL = process.env.OPENAI_TRANSLATE_MODEL || 'gpt-6-luna';

type NuanceResponse = {
  originalPhrase: string;
  literal: string;
  nuance: string;
  rephrases: string[];
};

function languageName(code: string): string {
  const found = captionLanguages.find(([c]) => c === code);
  return found ? found[1] : code || 'English';
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { word, translatedSentence, sourceSentence, targetLanguage } = body || {};

    if (!word || typeof word !== 'string') {
      return NextResponse.json({ error: 'Missing word' }, { status: 400 });
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'Missing OPENAI_API_KEY' }, { status: 500 });
    }

    const explainIn = languageName(String(targetLanguage || 'en'));
    const systemPrompt = [
      `You help two people in a live bilingual video conversation quickly clarify a word or idiom.`,
      `Write your explanations in ${explainIn}.`,
      `Return ONLY valid JSON with keys:`,
      `- "originalPhrase": the corresponding word or short phrase from the original sentence (or the tapped word if unavailable).`,
      `- "literal": a very short literal meaning (3-8 words).`,
      `- "nuance": one concise, warm sentence explaining tone, idiom, or cultural nuance in context (max 22 words).`,
      `- "rephrases": an array of 2 short natural alternative ways to express the idea in ${explainIn}.`,
    ].join(' ');

    const userPrompt = [
      `Tapped word: "${word.trim()}"`,
      translatedSentence ? `Translated sentence: "${String(translatedSentence).trim()}"` : '',
      sourceSentence ? `Original sentence: "${String(sourceSentence).trim()}"` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: DEFAULT_TRANSLATE_MODEL,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        ...(DEFAULT_TRANSLATE_MODEL === 'gpt-6-luna' && { reasoning_effort: 'none' }),
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return NextResponse.json(
        { error: `Nuance lookup failed: ${errText.slice(0, 200)}` },
        { status: 502 },
      );
    }

    const data = await resp.json();
    const raw = data?.choices?.[0]?.message?.content?.trim();
    if (!raw) {
      return NextResponse.json({ error: 'Empty nuance response' }, { status: 502 });
    }

    const parsed = JSON.parse(raw) as Partial<NuanceResponse>;
    const result: NuanceResponse = {
      originalPhrase: String(parsed.originalPhrase || word).trim(),
      literal: String(parsed.literal || '').trim(),
      nuance: String(parsed.nuance || '').trim(),
      rephrases: Array.isArray(parsed.rephrases)
        ? parsed.rephrases.map((item) => String(item).trim()).filter(Boolean).slice(0, 2)
        : [],
    };

    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json(
      { error: e?.message || 'Nuance route error' },
      { status: 500 },
    );
  }
}
