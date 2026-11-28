export function isOpenAIApiKey(value: unknown) {
  const key = String(value ?? '').trim();
  return key.startsWith('sk-') && key.length >= 20 && !/\s/.test(key);
}