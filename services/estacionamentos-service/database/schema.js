const pool = require('./pool');
const { executarMigracoes } = require('../../shared/migrations');
const { runSeedOnce } = require('../../shared/seeds');

async function initDatabase() {
  await executarMigracoes(pool, 'estacionamentos', [
    { id: '001-initial', aplicar: require('./migrations/001-initial') }
  ]);
  await runSeedOnce(pool, 'estacionamentos-demonstracao', async () => {
    await pool.query(`
      INSERT INTO estacionamentos (id, nome, endereco, cidade)
      VALUES
        (1, 'VagaSync Centro', 'Av. Borges de Medeiros, 1000', 'Porto Alegre'),
        (2, 'VagaSync Moinhos', 'Rua Padre Chagas, 500', 'Porto Alegre')
      ON CONFLICT (id) DO NOTHING
    `);
    await pool.query(`
      SELECT setval(
        pg_get_serial_sequence('estacionamentos', 'id'),
        COALESCE((SELECT MAX(id) FROM estacionamentos), 1)
      )
    `);
  });
}

module.exports = { initDatabase };
