const { ensureUsersTable } = require('../../../shared/perfis');

// Compatível com bancos existentes: mantém os CREATE/ALTER idempotentes originais.
module.exports = async function aplicar(pool) {
  await ensureUsersTable(pool);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS estacionamentos (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      endereco TEXT NOT NULL,
      cidade TEXT NOT NULL,
      "ownerUid" TEXT
    )
  `);
  await pool.query(
    'ALTER TABLE estacionamentos ADD COLUMN IF NOT EXISTS "ownerUid" TEXT'
  );
  // Operadores: contas criadas pelo proprietário para operar o estacionamento.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS operadores_estacionamento (
      estacionamento_id INTEGER NOT NULL REFERENCES estacionamentos(id) ON DELETE CASCADE,
      uid TEXT NOT NULL REFERENCES usuarios(uid) ON DELETE CASCADE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (estacionamento_id, uid)
    )
  `);
  // Andares: grade de fileiras (linhas) x colunas desenhada pelo admin.
  // As colunas de metragem são do modelo antigo (estimativa por área) e
  // ficam opcionais para não quebrar bancos já existentes.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS andares_estacionamento (
      id SERIAL PRIMARY KEY,
      "estacionamentoId" INTEGER NOT NULL REFERENCES estacionamentos(id) ON DELETE CASCADE,
      nome TEXT NOT NULL,
      linhas INTEGER CHECK (linhas BETWEEN 1 AND 26),
      colunas INTEGER CHECK (colunas BETWEEN 1 AND 40),
      largura NUMERIC CHECK (largura > 0),
      comprimento NUMERIC CHECK (comprimento > 0),
      "larguraVaga" NUMERIC CHECK ("larguraVaga" > 0),
      "comprimentoVaga" NUMERIC CHECK ("comprimentoVaga" > 0),
      "percentualCirculacao" NUMERIC
        CHECK ("percentualCirculacao" BETWEEN 0 AND 70),
      capacidade INTEGER NOT NULL CHECK (capacidade >= 0),
      UNIQUE ("estacionamentoId", nome)
    )
  `);
  await pool.query(`
    ALTER TABLE andares_estacionamento
      ADD COLUMN IF NOT EXISTS linhas INTEGER CHECK (linhas BETWEEN 1 AND 26),
      ADD COLUMN IF NOT EXISTS colunas INTEGER CHECK (colunas BETWEEN 1 AND 40),
      ALTER COLUMN largura DROP NOT NULL,
      ALTER COLUMN comprimento DROP NOT NULL,
      ALTER COLUMN "larguraVaga" DROP NOT NULL,
      ALTER COLUMN "comprimentoVaga" DROP NOT NULL,
      ALTER COLUMN "percentualCirculacao" DROP NOT NULL
  `);
  // O responsável precisa existir em "usuarios". NOT VALID: não revalida
  // estacionamentos antigos, só os novos e as alterações.
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'estacionamentos_responsavel_fk'
      ) THEN
        ALTER TABLE estacionamentos
          ADD CONSTRAINT estacionamentos_responsavel_fk
          FOREIGN KEY ("ownerUid") REFERENCES usuarios(uid)
          ON DELETE SET NULL NOT VALID;
      END IF;
    END
    $$
  `);
  // Estacionamentos de exemplo: só no primeiro start de um banco novo.

  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'vagas_estacionamento_fk'
      ) THEN
        ALTER TABLE vagas
          ADD CONSTRAINT vagas_estacionamento_fk
          FOREIGN KEY ("estacionamentoId")
          REFERENCES estacionamentos(id) ON DELETE RESTRICT;
      END IF;
    END
    $$
  `);

};
