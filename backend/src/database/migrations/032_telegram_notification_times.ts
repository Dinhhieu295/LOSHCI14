import type { Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await db.schema.alterTable('telegram_settings')
    .addColumn('morning_minute', 'integer')
    .addColumn('evening_minute', 'integer')
    .addColumn('nudge_lead_minutes', 'integer', (column) => column.notNull().defaultTo(30))
    .execute();

  // Previously, unlinked accounts could only save a time zone and enabled all four alerts on linking.
  await db.updateTable('telegram_settings')
    .set({ morning_enabled: true, evening_enabled: true, urgent_enabled: true, nudge_enabled: true })
    .where('chat_id', 'is', null)
    .where('morning_enabled', '=', false)
    .where('evening_enabled', '=', false)
    .where('urgent_enabled', '=', false)
    .where('nudge_enabled', '=', false)
    .execute();
}

export async function down(db: Kysely<Database>) {
  await db.schema.alterTable('telegram_settings')
    .dropColumn('nudge_lead_minutes')
    .dropColumn('evening_minute')
    .dropColumn('morning_minute')
    .execute();
}
