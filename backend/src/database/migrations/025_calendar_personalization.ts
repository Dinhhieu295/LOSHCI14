import type { Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await db.schema.createTable('calendar_preferences')
    .addColumn('user_id', 'varchar(36)', (column) => column.primaryKey().references('users.id').onDelete('cascade'))
    .addColumn('preferred_period', 'varchar(9)')
    .addColumn('daily_minutes', 'integer', (column) => column.notNull())
    .addColumn('session_minutes', 'integer', (column) => column.notNull())
    .addColumn('adaptive', 'boolean', (column) => column.notNull())
    .execute();
  await db.schema.alterTable('task_schedule_blocks').addColumn('adapted_at', 'varchar(24)').execute();
}

export async function down(db: Kysely<Database>) {
  await db.schema.alterTable('task_schedule_blocks').dropColumn('adapted_at').execute();
  await db.schema.dropTable('calendar_preferences').execute();
}
