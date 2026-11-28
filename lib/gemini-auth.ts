import { getSupabaseAdmin, getUserFromBearer } from './supabase-server';
import { decryptSecret } from './secret-vault';
import { isGeminiApiKey } from './gemini-key';

export async function requireApprovedUser(request: Request) {
  const user = await getUserFromBearer(request);
  if (!user) throw Object.assign(new Error('AUTH_REQUIRED'), { status: 401 });
  const supabase = getSupabaseAdmin();
  const { data: profile, error } = await supabase.from('profiles').select('approved,role').eq('id', user.id).maybeSingle();
  if (error) throw Object.assign(new Error(error.message), { status: 500 });
  const isAdmin = profile?.role === 'admin' || (!!process.env.ADMIN_EMAIL && user.email?.toLowerCase() === process.env.ADMIN_EMAIL.toLowerCase());
  if (!profile?.approved && !isAdmin) throw Object.assign(new Error('ACCOUNT_PENDING'), { status: 403 });
  return { user, profile, supabase };
}

export async function getGeminiApiKeyForUser(request: Request) {
  const { user, profile, supabase } = await requireApprovedUser(request);
  const { data, error } = await supabase.from('user_secrets').select('encrypted_api_key').eq('user_id', user.id).maybeSingle();
  if (error) throw Object.assign(new Error(error.message), { status: 500 });
  const savedKey = data?.encrypted_api_key ? decryptSecret(data.encrypted_api_key) : '';
  const apiKey = isGeminiApiKey(savedKey) ? savedKey : (process.env.GEMINI_API_KEY || '').trim();
  if (!isGeminiApiKey(apiKey)) throw Object.assign(new Error('API_KEY_REQUIRED'), { status: 400 });
  return { apiKey, user, profile, supabase };
}
