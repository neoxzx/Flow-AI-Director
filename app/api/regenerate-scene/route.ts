import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { regenerateSceneSchema } from '@/lib/regenerate-schema';
import { POSITIONS, ROBUST_NEGATIVE, buildProductionPrompts, extractDialogueAnchors } from '@/lib/prompt-engine';
import { getGeminiKeyForUser } from '@/lib/gemini-auth';

export const runtime = 'nodejs';

function clean(value: unknown) {
  return String(value ?? '').replace(/\u0000/g, '').replace(/\r/g, '').trim();
}

function imagePart(dataUrl: unknown) {
  const raw=clean(dataUrl);
  const m=raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if(!m) return null;
  return {inlineData:{mimeType:m[1],data:m[2]}};
}

function extractJson(text: string) {
  const cleaned = clean(text);
  try { return JSON.parse(cleaned); } catch {}
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch {}
  }
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(cleaned.slice(first, last + 1)); } catch {}
  }
  throw new Error('INVALID_JSON');
}

function normalizeScene(scene: any, source: any) {
  const positions = Array.isArray(source.character_positions) ? source.character_positions : [];
  return {
    ...scene,
    id: source.id,
    scene_number: Number(source.scene_number),
    source_text: source.source_text,
    // Source-of-truth fields are never allowed to drift during regeneration.
    visual: source.visual,
    audio: source.audio,
    image_prompt: String(scene.image_prompt || source.image_prompt || ''),
    camera_move: String(scene.camera_move || source.camera_move || 'static shot'),
    background: String(scene.background || source.background || source.location || source.visual || ''),
    duration_seconds: Number(source.duration_seconds ?? scene.duration_seconds ?? 5),
    characters: Array.isArray(scene.characters) ? scene.characters : source.characters || [],
    character_positions: positions.map((p: any) => ({
      character: String(p.character),
      position: POSITIONS.includes(p.position) ? p.position : 'center',
      blocking_note: String(p.blocking_note || ''),
      locked: p.locked !== false
    })),
    dialogue_anchors: Array.isArray(scene.dialogue_anchors) ? scene.dialogue_anchors.map((d:any)=>({speaker:String(d.speaker||''),position:POSITIONS.includes(d.position)?d.position:'center',dialogue:String(d.dialogue||''),delivery:String(d.delivery||'natural'),speaking_action:String(d.speaking_action||'')})).filter((d:any)=>d.speaker) : [],
    confidence: Math.max(0, Math.min(1, Number(scene.confidence ?? 0.85)))
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    let apiKey = clean(body.apiKey || process.env.GEMINI_API_KEY);
    try { const auth = await getGeminiKeyForUser(req, apiKey); apiKey = auth.apiKey; } catch (authErr:any) { const status=Number(authErr?.status||500); const msg=authErr?.message; const map:any={AUTH_REQUIRED:'Login diperlukan.',ACCOUNT_PENDING:'Akun belum disetujui admin.',API_KEY_REQUIRED:'API key Gemini belum tersimpan.'}; return NextResponse.json({error:map[msg]||msg||'Authentication failed.'},{status}); }
    const model = clean(body.model || 'gemini-3.6-flash');
    const scene = body.scene;
    const previousScene = body.previousScene || null;
    const nextScene = body.nextScene || null;
    const options = body.options || {};
    const referencePart=imagePart(body.referenceImage?.dataUrl);
    if(body.referenceImage?.dataUrl && !referencePart) return NextResponse.json({error:'Gambar acuan tidak valid. Upload ulang JPG/PNG/WEBP.'},{status:400});
    const global = body.global || {};
    const dialogueSpeakers = [...new Set(extractDialogueAnchors(clean(scene.audio || '')).map(x => x.speaker))];

    if (!apiKey) return NextResponse.json({ error: 'API key Gemini belum diisi.' }, { status: 400 });
    if (!scene?.scene_number) return NextResponse.json({ error: 'Scene yang akan diregenerate tidak valid.' }, { status: 400 });

    const prompt = `You are a senior film director and generative-video prompt designer. REGENERATE ONLY ONE SCENE.

Your task is to improve the cinematic breakdown of the supplied scene while preserving the creator's source-of-truth content.

NON-NEGOTIABLE RULES:
1. Return exactly ONE JSON object matching the supplied schema.
2. Never change scene_number, id, source_text, visual, audio, or duration_seconds.
3. Never rewrite, translate, shorten, or paraphrase dialogue/audio.
4. Never invent plot events, characters, props, locations, or actions that are not supported by the scene.
5. Improve camera, shot type, lens language inside camera, action staging, lighting, mood, continuity, and Veo/Flow prompt quality.
6. Preserve the current character positions exactly. They are director-controlled blocking and must not be moved during regeneration.
7. Keep continuity with the previous and next scene when supplied.
8. Generate BOTH veo_prompt and image_prompt using the exact section structures requested below.
9. The veo_prompt must explicitly respect the current character positions.
10. The image_prompt must use [VISUAL], [TECH], [NEGATIVE] and within [VISUAL] include Framing, Blocking, Style, Setting, Background, Lighting.
11. The video [VISUAL] must include Style, Camera, Camera Move, Characters, Blocking, Action, Environment. In Action, explicitly name the acting character and their position for every major action (for example: Anton (in the center) places the iPad on the bed); [TECH] must include exact-reference and wardrobe locks; [AUDIO] must include Mode and exact source dialogue/SFX. Every named speaker must be explicit as SpeakerName (on the position): exact dialogue. Never use generic "the character" for a named speaker. The speaker's position must match character_positions. The speaker's speaking_action must say what that character is doing while delivering the line. Keep non-speakers' mouths strictly closed when appropriate. If the source says (Hening), use Mode: SFX_ONLY and SFX: silence/room tone. If a character is not speaking, explicitly keep mouth strictly closed when relevant.
12. negative_prompt should prevent common continuity errors, unwanted characters, wardrobe/prop changes, text artifacts, and camera instability.
13. confidence must reflect evidence from the source, not creativity.
14. Populate dialogue_anchors for every named speaker. Each anchor must contain speaker, position, exact dialogue, delivery, and speaking_action.
15. Never move or rename a speaker during regeneration.

EXTRACTED SPEAKER LABELS FROM SOURCE AUDIO:
${dialogueSpeakers.length ? dialogueSpeakers.map((name)=>'- '+name).join('\n') : '- None'}

PROJECT OPTIONS:
Genre: ${options.genre || 'Cinematic realism'}
Dialogue: ${options.dialogue || 'Natural dialogue'}
Action: ${options.action || 'Naturalistic'}
Camera: ${options.camera || 'Cinematic controlled'}
Style: ${options.style || 'Cinematic realism'}

GLOBAL STYLE BIBLE:
${clean(global.style_bible || 'Not supplied')}

CURRENT SCENE:
${JSON.stringify(scene, null, 2)}

PREVIOUS SCENE FOR CONTINUITY:
${previousScene ? JSON.stringify(previousScene, null, 2) : 'None'}

NEXT SCENE FOR CONTINUITY:
${nextScene ? JSON.stringify(nextScene, null, 2) : 'None'}

Return JSON only.

VIDEO PROMPT FORMAT EXAMPLE:
[VISUAL]\nStyle: ...\nCamera: ...\nCamera Move: ...\nCharacters: ...\nBlocking: ...\nAction: ...\nEnvironment: ...\n\n[TECH]\nBase: Animate from exact referenced image.\nSTRICT WARDROBE LOCK: Preserve exact clothing and faces from the reference image.\n\n[AUDIO]\nMode: ...\n\n[NEGATIVE]\n...\n\nIMAGE PROMPT FORMAT EXAMPLE:
[VISUAL]\nFraming: ...\nBlocking: ...\nStyle: ...\nSetting: ...\nBackground: ...\nLighting: ...\n\n[TECH]\n🚨 CRITICAL MANDATE: Use the exact uploaded reference image as the strict structural base. Lock the character identity, clothing, and environment layout perfectly to the reference.\nEnsure the image is completely free of any text or typography.\n\n[NEGATIVE]\n...`;

    const ai = new GoogleGenAI({ apiKey });
    const contents:any = referencePart ? {parts:[referencePart,{text:prompt}]} : prompt;
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        responseMimeType: 'application/json',
        responseSchema: regenerateSceneSchema as any,
        maxOutputTokens: 8192,
      },
    });

    const text = clean(response.text);
    if (!text) {
      const candidate = response.candidates?.[0];
      return NextResponse.json({
        error: 'Model tidak menghasilkan scene baru.',
        finishReason: candidate?.finishReason || 'UNKNOWN',
        finishMessage: candidate?.finishMessage || '',
        raw: candidate?.content?.parts?.map((p: any) => p.text || '').join('') || ''
      }, { status: 502 });
    }

    let regenerated: any;
    try {
      regenerated = extractJson(text);
    } catch {
      return NextResponse.json({
        error: 'Model mengembalikan JSON yang tidak valid saat regenerate scene.',
        raw: text.slice(0, 5000)
      }, { status: 502 });
    }

    const data = normalizeScene(regenerated, scene);
    const promptData = buildProductionPrompts(data, {...options,referenceImageProvided:!!referencePart}, extractDialogueAnchors(clean(scene.audio || '')));
    data.dialogue_anchors = promptData.anchors;
    data.veo_prompt = promptData.video;
    data.image_prompt = promptData.image;
    data.negative_prompt = ROBUST_NEGATIVE;
    return NextResponse.json({ data, model, scene_number: scene.scene_number });
  } catch (err: any) {
    console.error(err);
    const message = clean(err?.message || 'Terjadi kesalahan saat regenerate scene.');
    if (/api.?key|unauth|401|permission/i.test(message)) {
      return NextResponse.json({ error: 'API key Gemini tidak valid atau model tidak dapat diakses.', detail: message }, { status: 401 });
    }
    if (/quota|rate.?limit|429/i.test(message)) {
      return NextResponse.json({ error: 'Kuota/rate limit Gemini tercapai. Tunggu sebentar lalu coba lagi.', detail: message }, { status: 429 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
