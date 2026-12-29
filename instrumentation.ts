export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { getRuntime, installShutdownSignals } = await import('./server/runtime');
  installShutdownSignals();
  await getRuntime().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
  });
}
