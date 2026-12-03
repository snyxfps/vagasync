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

async function reservar(vagaId, usuario = usuarios.cliente) {
  return api().post(`/vagas/${vagaId}/reservas`)
    .set('Authorization', usuario)
    .send({ placa: 'ABC1D23' });
}

describe('Consulta de vagas', () => {
  test('GET /vagas lista todas', async () => {
    const resposta = await api().get('/vagas').set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.length, 4);
  });

  test('GET /vagas/:id retorna a vaga', async () => {
    const resposta = await api().get('/vagas/2').set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.numero, 'A02');
    assert.equal(resposta.body.status, 'OCUPADA');
  });

  test('GET /vagas/:id inexistente retorna 404 e ID inválido retorna 400', async () => {
    const inexistente = await api().get('/vagas/999').set('Authorization', usuarios.cliente);
    assert.equal(inexistente.status, 404);
    const invalido = await api().get('/vagas/abc').set('Authorization', usuarios.cliente);
    assert.equal(invalido.status, 400);
  });

  test('GET /vagas/estacionamento/:id lista só as vagas do local', async () => {
    const resposta = await api().get('/vagas/estacionamento/1')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 200);
    assert.deepEqual(resposta.body.map(v => v.numero).sort(), ['A01', 'A02', 'B01']);
  });

  test('a listagem pública não expõe a placa nem o dono da reserva', async () => {
    await reservar(1);
    const resposta = await api().get('/vagas/estacionamento/1')
      .set('Authorization', usuarios.outroCliente);
    const vaga = resposta.body.find(v => v.id === 1);
    assert.equal(vaga.status, 'PENDENTE');
    assert.equal(vaga.placa, null);
    assert.equal(vaga.reservadaPorMim, false);
    assert.equal(vaga.reservaId, null);
  });

  test('o empresário responsável vê a placa e o pedido de cada vaga do mapa', async () => {
    const pedido = await reservar(1);
    const resposta = await api().get('/vagas/estacionamento/1')
      .set('Authorization', usuarios.empresario);
    const vaga = resposta.body.find(v => v.id === 1);
    assert.equal(vaga.placa, 'ABC1D23');
    assert.equal(vaga.reservaId, pedido.body.id);
    assert.equal(vaga.statusReserva, 'PENDENTE');
    assert.equal(vaga.origem, 'APP');

    // Empresário de outro estacionamento não vê a placa.
    const outro = await api().get('/vagas/estacionamento/1')
      .set('Authorization', usuarios.outroEmpresario);
    assert.equal(outro.body.find(v => v.id === 1).placa, null);
  });

  test('resumo e resumo por setor contam livres, ocupadas e pendentes', async () => {
    await reservar(1);
    const resumo = await api().get('/vagas/estacionamento/1/resumo')
      .set('Authorization', usuarios.cliente);
    assert.equal(resumo.status, 200);
    assert.deepEqual(
      { total: resumo.body.total, livres: resumo.body.livres,
        ocupadas: resumo.body.ocupadas, pendentes: resumo.body.pendentes },
      { total: 3, livres: 1, ocupadas: 1, pendentes: 1 }
    );

    const setores = await api().get('/vagas/estacionamento/1/resumo-setores')
      .set('Authorization', usuarios.cliente);
    const terreo = setores.body.setores.find(s => s.setor === 'Térreo');
    assert.deepEqual(
      [terreo.total, terreo.livres, terreo.ocupadas, terreo.pendentes],
      [2, 0, 1, 1]
    );
  });
});

describe('POST /vagas', () => {
  const vaga = (estacionamentoId = 1) => ({
    estacionamentoId, setor: 'Térreo', numero: 'A03', status: 'LIVRE'
  });

  test('empresário cria vaga no próprio estacionamento', async () => {
    const resposta = await api().post('/vagas')
      .set('Authorization', usuarios.empresario).send(vaga());
    assert.equal(resposta.status, 201);
    assert.equal(resposta.body.numero, 'A03');
    assert.equal(resposta.body.estacionamentoId, 1);
  });

  test('empresário não cria vaga em estacionamento de outro (403)', async () => {
    const resposta = await api().post('/vagas')
      .set('Authorization', usuarios.empresario).send(vaga(2));
    assert.equal(resposta.status, 403);
  });

  test('cliente não cria vaga (403)', async () => {
    const resposta = await api().post('/vagas')
      .set('Authorization', usuarios.cliente).send(vaga());
    assert.equal(resposta.status, 403);
  });

  test('admin cria vaga em qualquer estacionamento', async () => {
    const resposta = await api().post('/vagas')
      .set('Authorization', usuarios.admin).send(vaga(2));
    assert.equal(resposta.status, 201);
  });

  test('status inválido retorna 400', async () => {
    const resposta = await api().post('/vagas')
      .set('Authorization', usuarios.empresario)
      .send({ ...vaga(), status: 'QUEBRADA' });
    assert.equal(resposta.status, 400);
  });

  test('admin em estacionamento inexistente recebe 404, não 500', async () => {
    const resposta = await api().post('/vagas')
      .set('Authorization', usuarios.admin).send(vaga(999));
    assert.equal(resposta.status, 404);
    assert.equal(resposta.body.mensagem, 'Estacionamento não encontrado');
  });
});

