import { redirect } from 'next/navigation';
import { Console } from '@/components/Console';
import { signedIn } from '@/server/next-auth';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Compose and send' };

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await signedIn())) redirect('/sign-in');
  const present = (await searchParams).view === 'present';
  return <Console present={present} />;
}
