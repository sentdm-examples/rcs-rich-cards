export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { getRuntime } = await import('./server/runtime');
  await getRuntime().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
  });
}
