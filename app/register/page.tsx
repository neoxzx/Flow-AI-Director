'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase-browser';

export default function RegisterPage() {
  const router = useRouter();
  const [username,setUsername]=useState(''); const [email,setEmail]=useState(''); const [password,setPassword]=useState(''); const [confirm,setConfirm]=useState('');
  const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [ok,setOk]=useState('');
  async function register(){
    setError(''); setOk('');
    if(username.trim().length<3) return setError('Username minimal 3 karakter.');
    if(password.length<8) return setError('Password minimal 8 karakter.');
    if(password!==confirm) return setError('Konfirmasi password tidak cocok.');
    setBusy(true);
    try{
      const supabase=createClient();
      const {data,error}=await supabase.auth.signUp({email:email.trim(),password,options:{data:{username:username.trim().toLowerCase(),display_name:username.trim()}}});
      if(error) throw error;
      if(data.session) { router.replace('/?pending=1'); return; }
      setOk('Akun berhasil dibuat. Cek email untuk verifikasi jika email confirmation aktif. Setelah itu tunggu admin menyetujui akun Anda.');
    }catch(e:any){setError(e.message||'Registrasi gagal.')}finally{setBusy(false)}
  }
  return <main className="auth-shell"><div className="auth-card"><div className="brand-mark">🚀</div><div className="eyebrow">NEW USER</div><h1>Buat akun</h1><p>Akun baru masuk sebagai <b>pending</b>. Admin dapat menerima/menolak dari dashboard.</p>
    <label className="auth-label">Username</label><input className="input" value={username} onChange={e=>setUsername(e.target.value.replace(/\s/g,''))} placeholder="athalla" />
    <label className="auth-label">Email</label><input className="input" type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com" />
    <label className="auth-label">Password</label><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="minimal 8 karakter" />
    <label className="auth-label">Ulangi password</label><input className="input" type="password" value={confirm} onChange={e=>setConfirm(e.target.value)} />
    {error&&<div className="auth-error">{error}</div>}{ok&&<div className="auth-notice">{ok}</div>}
    <button className="btn primary auth-submit" onClick={register} disabled={busy}>{busy?'⏳ Membuat akun…':'CREATE ACCOUNT'}</button>
    <button className="btn" onClick={()=>router.push('/login')}>Kembali ke Login</button>
  </div></main>;
}
