import { handle } from '@/server/next-handler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// A send waits for Sent to accept it, and a Retry-After wait of up to 20 seconds can come first.
export const maxDuration = 60;

const api = handle('api');
export const GET = api;
export const POST = api;
