import type { Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await db.schema.alterTable('calendar_preferences')
    .addColumn('sleep_json', 'text')
    .addColumn('break_minutes', 'integer', (column) => column.notNull().defaultTo(15))
    .execute();
}

export async function down(db: Kysely<Database>) {
  await db.schema.alterTable('calendar_preferences').dropColumn('sleep_json').dropColumn('break_minutes').execute();
}
