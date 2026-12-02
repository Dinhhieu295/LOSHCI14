import { sql, type Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await db.schema.alterTable('task_schedule_blocks')
    .addColumn('assignment_id', 'varchar(36)', (column) => column.references('assignments.id').onDelete('cascade')).execute();
  await db.schema.alterTable('task_schedule_blocks').alterColumn('task_id', (column) => column.dropNotNull()).execute();
  await db.schema.alterTable('task_schedule_blocks').addCheckConstraint('task_schedule_one_source',
    sql`(task_id is null) <> (assignment_id is null)`).execute();
  await db.schema.createIndex('task_schedule_assignment_idx').on('task_schedule_blocks').column('assignment_id').execute();
}

export async function down(db: Kysely<Database>) {
  await db.deleteFrom('task_schedule_blocks').where('assignment_id', 'is not', null).execute();
  await db.schema.dropIndex('task_schedule_assignment_idx').execute();
  await db.schema.alterTable('task_schedule_blocks').dropConstraint('task_schedule_one_source').execute();
  await db.schema.alterTable('task_schedule_blocks').alterColumn('task_id', (column) => column.setNotNull()).execute();
  await db.schema.alterTable('task_schedule_blocks').dropColumn('assignment_id').execute();
}
