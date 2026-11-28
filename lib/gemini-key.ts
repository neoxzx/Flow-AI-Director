export function isGeminiApiKey(value: unknown) {
  const key = String(value ?? '').trim();
  return /^(?:AIza|AQ)[A-Za-z0-9._-]{10,}$/.test(key);
}
