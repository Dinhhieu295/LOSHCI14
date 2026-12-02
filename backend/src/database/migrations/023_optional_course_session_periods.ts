import { sql, type Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await sql`alter table course_sessions alter column period_start drop not null, alter column period_end drop not null`.execute(db);
}

export async function down(db: Kysely<Database>) {
  await sql`alter table course_sessions alter column period_start set not null, alter column period_end set not null`.execute(db);
}
