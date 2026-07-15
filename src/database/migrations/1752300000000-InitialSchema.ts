import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1752300000000 implements MigrationInterface {
  name = 'InitialSchema1752300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE programs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        currency char(3) NOT NULL,
        total_limit numeric(18,2) NOT NULL,
        reserved numeric(18,2) NOT NULL DEFAULT 0,
        treasury_version bigint NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        -- reserved may legitimately exceed total_limit after a treasury
        -- reconciliation lowers the limit; the upper bound is enforced by the
        -- reservation write path, not by the schema.
        CONSTRAINT chk_programs_reserved_non_negative CHECK (reserved >= 0),
        CONSTRAINT chk_programs_limit_non_negative CHECK (total_limit >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE reservations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        program_id uuid NOT NULL REFERENCES programs(id),
        invoice_id text NOT NULL,
        invoice_amount numeric(18,2) NOT NULL,
        invoice_currency char(3) NOT NULL,
        fx_rate numeric(18,8) NOT NULL,
        reserved_amount numeric(18,2) NOT NULL,
        status text NOT NULL DEFAULT 'ACTIVE',
        created_at timestamptz NOT NULL DEFAULT now(),
        released_at timestamptz,
        CONSTRAINT uq_reservations_program_invoice UNIQUE (program_id, invoice_id),
        CONSTRAINT chk_reservations_status CHECK (status IN ('ACTIVE', 'RELEASED')),
        CONSTRAINT chk_reservations_amount_positive CHECK (invoice_amount > 0),
        CONSTRAINT chk_reservations_reserved_positive CHECK (reserved_amount > 0)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX ix_reservations_program_status ON reservations (program_id, status)`,
    );

    await queryRunner.query(`
      CREATE TABLE capacity_ledger (
        id bigserial PRIMARY KEY,
        program_id uuid NOT NULL REFERENCES programs(id),
        entry_type text NOT NULL,
        amount numeric(18,2) NOT NULL,
        total_limit_after numeric(18,2) NOT NULL,
        reserved_after numeric(18,2) NOT NULL,
        reference text,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_ledger_entry_type CHECK (
          entry_type IN ('PROGRAM_CREATED', 'RESERVE', 'RELEASE', 'TREASURY_ADJUST', 'RECONCILE')
        )
      )
    `);
    await queryRunner.query(
      `CREATE INDEX ix_ledger_program_created ON capacity_ledger (program_id, created_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE processed_messages (
        message_id text PRIMARY KEY,
        topic text NOT NULL,
        processed_at timestamptz NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE processed_messages`);
    await queryRunner.query(`DROP TABLE capacity_ledger`);
    await queryRunner.query(`DROP TABLE reservations`);
    await queryRunner.query(`DROP TABLE programs`);
  }
}
