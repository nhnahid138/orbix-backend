import { MigrationInterface, QueryRunner } from 'typeorm';

export class GuestOrders1764800000000 implements MigrationInterface {
  name = 'GuestOrders1764800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE orders ALTER COLUMN user_id DROP NOT NULL;
      ALTER TABLE orders ADD COLUMN guest_name varchar(120);
      ALTER TABLE orders ADD COLUMN guest_phone varchar(20);
      ALTER TABLE orders ADD COLUMN guest_token_hash varchar(64);
      CREATE UNIQUE INDEX uq_orders_guest_idempotency
      ON orders(guest_phone, idempotency_key)
      WHERE guest_phone IS NOT NULL AND idempotency_key IS NOT NULL;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS uq_orders_guest_idempotency;
      ALTER TABLE orders DROP COLUMN guest_token_hash;
      ALTER TABLE orders DROP COLUMN guest_phone;
      ALTER TABLE orders DROP COLUMN guest_name;
      ALTER TABLE orders ALTER COLUMN user_id SET NOT NULL;
    `);
  }
}
