import { Pool } from 'pg';

export function createDatabasePool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  const localConfig = {
    host: '127.0.0.1',
    port: Number(process.env.POSTGRES_PORT ?? 25432),
    database: process.env.POSTGRES_DB ?? 'siae_hra_apis',
    user: process.env.POSTGRES_USER ?? 'siae_hra_apis',
    password: process.env.POSTGRES_PASSWORD,
  };

  return new Pool({
    ...(connectionString ? { connectionString } : localConfig),
    connectionTimeoutMillis: 2000,
  });
}
