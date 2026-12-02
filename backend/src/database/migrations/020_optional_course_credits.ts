import { sql, type Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await sql`alter table courses alter column credits drop not null, alter column credits drop default`.execute(db);
}

export async function down(db: Kysely<Database>) {
  await db.updateTable('courses').set({ credits: 0 }).where('credits', 'is', null).execute();
  await sql`alter table courses alter column credits set not null, alter column credits set default 0`.execute(db);
}
