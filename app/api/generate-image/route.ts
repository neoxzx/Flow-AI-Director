import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getOpenAIApiKeyForUser } from '@/lib/openai-auth';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
const MAX_CHARACTER_ASSETS = 5;
const MAX_ASSET_BYTES = 2 * 1024 * 1024;
const IMAGE_MODEL = 'gpt-image-2.6-sunburst';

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
  return dataUrl;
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
    return { characterName, name: clean(asset?.name).slice(0, 120), dataUrl: parseImageDataUrl(asset?.dataUrl) };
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
    const referenceGuidance = body.assetMatchMode !== 'general'
      ? 'Use each reference image as the identity and appearance reference only for its named character. Keep that character recognizable. Do not add people from the reference images.'
      : 'The photo labels may not match the scene names exactly. Use the images as identity references for the closest characters already in the prompt. If only one image is supplied, use it for the primary character. Do not add people from the reference images.';
    const referenceLabels = characterAssets.map((asset: any, index: number) =>
      'Reference image ' + (index + 1) + ' is the character photo for ' + asset.characterName + ' (' + asset.name + ').'
    ).join('\n');
    const prompt = [
      'Create exactly one finished cinematic still image from the image prompt below. Return an image, not a written description.',
      referenceGuidance,
      'Compose the described scene rather than copying the reference-photo pose or background. Preserve the described story, wardrobe, character positions, and environment. Do not add text, captions, logos, or watermarks.',
      referenceLabels,
      '',
      'IMAGE PROMPT:',
      imagePrompt,
    ].join('\n');
    if (prompt.length > 32000) return NextResponse.json({ error: 'Prompt gambar terlalu panjang setelah foto karakter ditambahkan.' }, { status: 413 });

    const { apiKey, user } = await getOpenAIApiKeyForUser(request);
    const response = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: IMAGE_MODEL,
        prompt,
        images: characterAssets.map((asset: any) => ({ image_url: asset.dataUrl })),
        size: '1536x1024',
        quality: 'high',
        output_format: 'png',
        n: 1,
        safety_identifier: createHash('sha256').update(String(user.id)).digest('hex'),
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error: any = new Error(payload?.error?.message || ('OpenAI image edit failed (' + response.status + ').'));
      error.status = response.status;
      error.code = payload?.error?.code || payload?.error?.type;
      throw error;
    }
    const imageBase64 = payload?.data?.[0]?.b64_json;
    if (!imageBase64) throw Object.assign(new Error('OpenAI tidak mengembalikan file gambar. Coba lagi dengan prompt atau foto referensi yang lebih sederhana.'), { status: 502 });
    return NextResponse.json({ imageDataUrl: 'data:image/png;base64,' + imageBase64, model: IMAGE_MODEL });
  } catch (error: any) {
    console.error(error);
    const message = clean(error?.message || 'Gagal membuat gambar.');
    const status = Number(error?.status || 500);
    if (message === 'AUTH_REQUIRED') return NextResponse.json({ error: 'Login diperlukan.' }, { status: 401 });
    if (message === 'ACCOUNT_PENDING') return NextResponse.json({ error: 'Akun belum disetujui admin.' }, { status: 403 });
    if (message === 'API_KEY_REQUIRED') return NextResponse.json({ error: 'OpenAI API key belum tersimpan.' }, { status: 400 });
    if (status === 401) return NextResponse.json({ error: 'OpenAI API key tidak valid atau tidak dapat digunakan.', detail: message }, { status: 401 });
    if (status === 429) return NextResponse.json({ error: 'Kuota atau rate limit OpenAI tercapai. Periksa billing dan usage API.', detail: message }, { status: 429 });
    if (status === 403) return NextResponse.json({ error: 'Akses OpenAI API ditolak. Periksa akses model dan verifikasi organisasi untuk GPT Image.', detail: message }, { status: 403 });
    if (status === 413) return NextResponse.json({ error: message }, { status: 413 });
    if (status === 400) return NextResponse.json({ error: 'OpenAI menolak input gambar atau prompt.', detail: message }, { status: 400 });
    return NextResponse.json({ error: message }, { status: status >= 400 && status < 600 ? status : 500 });
  }
}