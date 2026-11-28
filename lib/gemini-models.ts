export const DEFAULT_TEXT_MODEL = 'gemini-4-hydrogen';

export const TEXT_MODELS = [
  { id: DEFAULT_TEXT_MODEL, label: 'Gemini 4 Hydrogen' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon · Penalaran mendalam dan coding' },
];

export function isTextModel(id: string) {
  return TEXT_MODELS.some(model => model.id === id);
}

export const IMAGE_MODEL = { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1' };
