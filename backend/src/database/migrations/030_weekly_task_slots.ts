import type { Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await db.schema.alterTable('tasks').addColumn('weekly_slots_json', 'text').execute();
}

export async function down(db: Kysely<Database>) {
  await db.schema.alterTable('tasks').dropColumn('weekly_slots_json').execute();
}
