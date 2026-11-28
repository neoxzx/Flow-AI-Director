import { NextRequest, NextResponse } from 'next/server';
import { IMAGE_MODEL } from '@/lib/gemini-models';
import { getGeminiApiKeyForUser } from '@/lib/gemini-auth';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
const MAX_CHARACTER_ASSETS = 5;
const MAX_ASSET_BYTES = 2 * 1024 * 1024;

function clean(value: unknown) {
  return String(value ?? '').replace(/\u0000/g, '').replace(/\r/g, '').trim();
}

function parseImageDataUrl(raw: unknown) {
  const dataUrl = clean(raw);
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) throw Object.assign(new Error('Foto karakter tidak valid. Upload ulang file JPG, PNG, atau WEBP.'), { status: 400 });
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > MAX_ASSET_BYTES) {
    throw Object.assign(new Error('Ukuran satu foto karakter maksimal 2 MB setelah dikompresi.'), { status: 413 });
  }
  return { mimeType: match[1].toLowerCase(), data: match[2] };
}

function readCharacterAssets(raw: unknown) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw Object.assign(new Error('Unggah minimal satu foto karakter di Character Photo Assets.'), { status: 400 });
  }
  if (raw.length > MAX_CHARACTER_ASSETS) {
    throw Object.assign(new Error('Maksimal 5 foto karakter dapat dipakai sekaligus.'), { status: 413 });
  }

  return raw.map((asset: any) => {
    const characterName = clean(asset?.characterName).replace(/\s+/g, ' ').slice(0, 80);
    if (!characterName) throw Object.assign(new Error('Nama karakter pada foto wajib diisi.'), { status: 400 });
    return { characterName, name: clean(asset?.name).slice(0, 120), ...parseImageDataUrl(asset?.dataUrl) };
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
    const isExactMatch = body.assetMatchMode !== 'general';
    const referenceGuidance = isExactMatch
      ? 'Use each attached photo as the identity and appearance reference only for its named character. Keep each matching character recognizable and consistent. Do not add extra people from reference photos.'
      : 'The saved photo labels may not match scene names exactly. Use the attached photos as identity and appearance references for the closest matching character or characters already described in the scene prompt. If only one photo is attached, use it for the primary character. Do not add extra people from reference photos.';

    const input: any[] = [{
      type: 'text',
      text: [
        'Generate exactly one finished still image from the IMAGE PROMPT below. Return an image, not only a written description.',
        referenceGuidance,
        'Compose a new scene that follows the prompt rather than copying the reference-photo pose or background. Preserve the described story, wardrobe, character positions, and environment. Do not add text, captions, logos, or watermarks.',
        '',
        'IMAGE PROMPT:',
        imagePrompt,
      ].join('\n'),
    }];

    characterAssets.forEach((asset) => {
      input.push(
        { type: 'text', text: `CHARACTER IDENTITY REFERENCE — ${asset.characterName}. File: ${asset.name}. Apply only to the matching named character.` },
        { type: 'image', mime_type: asset.mimeType, data: asset.data },
      );
    });

    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Api-Revision': '2026-05-20',
        'x-goog-api-key': (await getGeminiApiKeyForUser(request)).apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: IMAGE_MODEL.id,
        input,
        response_format: { type: 'image' },
        store: false,
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error: any = new Error(payload?.error?.message || `Gemini image generation gagal (${response.status}).`);
      error.status = response.status;
      error.code = payload?.error?.status || payload?.error?.code;
      throw error;
    }

    const outputParts = (payload?.steps || [])
      .filter((step: any) => step.type === 'model_output')
      .flatMap((step: any) => step.content || []);
    const generatedImage = outputParts.find((part: any) => part.type === 'image' && part.data);
    if (!generatedImage?.data) {
      const text = outputParts.filter((part: any) => part.type === 'text').map((part: any) => clean(part.text)).join(' ').slice(0, 500);
      const detail = clean(payload?.error?.message || text || payload?.status);
      throw Object.assign(new Error(detail
        ? `Gemini tidak mengembalikan file gambar (${detail}). Coba lagi dengan prompt atau foto referensi yang lebih sederhana.`
        : 'Gemini tidak mengembalikan file gambar. Coba lagi dengan prompt atau foto referensi yang lebih sederhana.'), { status: 502 });
    }

    const mimeType = /^image\/(?:png|jpeg|webp)$/i.test(generatedImage.mime_type) ? generatedImage.mime_type.toLowerCase() : 'image/png';
    return NextResponse.json({ imageDataUrl: `data:${mimeType};base64,${generatedImage.data}`, model: IMAGE_MODEL.id });
  } catch (error: any) {
    console.error(error);
    const message = clean(error?.message || 'Gagal membuat gambar.');
    const status = Number(error?.status || 500);
    if (message === 'AUTH_REQUIRED') return NextResponse.json({ error: 'Login diperlukan.' }, { status: 401 });
    if (message === 'ACCOUNT_PENDING') return NextResponse.json({ error: 'Akun belum disetujui admin.' }, { status: 403 });
    if (message === 'API_KEY_REQUIRED') return NextResponse.json({ error: 'Gemini API key Google AI Studio belum tersimpan.' }, { status: 400 });
    if (status === 400 && /api.?key|invalid.*key/i.test(message)) return NextResponse.json({ error: 'Gemini API key tidak valid. Buat atau periksa key di Google AI Studio.' }, { status: 401 });
    if (status === 401) return NextResponse.json({ error: 'Gemini API key tidak valid atau akses model ditolak.' }, { status: 401 });
    if (status === 429) return NextResponse.json({ error: 'Kuota atau rate limit Gemini tercapai. Coba lagi nanti.' }, { status: 429 });
    if (status === 403) return NextResponse.json({ error: 'Akses Gemini API ditolak. Periksa status API key dan akses model di Google AI Studio.' }, { status: 403 });
    if (status === 413) return NextResponse.json({ error: message }, { status: 413 });
    return NextResponse.json({ error: message }, { status: status >= 400 && status < 600 ? status : 500 });
  }
}
