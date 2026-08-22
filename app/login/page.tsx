'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase-browser';

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const supabase = createClient();
    const code = new URLSearchParams(window.location.search).get('code');
    (async () => {
      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) setError(error.message);
        else router.replace('/');
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (data.session) router.replace('/');
    })();
  }, [router]);

  async function login() {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await fetch('/api/auth/username', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ username, password }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Login gagal.');
      const supabase = createClient();
      const { error } = await supabase.auth.setSession({ access_token: j.session.access_token, refresh_token: j.session.refresh_token });
      if (error) throw error;
      if (!j.approved) { router.replace('/?pending=1'); return; }
      router.replace('/');
    } catch (e:any) { setError(e.message || 'Login gagal.'); } finally { setBusy(false); }
  }

  async function google() {
    setBusy(true); setError('');
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/auth/callback` } });
    if (error) { setError(error.message); setBusy(false); }
  }

  return <main className="auth-shell"><div className="auth-card"><div className="brand-mark">🚀</div><div className="eyebrow">FLOW AI DIRECTOR STUDIO</div><h1>Sign in</h1><p>Masuk untuk menyimpan project, API key terenkripsi, history, dan setting Anda.</p>
    <label className="auth-label">Username atau email</label><input className="input" value={username} onChange={e=>setUsername(e.target.value)} placeholder="username / email" autoComplete="username" />
    <label className="auth-label">Password</label><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" onKeyDown={e=>e.key==='Enter'&&login()} />
    {error&&<div className="auth-error">{error}</div>}{notice&&<div className="auth-notice">{notice}</div>}
    <button className="btn primary auth-submit" onClick={login} disabled={busy}>{busy?'⏳ Signing in…':'SIGN IN'}</button>
    <div className="auth-divider"><span>atau</span></div><button className="btn auth-google" onClick={google} disabled={busy}>Continue with Google</button>
    <div className="auth-links"><span>Belum punya akun?</span><button onClick={()=>router.push('/register')}>Daftar</button></div>
  </div></main>;
}
