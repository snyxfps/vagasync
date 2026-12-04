const { ensureUsersTable } = require('../../../shared/perfis');

// Compatível com bancos existentes: mantém os CREATE/ALTER idempotentes originais.
module.exports = async function aplicar(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS vagas (
      id SERIAL PRIMARY KEY,
      "estacionamentoId" INTEGER NOT NULL,
      setor TEXT NOT NULL,
      numero TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('LIVRE', 'OCUPADA', 'PENDENTE'))
    )
  `);
  await pool.query('ALTER TABLE vagas DROP CONSTRAINT IF EXISTS vagas_status_check');
  await pool.query(`
    ALTER TABLE vagas ADD CONSTRAINT vagas_status_check
    CHECK (status IN ('LIVRE', 'OCUPADA', 'PENDENTE'))
  `);
  await pool.query(
    'ALTER TABLE vagas ADD COLUMN IF NOT EXISTS "ocupadaPor" TEXT'
  );
  // Posição da vaga no mapa do andar (nula para vagas cadastradas manualmente).
  await pool.query('ALTER TABLE vagas ADD COLUMN IF NOT EXISTS linha INTEGER');
  await pool.query('ALTER TABLE vagas ADD COLUMN IF NOT EXISTS coluna INTEGER');
  await ensureUsersTable(pool);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS vagas_ocupada_por_unica
    ON vagas ("ocupadaPor") WHERE "ocupadaPor" IS NOT NULL
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reservas_veiculos (
      id SERIAL PRIMARY KEY,
      estacionamento_id INTEGER NOT NULL,
      vaga_id INTEGER,
      numero_vaga TEXT NOT NULL,
      setor TEXT NOT NULL,
      usuario_uid TEXT NOT NULL,
      placa TEXT,
      status TEXT NOT NULL
        CHECK (status IN ('PENDENTE', 'APROVADA', 'REJEITADA', 'CANCELADA', 'FINALIZADA')),
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      approved_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ,
      duration_seconds INTEGER,
      decision_by TEXT
    )
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'reservas_veiculos_vaga_fk'
      ) THEN
        ALTER TABLE reservas_veiculos
          ADD CONSTRAINT reservas_veiculos_vaga_fk
          FOREIGN KEY (vaga_id) REFERENCES vagas(id) ON DELETE SET NULL;
      END IF;
    END
    $$
  `);
  // Controle de ocupação sem placa; e quando o proprietário redesenha o mapa,
  // a vaga apagada some, mas o histórico dela fica (vaga_id passa a NULL).
  await pool.query(`
    ALTER TABLE reservas_veiculos
      ALTER COLUMN placa DROP NOT NULL,
      ALTER COLUMN vaga_id DROP NOT NULL
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'reservas_veiculos_vaga_fk' AND confdeltype <> 'n'
      ) THEN
        ALTER TABLE reservas_veiculos DROP CONSTRAINT reservas_veiculos_vaga_fk;
        ALTER TABLE reservas_veiculos
          ADD CONSTRAINT reservas_veiculos_vaga_fk
          FOREIGN KEY (vaga_id) REFERENCES vagas(id) ON DELETE SET NULL;
      END IF;
    END
    $$
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS reservas_veiculos_estacionamento_data
    ON reservas_veiculos (estacionamento_id, requested_at DESC)
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS reservas_veiculos_vaga_ativa
    ON reservas_veiculos (vaga_id) WHERE status IN ('PENDENTE', 'APROVADA')
  `);
  // APP = pedido feito pelo cliente no app; BALCAO = entrada registrada pelo
  // empresário para quem chegou sem o app.
  await pool.query(`
    ALTER TABLE reservas_veiculos
    ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'APP'
      CHECK (origem IN ('APP', 'BALCAO'))
  `);
  // "Um pedido ativo por usuário" vale só para o app: o empresário registra
  // vários carros no balcão. Recria o índice antigo, que não tinha o filtro.
  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE indexname = 'reservas_veiculos_usuario_ativo'
          AND indexdef NOT LIKE '%origem%'
      ) THEN
        DROP INDEX reservas_veiculos_usuario_ativo;
      END IF;
    END
    $$
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS reservas_veiculos_usuario_ativo
    ON reservas_veiculos (usuario_uid)
    WHERE status IN ('PENDENTE', 'APROVADA') AND origem = 'APP'
  `);
  // Vagas de exemplo: só no primeiro start de um banco novo.


};
