import { redirect } from 'next/navigation';
import { SignInForm } from '@/components/SignInForm';
import { Topbar } from '@/components/Topbar';
import { signedIn } from '@/server/next-auth';
import { getRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

export default async function SignIn({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (await signedIn()) redirect('/');
  const { config } = await getRuntime();
  const expired = (await searchParams).expired === '1';
  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Topbar brandName={config.brandName} sandbox={false} present={false} signedIn={false} />
      <main id="main" tabIndex={-1} className="frame narrow">
        <section className="band pad stack">
          <p className="eyebrow">Console</p>
          <h1>Sign in</h1>
          <p className="lede">Enter the passphrase set in CONSOLE_PASSWORD.</p>
          <SignInForm expired={expired} />
        </section>
      </main>
    </div>
  );
}
