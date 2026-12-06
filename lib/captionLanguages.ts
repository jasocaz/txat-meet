export const captionLanguages = [
  ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'],
  ['pt', 'Portuguese'], ['ja', 'Japanese'], ['zh', 'Chinese'],
] as const;

export function supportsCaptionLanguage(value: unknown): value is string {
  return captionLanguages.some(([code]) => code === value);
}

export function getCaptionLanguageName(code: string): string {
  const match = captionLanguages.find(([langCode]) => langCode === code);
  return match ? match[1] : code;
}
