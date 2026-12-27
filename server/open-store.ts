import type { Store } from '../src/store.ts';
import type { Config } from './config';

// Each store loads on demand: a Postgres deployment never needs node:sqlite, and a SQLite one never loads pg.
export async function openStore(config: Pick<Config, 'databaseUrl' | 'databasePath' | 'databasePoolMax'>): Promise<Store> {
  if (config.databaseUrl) {
    const { PostgresStore } = await import('./postgres-store');
    return PostgresStore.connect(config.databaseUrl, config.databasePoolMax);
  }
  const { SqliteStore } = await import('./sqlite-store');
  return new SqliteStore(config.databasePath);
}
