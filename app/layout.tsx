import type { Metadata } from 'next';
import './globals.css';
import { APP_NAME } from '@/lib/branding';

export const metadata: Metadata = {
  title: APP_NAME,
  description: 'AI script breakdown studio for cinematic video pipelines with secure user accounts and per-user API keys.'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="id"><body>{children}</body></html>;
}
