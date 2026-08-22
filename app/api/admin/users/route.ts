import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromBearer } from '@/lib/supabase-server';

async function requireAdmin(request: Request) {
  const user = await getUserFromBearer(request);
  if (!user) return { user: null, admin: null, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const supabase = getSupabaseAdmin();
  const { data: profile } = await supabase.from('profiles').select('role,approved').eq('id', user.id).maybeSingle();
  const isAdmin = profile?.role === 'admin' || (!!process.env.ADMIN_EMAIL && user.email?.toLowerCase() === process.env.ADMIN_EMAIL.toLowerCase());
  if (!isAdmin) return { user, admin: null, error: NextResponse.json({ error: 'Admin access required.' }, { status: 403 }) };
  return { user, admin: supabase, error: null };
}

export async function GET(request: Request) {
  try {
    const { admin, error } = await requireAdmin(request);
    if (error) return error;
    const { data: profiles, error: profileError } = await admin!.from('profiles').select('id,username,email,display_name,role,approved,created_at,updated_at').order('created_at', { ascending: false });
    if (profileError) return NextResponse.json({ error: profileError.message }, { status: 500 });
    return NextResponse.json({ users: profiles || [] });
  } catch (e:any) { return NextResponse.json({ error: e?.message || 'Failed to load users.' }, { status: 500 }); }
}
