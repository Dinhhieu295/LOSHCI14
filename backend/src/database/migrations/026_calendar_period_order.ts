import { sql, type Kysely } from 'kysely';
import type { Database } from '../types.js';

export async function up(db: Kysely<Database>) {
  await sql`alter table calendar_preferences add column period_order varchar(9)[] not null default '{}'`.execute(db);
  await sql`update calendar_preferences set period_order = array[preferred_period] where preferred_period is not null`.execute(db);
  await sql`alter table calendar_preferences drop column preferred_period`.execute(db);
}

export async function down(db: Kysely<Database>) {
  await sql`alter table calendar_preferences add column preferred_period varchar(9)`.execute(db);
  await sql`update calendar_preferences set preferred_period = period_order[1]`.execute(db);
  await sql`alter table calendar_preferences drop column period_order`.execute(db);
}
