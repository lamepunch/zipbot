import pg from "pg";
import prisma from "../src/prisma.js";

const CHUNK_SIZE = 100;

// Prisma stores DateTime in Postgres TIMESTAMP(3) (without time zone) as UTC.
// node-postgres parses OID 1114 in the local timezone by default, so parse as UTC.
pg.types.setTypeParser(1114, (val) => new Date(val.replace(" ", "T") + "Z"));

const pgUrl = process.env.PG_URL;
if (!pgUrl) {
  console.error("PG_URL is required (your source Postgres connection string).");
  console.error('Usage: PG_URL="postgres://..." bun ./scripts/migrate-pg-to-sqlite.ts');
  process.exit(1);
}

const tables = [
  ["Guild", prisma.guild],
  ["User", prisma.user],
  ["Command", prisma.command],
  ["Category", prisma.category],
  ["Channel", prisma.channel],
  ["Image", prisma.image],
  ["Word", prisma.word],
  ["Quote", prisma.quote],
  ["Invocation", prisma.invocation],
  ["Occurrence", prisma.occurrence],
] as const;

async function ensureSqliteAndEmpty() {
  try {
    await prisma.$queryRawUnsafe("SELECT sqlite_version()");
  } catch {
    throw new Error(
      "Target Prisma client does not appear to be connected to SQLite. Switch Prisma to SQLite first.",
    );
  }

  for (let [table, delegate] of tables) {
    let existing = await (delegate as any).count();
    if (existing > 0) {
      throw new Error(
        `Target table "${table}" already has ${existing} rows. Run this against an empty SQLite database.`,
      );
    }
  }
}

async function main() {
  await ensureSqliteAndEmpty();

  let pgClient = new pg.Client({ connectionString: pgUrl });
  await pgClient.connect();

  try {
    for (let [table, delegate] of tables) {
      let { rows } = await pgClient.query(
        `SELECT * FROM "${table}" ORDER BY id ASC`,
      );

      for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
        await (delegate as any).createMany({
          data: rows.slice(i, i + CHUNK_SIZE),
        });
      }

      let sqliteCount = await (delegate as any).count();
      console.log(`${table}: pg=${rows.length}, sqlite=${sqliteCount}`);

      if (sqliteCount !== rows.length) {
        throw new Error(`Row count mismatch on ${table}`);
      }
    }

    console.log("Migration complete.");
  } finally {
    await pgClient.end();
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
