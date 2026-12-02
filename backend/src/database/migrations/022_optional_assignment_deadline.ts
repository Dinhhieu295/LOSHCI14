import { sql, type Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await sql`alter table assignments alter column deadline drop not null`.execute(db);
}

export async function down(db: Kysely<Database>) {
  await sql`alter table assignments alter column deadline set not null`.execute(db);
}