describe('PUT /vagas/:id', () => {
  const dados = { estacionamentoId: 1, setor: 'Subsolo', numero: 'B09', status: 'OCUPADA' };

  test('empresário atualiza vaga do próprio estacionamento', async () => {
    const resposta = await api().put('/vagas/1')
      .set('Authorization', usuarios.empresario).send(dados);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.numero, 'B09');
    assert.equal(resposta.body.status, 'OCUPADA');
  });

  test('empresário não atualiza vaga de outro estacionamento (403)', async () => {
    const resposta = await api().put('/vagas/4')
      .set('Authorization', usuarios.empresario)
      .send({ ...dados, estacionamentoId: 2 });
    assert.equal(resposta.status, 403);
  });

  test('empresário não move vaga para estacionamento de outro (403)', async () => {
    const resposta = await api().put('/vagas/1')
      .set('Authorization', usuarios.empresario)
      .send({ ...dados, estacionamentoId: 2 });
    assert.equal(resposta.status, 403);
    assert.match(resposta.body.mensagem, /destino/);
  });

  test('admin recebe 404 para vaga inexistente', async () => {
    const resposta = await api().put('/vagas/999')
      .set('Authorization', usuarios.admin).send(dados);
    assert.equal(resposta.status, 404);
  });

  test('não edita vaga com solicitação ativa (409)', async () => {
    await reservar(1);
    const resposta = await api().put('/vagas/1')
      .set('Authorization', usuarios.empresario).send(dados);
    assert.equal(resposta.status, 409);
  });
});

describe('PUT /vagas/:id/status (simulação do sensor)', () => {
  test('empresário altera o status', async () => {
    const resposta = await api().put('/vagas/1/status')
      .set('Authorization', usuarios.empresario).send({ status: 'OCUPADA' });
    assert.equal(resposta.status, 200);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'OCUPADA');
  });

  test('status inválido retorna 400', async () => {
    const resposta = await api().put('/vagas/1/status')
      .set('Authorization', usuarios.empresario).send({ status: 'PENDENTE' });
    assert.equal(resposta.status, 400);
  });

  test('cliente não altera status (403)', async () => {
    const resposta = await api().put('/vagas/1/status')
      .set('Authorization', usuarios.cliente).send({ status: 'OCUPADA' });
    assert.equal(resposta.status, 403);
  });

  test('não altera status de vaga com solicitação ativa (409)', async () => {
    await reservar(1);
    const resposta = await api().put('/vagas/1/status')
      .set('Authorization', usuarios.empresario).send({ status: 'LIVRE' });
    assert.equal(resposta.status, 409);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'PENDENTE');
  });
});

describe('DELETE /vagas/:id', () => {
  test('empresário remove vaga do próprio estacionamento', async () => {
    const resposta = await api().delete('/vagas/3')
      .set('Authorization', usuarios.empresario);
    assert.equal(resposta.status, 204);
    const consulta = await api().get('/vagas/3').set('Authorization', usuarios.cliente);
    assert.equal(consulta.status, 404);
  });

  test('empresário não remove vaga de outro estacionamento (403)', async () => {
    const resposta = await api().delete('/vagas/4')
      .set('Authorization', usuarios.empresario);
    assert.equal(resposta.status, 403);
  });

  test('não remove vaga com histórico de veículos (409)', async () => {
    await reservar(1);
    const resposta = await api().delete('/vagas/1')
      .set('Authorization', usuarios.admin);
    assert.equal(resposta.status, 409);
  });

  test('admin recebe 404 para vaga inexistente', async () => {
    const resposta = await api().delete('/vagas/999')
      .set('Authorization', usuarios.admin);
    assert.equal(resposta.status, 404);
  });
});
