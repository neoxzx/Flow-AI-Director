import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromBearer } from '@/lib/supabase-server';

export async function GET(request: Request) {
  try {
    const user = await getUserFromBearer(request);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const admin = getSupabaseAdmin();
    const { data: profile, error } = await admin.from('profiles').select('id,username,display_name,role,approved,created_at').eq('id', user.id).maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const isAdmin = profile?.role === 'admin' || (!!process.env.ADMIN_EMAIL && user.email?.toLowerCase() === process.env.ADMIN_EMAIL.toLowerCase());
    return NextResponse.json({ user: { id: user.id, email: user.email }, profile, isAdmin });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to load profile.' }, { status: 500 });
  }
}
