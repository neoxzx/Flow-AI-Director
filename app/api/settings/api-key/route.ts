import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromBearer } from '@/lib/supabase-server';
import { decryptSecret, encryptSecret } from '@/lib/secret-vault';
import { isOpenAIApiKey } from '@/lib/openai-key';

export async function GET(request: Request) {
  try {
    const user = await getUserFromBearer(request);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.from('user_secrets').select('encrypted_api_key,updated_at').eq('user_id', user.id).maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const savedKey = data?.encrypted_api_key ? decryptSecret(data.encrypted_api_key) : '';
    const isOpenAIKey = isOpenAIApiKey(savedKey);
    const usesServerKey = !!process.env.OPENAI_API_KEY;
    return NextResponse.json({
      configured: usesServerKey || isOpenAIKey,
      usesServerKey,
      requiresOpenAIKey: !!savedKey && !isOpenAIKey && !usesServerKey,
      updatedAt: data?.updated_at || null,
      apiKey: isOpenAIKey ? savedKey : '',
    });
  } catch (e: any) { return NextResponse.json({ error: e?.message || 'Failed to load API key.' }, { status: 500 }); }
}

export async function PUT(request: Request) {
  try {
    const user = await getUserFromBearer(request);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { apiKey } = await request.json();
    const value = String(apiKey || '').trim();
    if (!value) return NextResponse.json({ error: 'API key kosong.' }, { status: 400 });
    if (!isOpenAIApiKey(value)) return NextResponse.json({ error: 'Masukkan OpenAI API key yang valid dari platform.openai.com.' }, { status: 400 });
    const admin = getSupabaseAdmin();
    const encrypted = encryptSecret(value);
    const { error } = await admin.from('user_secrets').upsert({ user_id: user.id, encrypted_api_key: encrypted, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, updatedAt: new Date().toISOString() });
  } catch (e: any) { return NextResponse.json({ error: e?.message || 'Failed to save API key.' }, { status: 500 }); }
}

export async function DELETE(request: Request) {
  try {
    const user = await getUserFromBearer(request);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const admin = getSupabaseAdmin();
    const { error } = await admin.from('user_secrets').delete().eq('user_id', user.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (e: any) { return NextResponse.json({ error: e?.message || 'Failed to delete API key.' }, { status: 500 }); }
}