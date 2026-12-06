export const captionLanguages = [
  ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'],
  ['pt', 'Portuguese'], ['ja', 'Japanese'], ['zh', 'Chinese'],
] as const;

export function supportsCaptionLanguage(value: unknown): value is string {
  return captionLanguages.some(([code]) => code === value);
}
