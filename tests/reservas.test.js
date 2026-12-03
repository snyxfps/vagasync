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

function solicitar(vagaId, usuario = usuarios.cliente, placa = 'ABC1D23') {
  return api().post(`/vagas/${vagaId}/reservas`)
    .set('Authorization', usuario)
    .send({ placa });
}

function decidir(reservaId, acao, usuario = usuarios.empresario) {
  return api().post(`/reservas/${reservaId}/${acao}`).set('Authorization', usuario);
}

describe('Fluxo completo: pedido → aprovação → saída', () => {
  test('cliente pede, empresário aprova e registra a saída', async () => {
    // 1. Cliente solicita a vaga; a placa é normalizada.
    const pedido = await solicitar(1, usuarios.cliente, 'abc-1d23');
    assert.equal(pedido.status, 201);
    assert.equal(pedido.body.status, 'PENDENTE');
    assert.equal(pedido.body.placa, 'ABC1D23');
    assert.equal(await statusDaVaga(ambiente.db, 1), 'PENDENTE');

    // O cliente enxerga que a vaga é dele; outro cliente não.
    const minha = await api().get('/vagas/1').set('Authorization', usuarios.cliente);
    assert.equal(minha.body.reservadaPorMim, true);
    assert.equal(minha.body.reservaId, pedido.body.id);
    const alheia = await api().get('/vagas/1').set('Authorization', usuarios.outroCliente);
    assert.equal(alheia.body.reservadaPorMim, false);

    // 2. Empresário vê o pedido e aprova: a vaga fica ocupada.
    const pedidos = await api().get('/vagas/estacionamento/1/reservas')
      .set('Authorization', usuarios.empresario);
    assert.equal(pedidos.status, 200);
    assert.equal(pedidos.body[0].placa, 'ABC1D23');
    assert.equal(pedidos.body[0].status, 'PENDENTE');

    const aprovacao = await decidir(pedido.body.id, 'aprovar');
    assert.equal(aprovacao.status, 200);
    assert.ok(aprovacao.body.approved_at);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'OCUPADA');

    // 3. Saída: a vaga é liberada e a duração é gravada.
    const saida = await decidir(pedido.body.id, 'saida');
    assert.equal(saida.status, 200);
    assert.ok(saida.body.finished_at);
    assert.ok(Number.isInteger(saida.body.duration_seconds));
    assert.ok(saida.body.duration_seconds >= 0);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');

    const historico = await api().get('/vagas/estacionamento/1/reservas')
      .set('Authorization', usuarios.empresario);
    assert.equal(historico.body[0].status, 'FINALIZADA');
  });

  test('depois da saída o cliente pode pedir outra vaga', async () => {
    const pedido = await solicitar(1);
    await decidir(pedido.body.id, 'aprovar');
    await decidir(pedido.body.id, 'saida');
    const novo = await solicitar(3);
    assert.equal(novo.status, 201);
  });
});

describe('Recusa e cancelamento', () => {
  test('empresário recusa: a vaga volta a ficar livre', async () => {
    const pedido = await solicitar(1);
    const recusa = await decidir(pedido.body.id, 'rejeitar');
    assert.equal(recusa.status, 200);
    assert.equal(recusa.body.status, 'REJEITADA');
    assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');
  });

  test('não aprova um pedido já recusado (409)', async () => {
    const pedido = await solicitar(1);
    await decidir(pedido.body.id, 'rejeitar');
    const aprovacao = await decidir(pedido.body.id, 'aprovar');
    assert.equal(aprovacao.status, 409);
  });

  test('cliente cancela o próprio pedido pendente', async () => {
    const pedido = await solicitar(1);
    const cancelamento = await api().delete(`/reservas/${pedido.body.id}`)
      .set('Authorization', usuarios.cliente);
    assert.equal(cancelamento.status, 204);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');

    const repetido = await api().delete(`/reservas/${pedido.body.id}`)
      .set('Authorization', usuarios.cliente);
    assert.equal(repetido.status, 409);
  });

  test('cliente não cancela pedido de outra pessoa (404)', async () => {
    const pedido = await solicitar(1);
    const resposta = await api().delete(`/reservas/${pedido.body.id}`)
      .set('Authorization', usuarios.outroCliente);
    assert.equal(resposta.status, 404);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'PENDENTE');
  });

  test('não cancela pedido já aprovado (409)', async () => {
    const pedido = await solicitar(1);
    await decidir(pedido.body.id, 'aprovar');
    const resposta = await api().delete(`/reservas/${pedido.body.id}`)
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 409);
  });

  test('não registra saída de pedido ainda pendente (409)', async () => {
    const pedido = await solicitar(1);
    const saida = await decidir(pedido.body.id, 'saida');
    assert.equal(saida.status, 409);
  });
});

