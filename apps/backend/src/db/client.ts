import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type Client as LibsqlClient } from '@libsql/client';
import { drizzle as drizzleLibsql, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as sqliteSchema from './schema.sqlite.js';
import * as pgSchema from './schema.pg.js';

export type DbDialect = 'sqlite' | 'postgresql';

export interface DatabaseHandle {
  dialect: DbDialect;
  sqlite?: {
    client: LibsqlClient;
    db: LibSQLDatabase<typeof sqliteSchema>;
  };
  pg?: {
    pool: Pool;
    db: NodePgDatabase<typeof pgSchema>;
  };
  runMigrations(): Promise<void>;
  close(): Promise<void>;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsRootDir = path.resolve(currentDir, '../../drizzle');

function ensureSqliteParentDir(databaseUrl: string): void {
  if (!databaseUrl.startsWith('file:')) {
    return;
  }
  const withoutPrefix = databaseUrl.slice('file:'.length);
  const cleanPath = withoutPrefix.split('?')[0] ?? '';
  if (!cleanPath || cleanPath === ':memory:') {
    return;
  }
  const resolved = path.resolve(cleanPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
}

function getMigrationFiles(dialect: DbDialect): Array<{ id: string; sql: string }> {
  const folder = dialect === 'postgresql' ? 'pg' : 'sqlite';
  const dir = path.join(migrationsRootDir, folder);
  if (!fs.existsSync(dir)) {
    return [];
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  return files.map((file) => ({
    id: file,
    sql: fs.readFileSync(path.join(dir, file), 'utf8')
  }));
}

/**
 * Create a dual-dialect Drizzle database handle (SQLite via @libsql/client or PostgreSQL via pg).
 */
export function createDatabase(databaseUrl: string): DatabaseHandle {
  const isPostgres =
    databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://');

  if (isPostgres) {
    const pool = new Pool({ connectionString: databaseUrl });
    const db = drizzlePg(pool, { schema: pgSchema });

    return {
      dialect: 'postgresql',
      pg: { pool, db },
      async runMigrations() {
        await pool.query(
          'CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)'
        );
        const appliedResult = await pool.query<{ id: string }>(
          'SELECT id FROM schema_migrations'
        );
        const applied = new Set(appliedResult.rows.map((r) => r.id));

        for (const migration of getMigrationFiles('postgresql')) {
          if (applied.has(migration.id)) {
            continue;
          }
          await pool.query(migration.sql);
          await pool.query(
            'INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
            [migration.id, new Date().toISOString()]
          );
        }
      },
      async close() {
        await pool.end();
      }
    };
  }

  ensureSqliteParentDir(databaseUrl);
  const client = createClient({ url: databaseUrl });
  const db = drizzleLibsql(client, { schema: sqliteSchema });

  return {
    dialect: 'sqlite',
    sqlite: { client, db },
    async runMigrations() {
      await client.execute(
        'CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)'
      );
      const appliedResult = await client.execute('SELECT id FROM schema_migrations');
      const applied = new Set(appliedResult.rows.map((r) => String(r.id)));

      for (const migration of getMigrationFiles('sqlite')) {
        if (applied.has(migration.id)) {
          continue;
        }
        await client.executeMultiple(migration.sql);
        await client.execute({
          sql: 'INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)',
          args: [migration.id, new Date().toISOString()]
        });
      }
    },
    async close() {
      client.close();
    }
  };
}
