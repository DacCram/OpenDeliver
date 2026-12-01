export default {
  schema: process.env.DATABASE_URL?.startsWith('postgres')
    ? './src/db/schema.pg.ts'
    : './src/db/schema.sqlite.ts',
  out: process.env.DATABASE_URL?.startsWith('postgres')
    ? './drizzle/pg'
    : './drizzle/sqlite',
  dialect: process.env.DATABASE_URL?.startsWith('postgres')
    ? ('postgresql' as const)
    : ('sqlite' as const),
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'file:./data/opendeliver.db'
  }
};
