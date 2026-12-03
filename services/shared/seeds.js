// Dados de demonstração criados uma única vez por banco.
//
// Sem esse controle, os serviços recriavam os estacionamentos e vagas de
// exemplo a cada inicialização, desfazendo exclusões feitas pelo admin.

async function runSeedOnce(pool, chave, aplicar) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS dados_iniciais (
      chave TEXT PRIMARY KEY,
      aplicado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const jaAplicado = await pool.query(
    'SELECT 1 FROM dados_iniciais WHERE chave = $1',
    [chave]
  );
  if (jaAplicado.rowCount > 0) return false;

  await aplicar();
  await pool.query(
    'INSERT INTO dados_iniciais (chave) VALUES ($1) ON CONFLICT (chave) DO NOTHING',
    [chave]
  );
  return true;
}

module.exports = { runSeedOnce };