describe('Permissões sobre pedidos', () => {
  test('cliente não aprova, recusa nem registra saída (403)', async () => {
    const pedido = await solicitar(1);
    for (const acao of ['aprovar', 'rejeitar', 'saida']) {
      const resposta = await decidir(pedido.body.id, acao, usuarios.cliente);
      assert.equal(resposta.status, 403, acao);
    }
  });

  test('cliente não lista os pedidos do estacionamento (403)', async () => {
    const resposta = await api().get('/vagas/estacionamento/1/reservas')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 403);
  });

  test('empresário não decide pedidos de outro estacionamento (403)', async () => {
    const pedido = await solicitar(1);
    const resposta = await decidir(pedido.body.id, 'aprovar', usuarios.outroEmpresario);
    assert.equal(resposta.status, 403);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'PENDENTE');

    const lista = await api().get('/vagas/estacionamento/1/reservas')
      .set('Authorization', usuarios.outroEmpresario);
    assert.equal(lista.status, 403);
  });

  test('admin decide pedidos de qualquer estacionamento', async () => {
    const pedido = await solicitar(4);
    const resposta = await decidir(pedido.body.id, 'aprovar', usuarios.admin);
    assert.equal(resposta.status, 200);
  });

  test('pedido inexistente retorna 404 para o empresário', async () => {
    const resposta = await decidir(999, 'aprovar');
    assert.equal(resposta.status, 404);
  });
});

describe('Regras do pedido', () => {
  for (const placa of ['12345', 'ABCD123', 'AB1C234', '', 'ABC1D234']) {
    test(`placa inválida "${placa}" retorna 400`, async () => {
      const resposta = await solicitar(1, usuarios.cliente, placa);
      assert.equal(resposta.status, 400);
      assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');
    });
  }

  test('aceita placa no padrão antigo (ABC1234)', async () => {
    const resposta = await solicitar(1, usuarios.cliente, 'abc 1234');
    assert.equal(resposta.status, 201);
    assert.equal(resposta.body.placa, 'ABC1234');
  });

  test('vaga ocupada não pode ser pedida (409)', async () => {
    const resposta = await solicitar(2);
    assert.equal(resposta.status, 409);
  });

  test('vaga inexistente retorna 404', async () => {
    const resposta = await solicitar(999);
    assert.equal(resposta.status, 404);
  });

  test('vaga já pedida por outra pessoa não pode ser pedida (409)', async () => {
    await solicitar(1, usuarios.outroCliente);
    const resposta = await solicitar(1);
    assert.equal(resposta.status, 409);
  });

  test('cada usuário só pode ter um pedido ativo (409)', async () => {
    await solicitar(1);
    const segundo = await solicitar(3);
    assert.equal(segundo.status, 409);
    assert.equal(segundo.body.mensagem, 'Você já possui uma reserva ativa');
    assert.equal(await statusDaVaga(ambiente.db, 3), 'LIVRE');
  });
});

