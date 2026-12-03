import type { Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  for (const table of ['tasks', 'course_sessions'] as const) {
    await db.schema.alterTable(table).addColumn('commute_minutes', 'integer', (column) => column.notNull().defaultTo(0)).execute();
  }
}

export async function down(db: Kysely<Database>) {
  for (const table of ['course_sessions', 'tasks'] as const) {
    await db.schema.alterTable(table).dropColumn('commute_minutes').execute();
  }
}
