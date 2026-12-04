// Uma migração é confirmada junto com seu registro, na mesma transação.
// O lock serializa os dois serviços, que compartilham tabelas neste projeto.
async function executarMigracoes(pool, servico, migracoes) {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query('SELECT pg_advisory_xact_lock(72614320)');
    await cliente.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      servico TEXT NOT NULL, id TEXT NOT NULL,
      aplicado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (servico, id)
    )`);
    for (const migracao of migracoes) {
      const existe = await cliente.query(
        'SELECT 1 FROM schema_migrations WHERE servico = $1 AND id = $2',
        [servico, migracao.id]
      );
      if (existe.rowCount) continue;
      await migracao.aplicar(cliente);
      await cliente.query('INSERT INTO schema_migrations (servico, id) VALUES ($1, $2)', [servico, migracao.id]);
    }
    await cliente.query('COMMIT');
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }
}
module.exports = { executarMigracoes };
