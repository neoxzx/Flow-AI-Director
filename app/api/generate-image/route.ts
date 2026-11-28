import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getOpenAIKeyForUser } from '@/lib/openai-auth';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
const MAX_CHARACTER_ASSETS = 5;
const MAX_ASSET_BYTES = 2 * 1024 * 1024;
const RESPONSE_MODEL = 'gpt-6.2-astra';
const IMAGE_MODEL = 'gpt-image-2.5-sunburst';

function clean(value: unknown) {
  return String(value ?? '').replace(/\u0000/g, '').replace(/\r/g, '').trim();
}

function readCharacterAssets(raw: unknown) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw Object.assign(new Error('Unggah minimal satu foto karakter yang namanya cocok dengan karakter pada scene.'), { status: 400 });
  }
  if (raw.length > MAX_CHARACTER_ASSETS) {
    throw Object.assign(new Error('Maksimal 5 foto karakter dapat dipakai sekaligus.'), { status: 413 });
  }

  return raw.map((asset: any) => {
    const dataUrl = clean(asset?.dataUrl);
    const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) throw Object.assign(new Error('Foto karakter tidak valid. Upload ulang file JPG, PNG, atau WEBP.'), { status: 400 });
    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.length > MAX_ASSET_BYTES) {
      throw Object.assign(new Error('Ukuran satu foto karakter maksimal 2 MB setelah dikompresi.'), { status: 413 });
    }
    const characterName = clean(asset?.characterName).replace(/\s+/g, ' ').slice(0, 80);
    if (!characterName) throw Object.assign(new Error('Nama karakter pada foto wajib diisi.'), { status: 400 });
    return { characterName, dataUrl };
  });
}

export async function POST(request: NextRequest) {
  try {
    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: 'Ukuran total request maksimal 4 MB. Kurangi jumlah atau ukuran foto karakter.' }, { status: 413 });
    }

    const body = await request.json();
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: 'Ukuran total request maksimal 4 MB. Kurangi jumlah atau ukuran foto karakter.' }, { status: 413 });
    }

    const imagePrompt = clean(body.imagePrompt);
    if (!imagePrompt) return NextResponse.json({ error: 'Image Prompt scene ini masih kosong.' }, { status: 400 });
    if (imagePrompt.length > 30000) return NextResponse.json({ error: 'Image Prompt terlalu panjang.' }, { status: 413 });
    const characterAssets = readCharacterAssets(body.characterAssets);
    const hasExactAssetMatch = body.assetMatchMode !== 'general';
    const referenceGuidance = hasExactAssetMatch
      ? 'Use each attached photo only as the identity and appearance reference for the character with the same name. Keep that character recognizable and consistent; do not add people from reference photos as extra characters.'
      : 'The saved photo labels may not match scene names exactly. Use the attached photos as identity and appearance references for the closest corresponding character or characters already described in the scene prompt. If only one photo is attached, use it for the primary character. Do not add people from reference photos as extra characters.';

    const auth = await getOpenAIKeyForUser(request);
    const content: any[] = [{
      type: 'input_text',
      text: [
        'Create one finished still image from the IMAGE PROMPT below.',
        referenceGuidance,
        'Compose a new scene that follows the prompt rather than copying the reference-photo pose or background. Preserve the described story, wardrobe, character positions, and environment. Do not add text, captions, logos, or watermarks.',
        '',
        'IMAGE PROMPT:',
        imagePrompt,
      ].join('\n'),
    }];
    characterAssets.forEach((asset) => {
      content.push(
        { type: 'input_text', text: 'CHARACTER IDENTITY REFERENCE — ' + asset.characterName + '. Apply this photo only to the named character.' },
        { type: 'input_image', image_url: asset.dataUrl, detail: 'high' },
      );
    });

    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: RESPONSE_MODEL,
        safety_identifier: createHash('sha256').update(String(auth.user.id)).digest('hex'),
        input: [{ role: 'user', content }],
        tools: [{ type: 'image_generation', model: IMAGE_MODEL, action: 'edit', size: '1024x1024', quality: 'high' }],
        tool_choice: { type: 'image_generation' },
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error: any = new Error(payload?.error?.message || `OpenAI image generation failed (${response.status}).`);
      error.status = response.status;
      error.code = payload?.error?.code;
      throw error;
    }

    const imageCall = (payload?.output || []).find((item: any) => item.type === 'image_generation_call');
    const imageBase64 = imageCall?.result;
    if (!imageBase64) {
      const detail = clean(imageCall?.error?.message || imageCall?.status || payload?.incomplete_details?.reason);
      const message = detail
        ? `OpenAI belum menyelesaikan gambar (${detail}). Coba lagi dengan prompt atau foto yang lebih sederhana.`
        : 'OpenAI tidak mengembalikan gambar. Coba lagi dengan prompt atau foto yang lebih sederhana.';
      throw Object.assign(new Error(message), { status: 502 });
    }

    return NextResponse.json({
      imageDataUrl: 'data:image/png;base64,' + imageBase64,
      model: IMAGE_MODEL,
    });
  } catch (error: any) {
    console.error(error);
    const message = clean(error?.message || 'Gagal membuat gambar.');
    const status = Number(error?.status || 500);
    if (message === 'AUTH_REQUIRED') return NextResponse.json({ error: 'Login diperlukan.' }, { status: 401 });
    if (message === 'ACCOUNT_PENDING') return NextResponse.json({ error: 'Akun belum disetujui admin.' }, { status: 403 });
    if (message === 'API_KEY_REQUIRED') return NextResponse.json({ error: 'OpenAI API key belum tersimpan.' }, { status: 400 });
    if (status === 401) return NextResponse.json({ error: 'OpenAI API key tidak valid atau akses model ditolak.' }, { status: 401 });
    if (status === 429) return NextResponse.json({ error: 'Batas penggunaan OpenAI tercapai. Coba lagi nanti.' }, { status: 429 });
    if (status === 403 || /organization verification|verify your organization/i.test(message)) {
      return NextResponse.json({ error: 'Akses model gambar ditolak. Periksa verifikasi organisasi OpenAI API.' }, { status: 403 });
    }
    if (status === 413) return NextResponse.json({ error: message }, { status: 413 });
    return NextResponse.json({ error: message }, { status: status >= 400 && status < 600 ? status : 500 });
  }
}
