const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { iniciarServicos } = require('./helpers');
const { executarMigracoes } = require('../services/shared/migrations');
let ambiente;
before(async () => { ambiente = await iniciarServicos(); });
after(async () => { if (ambiente) await ambiente.encerrar(); });

test('migração aplicada não roda novamente e preserva dados', async () => {
  const db = ambiente.db;
  await db.query("DELETE FROM schema_migrations WHERE servico = 'teste-migracoes'");
  await db.query('DROP TABLE IF EXISTS teste_migracao_dados');
  const migracao = { id: '001', aplicar: async cliente => {
    await cliente.query('CREATE TABLE teste_migracao_dados (valor INTEGER)');
    await cliente.query('INSERT INTO teste_migracao_dados VALUES (42)');
  } };
  try {
    await executarMigracoes(db, 'teste-migracoes', [migracao]);
    await executarMigracoes(db, 'teste-migracoes', [migracao]);
    assert.deepEqual((await db.query('SELECT valor FROM teste_migracao_dados')).rows, [{ valor: 42 }]);
  } finally {
    await db.query('DROP TABLE IF EXISTS teste_migracao_dados');
    await db.query("DELETE FROM schema_migrations WHERE servico = 'teste-migracoes'");
  }
});

test('erro desfaz alterações e não registra migração como concluída', async () => {
  const db = ambiente.db;
  await assert.rejects(executarMigracoes(db, 'teste-falha', [{ id: '001', aplicar: async cliente => {
    await cliente.query('CREATE TABLE teste_migracao_falha (id INTEGER)');
    throw new Error('falha proposital');
  } }]), /falha proposital/);
  assert.equal((await db.query("SELECT to_regclass('teste_migracao_falha') AS tabela")).rows[0].tabela, null);
  assert.equal((await db.query("SELECT 1 FROM schema_migrations WHERE servico = 'teste-falha'")).rowCount, 0);
});
