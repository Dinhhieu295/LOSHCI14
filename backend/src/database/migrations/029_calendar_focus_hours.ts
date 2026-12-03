import type { Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await db.schema.alterTable('calendar_preferences').addColumn('focus_hours_json', 'text').execute();
}

export async function down(db: Kysely<Database>) {
  await db.schema.alterTable('calendar_preferences').dropColumn('focus_hours_json').execute();
}
