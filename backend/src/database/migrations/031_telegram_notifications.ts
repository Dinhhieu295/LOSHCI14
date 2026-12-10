import type { Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await db.schema.createTable('telegram_settings')
    .addColumn('user_id', 'varchar(36)', (column) => column.primaryKey().references('users.id').onDelete('cascade'))
    .addColumn('chat_id', 'varchar(64)', (column) => column.unique())
    .addColumn('telegram_user_id', 'varchar(64)')
    .addColumn('telegram_username', 'varchar(100)')
    .addColumn('telegram_first_name', 'varchar(120)')
    .addColumn('time_zone', 'varchar(100)', (column) => column.notNull().defaultTo('Asia/Ho_Chi_Minh'))
    .addColumn('morning_enabled', 'boolean', (column) => column.notNull().defaultTo(false))
    .addColumn('evening_enabled', 'boolean', (column) => column.notNull().defaultTo(false))
    .addColumn('urgent_enabled', 'boolean', (column) => column.notNull().defaultTo(false))
    .addColumn('nudge_enabled', 'boolean', (column) => column.notNull().defaultTo(false))
    .addColumn('linked_at', 'varchar(32)')
    .addColumn('updated_at', 'varchar(32)', (column) => column.notNull())
    .execute();

  await db.schema.createTable('telegram_link_codes')
    .addColumn('code', 'varchar(16)', (column) => column.primaryKey())
    .addColumn('user_id', 'varchar(36)', (column) => column.notNull().references('users.id').onDelete('cascade'))
    .addColumn('expires_at', 'varchar(32)', (column) => column.notNull())
    .addColumn('created_at', 'varchar(32)', (column) => column.notNull())
    .execute();

  await db.schema.createTable('telegram_notification_deliveries')
    .addColumn('id', 'varchar(36)', (column) => column.primaryKey())
    .addColumn('user_id', 'varchar(36)', (column) => column.notNull().references('users.id').onDelete('cascade'))
    .addColumn('dedupe_key', 'varchar(160)', (column) => column.notNull())
    .addColumn('kind', 'varchar(32)', (column) => column.notNull())
    .addColumn('sent_at', 'varchar(32)', (column) => column.notNull())
    .execute();

  await db.schema.createIndex('telegram_deliveries_user_dedupe_idx')
    .on('telegram_notification_deliveries')
    .columns(['user_id', 'dedupe_key'])
    .unique()
    .execute();

  await db.schema.createTable('telegram_processed_updates')
    .addColumn('update_id', 'varchar(32)', (column) => column.primaryKey())
    .addColumn('processed_at', 'varchar(32)', (column) => column.notNull())
    .execute();

  await db.schema.createTable('telegram_action_tokens')
    .addColumn('id', 'varchar(24)', (column) => column.primaryKey())
    .addColumn('user_id', 'varchar(36)', (column) => column.notNull().references('users.id').onDelete('cascade'))
    .addColumn('chat_id', 'varchar(64)', (column) => column.notNull())
    .addColumn('action_kind', 'varchar(32)', (column) => column.notNull())
    .addColumn('target_id', 'varchar(64)')
    .addColumn('payload_json', 'text', (column) => column.notNull())
    .addColumn('applied_result', 'varchar(200)')
    .addColumn('expires_at', 'varchar(32)', (column) => column.notNull())
    .addColumn('created_at', 'varchar(32)', (column) => column.notNull())
    .execute();
}

export async function down(db: Kysely<Database>) {
  await db.schema.dropTable('telegram_action_tokens').execute();
  await db.schema.dropTable('telegram_processed_updates').execute();
  await db.schema.dropIndex('telegram_deliveries_user_dedupe_idx').execute();
  await db.schema.dropTable('telegram_notification_deliveries').execute();
  await db.schema.dropTable('telegram_link_codes').execute();
  await db.schema.dropTable('telegram_settings').execute();
}
