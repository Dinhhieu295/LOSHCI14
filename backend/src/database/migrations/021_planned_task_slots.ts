import type { Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>): Promise<void> {
  await db.schema.alterTable('tasks').addColumn('planned_slot_json', 'text').execute();
}

export async function down(db: Kysely<Database>): Promise<void> {
  await db.schema.alterTable('tasks').dropColumn('planned_slot_json').execute();
}
