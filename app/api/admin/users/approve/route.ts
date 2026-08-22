import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromBearer } from '@/lib/supabase-server';

async function adminCheck(request: Request) {
  const user = await getUserFromBearer(request);
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const supabase = getSupabaseAdmin();
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  const isAdmin = profile?.role === 'admin' || (!!process.env.ADMIN_EMAIL && user.email?.toLowerCase() === process.env.ADMIN_EMAIL.toLowerCase());
  if (!isAdmin) return { error: NextResponse.json({ error: 'Admin access required.' }, { status: 403 }) };
  return { supabase };
}

export async function POST(request: Request) {
  try {
    const { supabase, error } = await adminCheck(request);
    if (error) return error;
    const { userId, approved, role } = await request.json();
    if (!userId) return NextResponse.json({ error: 'userId wajib.' }, { status: 400 });
    const update: any = { approved: approved !== false, updated_at: new Date().toISOString() };
    if (role === 'admin' || role === 'user') update.role = role;
    const { data, error: dbError } = await supabase!.from('profiles').update(update).eq('id', userId).select('id,username,email,display_name,role,approved').single();
    if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });
    return NextResponse.json({ user: data });
  } catch (e:any) { return NextResponse.json({ error: e?.message || 'Approval failed.' }, { status: 500 }); }
}
