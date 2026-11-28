export function isGeminiApiKey(value: unknown) {
  const key = String(value ?? '').trim();
  return key.startsWith('AIza') || key.startsWith('AQ.');
}
