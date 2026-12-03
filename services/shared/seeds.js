// Dados de demonstração (estacionamentos "VagaSync Centro" e "VagaSync Moinhos").
//
// - Desligados por padrão: o banco começa vazio. Para criá-los, defina
//   DADOS_EXEMPLO=true no .env.
// - Quando ligados, são criados uma única vez por banco: sem esse controle,
//   os serviços recriavam os exemplos a cada inicialização, desfazendo
//   exclusões feitas pelo admin.

const dadosDeExemploLigados = () => process.env.DADOS_EXEMPLO === 'true';

async function runSeedOnce(pool, chave, aplicar) {
  // Sem marcar nada: se alguém ligar a opção depois, os exemplos ainda são criados.
  if (!dadosDeExemploLigados()) return false;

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