describe('Entrada pelo balcão (empresário registra a placa)', () => {
  function entrada(vagaId, usuario = usuarios.empresario, placa = 'XYZ9K88') {
    return api().post(`/vagas/${vagaId}/entrada`)
      .set('Authorization', usuario)
      .send({ placa });
  }

  test('empresário registra a entrada e a vaga fica ocupada na hora', async () => {
    const resposta = await entrada(1, usuarios.empresario, 'xyz-9k88');
    assert.equal(resposta.status, 201);
    assert.equal(resposta.body.status, 'APROVADA');
    assert.equal(resposta.body.origem, 'BALCAO');
    assert.equal(resposta.body.placa, 'XYZ9K88');
    assert.ok(resposta.body.approved_at);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'OCUPADA');

    const saida = await decidir(resposta.body.id, 'saida');
    assert.equal(saida.status, 200);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');
  });

  test('carro do balcão não aparece como "sua vaga" para quem registrou', async () => {
    await entrada(1);
    const vaga = await api().get('/vagas/1').set('Authorization', usuarios.empresario);
    assert.equal(vaga.body.status, 'OCUPADA');
    assert.equal(vaga.body.reservadaPorMim, false);
  });

  test('empresário registra vários carros do balcão ao mesmo tempo', async () => {
    const primeira = await entrada(1, usuarios.empresario, 'AAA1A11');
    const segunda = await entrada(3, usuarios.empresario, 'BBB2B22');
    assert.equal(primeira.status, 201);
    assert.equal(segunda.status, 201);
  });

  test('não registra entrada em vaga ocupada ou pendente (409)', async () => {
    assert.equal((await entrada(2)).status, 409);
    await solicitar(1);
    assert.equal((await entrada(1)).status, 409);
  });

  test('placa inválida retorna 400', async () => {
    const resposta = await entrada(1, usuarios.empresario, '123');
    assert.equal(resposta.status, 400);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'LIVRE');
  });

  test('cliente não registra entrada (403)', async () => {
    assert.equal((await entrada(1, usuarios.cliente)).status, 403);
  });

  test('empresário não registra entrada em estacionamento de outro (403)', async () => {
    assert.equal((await entrada(4)).status, 403);
  });

  test('admin registra em qualquer estacionamento e recebe 404 para vaga inexistente', async () => {
    assert.equal((await entrada(4, usuarios.admin)).status, 201);
    assert.equal((await entrada(999, usuarios.admin)).status, 404);
  });

  test('entrada do balcão aparece no controle de veículos', async () => {
    await entrada(1);
    const lista = await api().get('/vagas/estacionamento/1/reservas')
      .set('Authorization', usuarios.empresario);
    assert.equal(lista.body[0].placa, 'XYZ9K88');
    assert.equal(lista.body[0].origem, 'BALCAO');
    assert.equal(lista.body[0].status, 'APROVADA');
  });
});

describe('Pedidos simultâneos', () => {
  test('mesmo usuário pedindo várias vagas ao mesmo tempo: só um pedido passa', async () => {
    const respostas = await Promise.all([1, 3, 4, 1, 3].map(id => solicitar(id)));
    const aceitos = respostas.filter(r => r.status === 201);
    assert.equal(aceitos.length, 1);
    assert.ok(respostas.every(r => r.status === 201 || r.status === 409));

    // Nenhuma vaga ficou travada por um pedido que falhou.
    const pendentes = await ambiente.db.query(
      "SELECT id FROM vagas WHERE status = 'PENDENTE'"
    );
    assert.deepEqual(pendentes.rows.map(r => r.id), [aceitos[0].body.vaga_id]);
  });

  test('vários usuários pedindo a mesma vaga ao mesmo tempo: só um consegue', async () => {
    const clientes = ['c1', 'c2', 'c3', 'c4', 'c5'].map(uid => `Bearer teste:${uid}`);
    const respostas = await Promise.all(clientes.map(usuario => solicitar(1, usuario)));
    assert.equal(respostas.filter(r => r.status === 201).length, 1);
    assert.equal(respostas.filter(r => r.status === 409).length, 4);

    const ativos = await ambiente.db.query(
      "SELECT COUNT(*)::int AS n FROM reservas_veiculos WHERE status = 'PENDENTE'"
    );
    assert.equal(ativos.rows[0].n, 1);
  });

  test('aprovar e recusar o mesmo pedido ao mesmo tempo: só uma decisão vale', async () => {
    const pedido = await solicitar(1);
    const [aprovar, rejeitar] = await Promise.all([
      decidir(pedido.body.id, 'aprovar'),
      decidir(pedido.body.id, 'rejeitar')
    ]);
    assert.deepEqual([aprovar.status, rejeitar.status].sort(), [200, 409]);

    const status = await statusDaVaga(ambiente.db, 1);
    assert.equal(status, aprovar.status === 200 ? 'OCUPADA' : 'LIVRE');
  });
});
