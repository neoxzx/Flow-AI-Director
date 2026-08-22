import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-server';

export async function POST(request: Request) {
  try {
    const { username, password } = await request.json();

    const login = String(username || '').trim().toLowerCase();

    if (!login || !password) {
      return NextResponse.json(
        { error: 'Username/email dan password wajib diisi.' },
        { status: 400 }
      );
    }

    const admin = getSupabaseAdmin();

    let email = login;

    // Kalau user memasukkan username
    if (!login.includes('@')) {
      const { data: profile, error: profileError } = await admin
        .from('profiles')
        .select('email, approved, role')
        .eq('username', login)
        .maybeSingle();

      if (profileError) {
        console.error('PROFILE ERROR:', profileError);

        return NextResponse.json(
          { error: profileError.message },
          { status: 500 }
        );
      }

      if (!profile?.email) {
        return NextResponse.json(
          { error: 'Username tidak ditemukan.' },
          { status: 401 }
        );
      }

      email = profile.email;
    }

    console.log('LOGIN EMAIL:', email);

    // Login ke Supabase Auth
    const { data, error } = await admin.auth.signInWithPassword({
      email,
      password,
    });

    // JANGAN sembunyikan error dulu
    if (error) {
      console.error('SUPABASE LOGIN ERROR:', error);

      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          status: error.status,
        },
        { status: 401 }
      );
    }

    if (!data.user || !data.session) {
      console.error('NO SESSION:', data);

      return NextResponse.json(
        { error: 'Login berhasil tetapi session tidak terbentuk.' },
        { status: 401 }
      );
    }

    // Ambil profile
    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .select('approved, role, username, email')
      .eq('id', data.user.id)
      .maybeSingle();

    if (profileError) {
      console.error('PROFILE AFTER LOGIN ERROR:', profileError);

      return NextResponse.json(
        { error: profileError.message },
        { status: 500 }
      );
    }

    console.log('LOGIN SUCCESS:', {
      userId: data.user.id,
      email: data.user.email,
      profile,
    });

    return NextResponse.json({
      success: true,
      session: data.session,
      user: data.user,
      approved: profile?.approved === true,
      role: profile?.role || 'user',
    });

  } catch (e: any) {
    console.error('LOGIN SERVER ERROR:', e);

    return NextResponse.json(
      { error: e?.message || 'Login gagal.' },
      { status: 500 }
    );
  }
}