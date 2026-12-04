const pool = require('./pool');
const { executarMigracoes } = require('../../shared/migrations');
const { runSeedOnce } = require('../../shared/seeds');

async function initDatabase() {
  await executarMigracoes(pool, 'vagas', [
    { id: '001-initial', aplicar: require('./migrations/001-initial') }
  ]);
  await runSeedOnce(pool, 'vagas-demonstracao', async () => {
    await pool.query(`
      INSERT INTO vagas ("id", "estacionamentoId", setor, numero, status)
      VALUES
        (1, 1, 'Térreo', 'A01', 'LIVRE'),
        (2, 1, 'Térreo', 'A02', 'OCUPADA'),
        (3, 1, 'Subsolo', 'B01', 'LIVRE'),
        (4, 2, 'Térreo', 'A01', 'OCUPADA'),
        (5, 2, '1º Andar', 'C01', 'LIVRE')
      ON CONFLICT (id) DO NOTHING
    `);
    await pool.query(`
      SELECT setval(
        pg_get_serial_sequence('vagas', 'id'),
        COALESCE((SELECT MAX(id) FROM vagas), 1)
      )
    `);
  });
}

module.exports = { initDatabase };
