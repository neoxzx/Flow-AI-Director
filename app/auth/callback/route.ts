import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const target = new URL('/login', url.origin);
  if (code) target.searchParams.set('code', code);
  return NextResponse.redirect(target);
}
