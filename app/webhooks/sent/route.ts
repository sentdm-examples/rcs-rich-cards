import { handle } from '@/server/next-handler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

export const POST = handle('webhook');
// Any other method gets the 405 of the handler.
export const GET = handle('webhook');
