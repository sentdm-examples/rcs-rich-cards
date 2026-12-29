export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { getRuntime, getShutdown } = await import('./server/runtime');
  // The standalone server ends on SIGTERM at once, with code 143. This lets the requests that run finish, closes the store and exits with 0. In development
  // Next.js handles the signals itself.
  if (process.env.NODE_ENV === 'production') {
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void getShutdown().stop());
  }
  await getRuntime().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
  });
}
