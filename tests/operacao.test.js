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

function entrada(vagaId, usuario = usuarios.operador, placa = 'XYZ9K88') {
  return api().post(`/vagas/${vagaId}/entrada`).set('Authorization', usuario).send({ placa });
}

function saida(registroId, usuario = usuarios.operador) {
  return api().post(`/reservas/${registroId}/saida`).set('Authorization', usuario);
}

describe('Operação do dia a dia: entrada → saída', () => {
  test('operador registra a entrada com a placa e a vaga fica ocupada', async () => {
    const resposta = await entrada(1, usuarios.operador, 'xyz-9k88');
    assert.equal(resposta.status, 201);
    assert.equal(resposta.body.placa, 'XYZ9K88');
    assert.equal(resposta.body.numero_vaga, 'A01');
    assert.ok(resposta.body.approved_at);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'OCUPADA');
  });

  test('operador registra a saída: a vaga é liberada e a permanência gravada', async () => {
    const registro = await entrada(1);
    const resposta = await saida(registro.body.id);
    assert.equal(resposta.status, 200);
    assert.ok(resposta.body.finished_at);
    assert.ok(Number.isInteger(resposta.body.duration_seconds));
    assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');
  });

  test('não registra a saída duas vezes (409)', async () => {
    const registro = await entrada(1);
    await saida(registro.body.id);
    assert.equal((await saida(registro.body.id)).status, 409);
  });

  test('o mesmo operador registra vários carros', async () => {
    assert.equal((await entrada(1, usuarios.operador, 'AAA1A11')).status, 201);
    assert.equal((await entrada(3, usuarios.operador, 'BBB2B22')).status, 201);
  });

  test('proprietário e admin também operam', async () => {
    assert.equal((await entrada(1, usuarios.empresario)).status, 201);
    assert.equal((await entrada(4, usuarios.admin)).status, 201);
  });
});

describe('Regras da entrada', () => {
  test('vaga ocupada não recebe outro carro (409)', async () => {
    assert.equal((await entrada(2)).status, 409);
    await entrada(1);
    assert.equal((await entrada(1, usuarios.operador, 'OUT1R00')).status, 409);
  });

  for (const placa of ['12345', 'ABCD123', 'AB1C234', '', 'ABC1D234']) {
    test(`placa inválida "${placa}" retorna 400`, async () => {
      assert.equal((await entrada(1, usuarios.operador, placa)).status, 400);
      assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');
    });
  }

  test('aceita placa no padrão antigo (ABC1234)', async () => {
    const resposta = await entrada(1, usuarios.operador, 'abc 1234');
    assert.equal(resposta.status, 201);
    assert.equal(resposta.body.placa, 'ABC1234');
  });

  test('vaga inexistente retorna 404', async () => {
    assert.equal((await entrada(999, usuarios.admin)).status, 404);
  });
});

describe('Permissões da operação', () => {
  test('operador não opera estacionamento em que não trabalha (403)', async () => {
    assert.equal((await entrada(4, usuarios.operador)).status, 403);
    const registro = await entrada(4, usuarios.outroOperador);
    assert.equal((await saida(registro.body.id, usuarios.operador)).status, 403);
  });

  test('proprietário não opera estacionamento de outro (403)', async () => {
    assert.equal((await entrada(4, usuarios.empresario)).status, 403);
  });

  test('conta sem perfil não opera (403)', async () => {
    assert.equal((await entrada(1, usuarios.semPerfil)).status, 403);
  });

  test('operador removido perde o acesso na hora', async () => {
    await request(ambiente.estacionamentosApp)
      .delete('/estacionamentos/1/operadores/operador-1')
      .set('Authorization', usuarios.empresario);
    assert.equal((await entrada(1)).status, 403);
  });
});

describe('Histórico de movimentações', () => {
  test('proprietário vê o histórico, com quem registrou e a permanência', async () => {
    const registro = await entrada(1);
    await saida(registro.body.id);
    await entrada(3, usuarios.operador, 'BBB2B22');

    const historico = await api().get('/vagas/estacionamento/1/reservas')
      .set('Authorization', usuarios.empresario);
    assert.equal(historico.status, 200);
    assert.deepEqual(historico.body.map(r => [r.placa, r.status]), [
      ['BBB2B22', 'APROVADA'],
      ['XYZ9K88', 'FINALIZADA']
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
  test('dois operadores na mesma vaga ao mesmo tempo: só um consegue', async () => {
    await ambiente.db.query(
      "INSERT INTO operadores_estacionamento (estacionamento_id, uid) VALUES (1, 'operador-2')"
    );
    const respostas = await Promise.all([
      entrada(1, usuarios.operador, 'AAA1A11'),
      entrada(1, usuarios.outroOperador, 'BBB2B22'),
      entrada(1, usuarios.empresario, 'CCC3C33')
    ]);
    assert.equal(respostas.filter(r => r.status === 201).length, 1);
    assert.equal(respostas.filter(r => r.status === 409).length, 2);
    const ativos = await ambiente.db.query(
      "SELECT COUNT(*)::int AS n FROM reservas_veiculos WHERE vaga_id = 1 AND status = 'APROVADA'"
    );
    assert.equal(ativos.rows[0].n, 1);
  });

  test('duas saídas do mesmo carro ao mesmo tempo: só uma vale', async () => {
    const registro = await entrada(1);
    const [a, b] = await Promise.all([saida(registro.body.id), saida(registro.body.id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');
  });
});
