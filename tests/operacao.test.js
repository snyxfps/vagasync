const { describe, test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  iniciarServicos,
  resetarBanco,
  statusDaVaga,
  usuarios
} = require('./helpers');

let ambiente;
let api;

before(async () => {
  ambiente = await iniciarServicos();
  api = () => request(ambiente.vagasApp);
});
beforeEach(() => resetarBanco(ambiente.db));
after(() => ambiente.encerrar());

// Controle simples de ocupação: ocupar e liberar a vaga, sem placa.
function ocupar(vagaId, usuario = usuarios.operador) {
  return api().post(`/vagas/${vagaId}/entrada`).set('Authorization', usuario);
}

function liberar(registroId, usuario = usuarios.operador) {
  return api().post(`/reservas/${registroId}/saida`).set('Authorization', usuario);
}

describe('Operação do dia a dia: ocupar → liberar', () => {
  test('operador marca a vaga como ocupada, sem precisar de placa', async () => {
    const resposta = await ocupar(1);
    assert.equal(resposta.status, 201);
    assert.equal(resposta.body.numero_vaga, 'A01');
    assert.ok(resposta.body.approved_at);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'OCUPADA');
  });

  test('operador libera a vaga e a permanência fica gravada', async () => {
    const registro = await ocupar(1);
    const resposta = await liberar(registro.body.id);
    assert.equal(resposta.status, 200);
    assert.ok(resposta.body.finished_at);
    assert.ok(Number.isInteger(resposta.body.duration_seconds));
    assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');
  });

  test('não libera duas vezes (409)', async () => {
    const registro = await ocupar(1);
    await liberar(registro.body.id);
    assert.equal((await liberar(registro.body.id)).status, 409);
  });

  test('vaga já ocupada não pode ser ocupada de novo (409)', async () => {
    assert.equal((await ocupar(2)).status, 409);
    await ocupar(1);
    assert.equal((await ocupar(1)).status, 409);
  });

  test('o mesmo operador ocupa várias vagas; proprietário e admin também operam', async () => {
    assert.equal((await ocupar(1)).status, 201);
    assert.equal((await ocupar(3, usuarios.empresario)).status, 201);
    assert.equal((await ocupar(4, usuarios.admin)).status, 201);
  });

  test('vaga inexistente retorna 404', async () => {
    assert.equal((await ocupar(999, usuarios.admin)).status, 404);
  });
});

describe('Permissões da operação', () => {
  test('operador não opera estacionamento em que não trabalha (403)', async () => {
    assert.equal((await ocupar(4)).status, 403);
    const registro = await ocupar(4, usuarios.outroOperador);
    assert.equal((await liberar(registro.body.id, usuarios.operador)).status, 403);
  });

  test('proprietário não opera estacionamento de outro (403)', async () => {
    assert.equal((await ocupar(4, usuarios.empresario)).status, 403);
  });

  test('conta sem perfil não opera (403)', async () => {
    assert.equal((await ocupar(1, usuarios.semPerfil)).status, 403);
  });

  test('operador removido perde o acesso na hora', async () => {
    await request(ambiente.estacionamentosApp)
      .delete('/estacionamentos/1/operadores/operador-1')
      .set('Authorization', usuarios.empresario);
    assert.equal((await ocupar(1)).status, 403);
  });
});

describe('Histórico de movimentações', () => {
  test('proprietário vê o histórico, com a vaga, quem registrou e a permanência', async () => {
    const registro = await ocupar(1);
    await liberar(registro.body.id);
    await ocupar(3);

    const historico = await api().get('/vagas/estacionamento/1/reservas')
      .set('Authorization', usuarios.empresario);
    assert.equal(historico.status, 200);
    assert.deepEqual(historico.body.map(r => [r.numero, r.status]), [
      ['B01', 'APROVADA'],
      ['A01', 'FINALIZADA']
    ]);
    assert.equal(historico.body[1].registradoPor, 'Ana Operadora');
    assert.ok(Number.isInteger(historico.body[1].duracaoSegundos));
  });

  test('operador não acessa o histórico (403)', async () => {
    const resposta = await api().get('/vagas/estacionamento/1/reservas')
      .set('Authorization', usuarios.operador);
    assert.equal(resposta.status, 403);
  });
});

describe('Acessos simultâneos', () => {
  test('dois operadores na mesma vaga ao mesmo tempo: só um ocupa', async () => {
    await ambiente.db.query(
      "INSERT INTO operadores_estacionamento (estacionamento_id, uid) VALUES (1, 'operador-2')"
    );
    const respostas = await Promise.all([
      ocupar(1, usuarios.operador),
      ocupar(1, usuarios.outroOperador),
      ocupar(1, usuarios.empresario)
    ]);
    assert.equal(respostas.filter(r => r.status === 201).length, 1);
    assert.equal(respostas.filter(r => r.status === 409).length, 2);
    const ativos = await ambiente.db.query(
      "SELECT COUNT(*)::int AS n FROM reservas_veiculos WHERE vaga_id = 1 AND status = 'APROVADA'"
    );
    assert.equal(ativos.rows[0].n, 1);
  });

  test('duas liberações da mesma vaga ao mesmo tempo: só uma vale', async () => {
    const registro = await ocupar(1);
    const [a, b] = await Promise.all([liberar(registro.body.id), liberar(registro.body.id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');
  });
});
