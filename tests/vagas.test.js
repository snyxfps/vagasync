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

function entrada(vagaId, usuario = usuarios.operador, placa = 'ABC1D23') {
  return api().post(`/vagas/${vagaId}/entrada`).set('Authorization', usuario).send({ placa });
}

describe('Consulta de vagas', () => {
  test('GET /vagas (todas as vagas) é só do admin', async () => {
    const admin = await api().get('/vagas').set('Authorization', usuarios.admin);
    assert.equal(admin.status, 200);
    assert.equal(admin.body.length, 4);
    for (const usuario of [usuarios.empresario, usuarios.operador, usuarios.semPerfil]) {
      assert.equal((await api().get('/vagas').set('Authorization', usuario)).status, 403);
    }
  });

  test('GET /vagas/:id: operador vê vagas do seu estacionamento, não de outro', async () => {
    const propria = await api().get('/vagas/2').set('Authorization', usuarios.operador);
    assert.equal(propria.status, 200);
    assert.equal(propria.body.numero, 'A02');
    const deOutro = await api().get('/vagas/4').set('Authorization', usuarios.operador);
    assert.equal(deOutro.status, 403);
  });

  test('GET /vagas/:id inexistente retorna 404 e ID inválido retorna 400', async () => {
    assert.equal((await api().get('/vagas/999').set('Authorization', usuarios.admin)).status, 404);
    assert.equal((await api().get('/vagas/abc').set('Authorization', usuarios.admin)).status, 400);
  });

  test('mapa do estacionamento mostra a placa de quem está na vaga', async () => {
    await entrada(1);
    const resposta = await api().get('/vagas/estacionamento/1')
      .set('Authorization', usuarios.operador);
    assert.equal(resposta.status, 200);
    assert.deepEqual(resposta.body.map(v => v.numero).sort(), ['A01', 'A02', 'B01']);
    const vaga = resposta.body.find(v => v.id === 1);
    assert.equal(vaga.status, 'OCUPADA');
    assert.equal(vaga.placa, 'ABC1D23');
    assert.equal(vaga.registradoPor, 'Ana Operadora');
    assert.ok(vaga.registroId);
  });

  test('mapa de outro estacionamento e conta sem perfil recebem 403', async () => {
    assert.equal((await api().get('/vagas/estacionamento/2')
      .set('Authorization', usuarios.operador)).status, 403);
    assert.equal((await api().get('/vagas/estacionamento/1')
      .set('Authorization', usuarios.semPerfil)).status, 403);
  });

  test('resumo e resumo por setor contam livres e ocupadas', async () => {
    await entrada(1);
    const resumo = await api().get('/vagas/estacionamento/1/resumo')
      .set('Authorization', usuarios.operador);
    assert.equal(resumo.status, 200);
    assert.deepEqual(
      [resumo.body.total, resumo.body.livres, resumo.body.ocupadas],
      [3, 1, 2]
    );
    const setores = await api().get('/vagas/estacionamento/1/resumo-setores')
      .set('Authorization', usuarios.operador);
    const terreo = setores.body.setores.find(s => s.setor === 'Térreo');
    assert.deepEqual([terreo.total, terreo.livres, terreo.ocupadas], [2, 0, 2]);
  });
});

describe('Ajuste manual de vagas (proprietário ou admin)', () => {
  const vaga = (estacionamentoId = 1) => ({
    estacionamentoId, setor: 'Térreo', numero: 'A03', status: 'LIVRE'
  });

  test('proprietário cria vaga no próprio estacionamento; operador não (403)', async () => {
    const criada = await api().post('/vagas').set('Authorization', usuarios.empresario).send(vaga());
    assert.equal(criada.status, 201);
    assert.equal(criada.body.numero, 'A03');
    const operador = await api().post('/vagas').set('Authorization', usuarios.operador).send(vaga());
    assert.equal(operador.status, 403);
  });

  test('proprietário não cria vaga em estacionamento de outro (403)', async () => {
    const resposta = await api().post('/vagas')
      .set('Authorization', usuarios.empresario).send(vaga(2));
    assert.equal(resposta.status, 403);
  });

  test('admin cria em qualquer estacionamento e recebe 404 se não existe', async () => {
    assert.equal((await api().post('/vagas')
      .set('Authorization', usuarios.admin).send(vaga(2))).status, 201);
    const inexistente = await api().post('/vagas')
      .set('Authorization', usuarios.admin).send(vaga(999));
    assert.equal(inexistente.status, 404);
    assert.equal(inexistente.body.mensagem, 'Estacionamento não encontrado');
  });

  test('status inválido retorna 400', async () => {
    const resposta = await api().post('/vagas')
      .set('Authorization', usuarios.empresario)
      .send({ ...vaga(), status: 'QUEBRADA' });
    assert.equal(resposta.status, 400);
  });

  test('proprietário edita vaga, mas não move para estacionamento de outro', async () => {
    const dados = { estacionamentoId: 1, setor: 'Subsolo', numero: 'B09', status: 'LIVRE' };
    const editada = await api().put('/vagas/1').set('Authorization', usuarios.empresario).send(dados);
    assert.equal(editada.status, 200);
    assert.equal(editada.body.numero, 'B09');
    const movida = await api().put('/vagas/1')
      .set('Authorization', usuarios.empresario).send({ ...dados, estacionamentoId: 2 });
    assert.equal(movida.status, 403);
  });

  test('não edita nem muda o status de vaga com veículo (409)', async () => {
    await entrada(1);
    const edicao = await api().put('/vagas/1').set('Authorization', usuarios.empresario)
      .send({ estacionamentoId: 1, setor: 'Térreo', numero: 'A01', status: 'LIVRE' });
    assert.equal(edicao.status, 409);
    const status = await api().put('/vagas/1/status')
      .set('Authorization', usuarios.empresario).send({ status: 'LIVRE' });
    assert.equal(status.status, 409);
    assert.equal(await statusDaVaga(ambiente.db, 1), 'OCUPADA');
  });

  test('proprietário libera vaga marcada como ocupada sem veículo', async () => {
    const resposta = await api().put('/vagas/2/status')
      .set('Authorization', usuarios.empresario).send({ status: 'LIVRE' });
    assert.equal(resposta.status, 200);
    assert.equal(await statusDaVaga(ambiente.db, 2), 'LIVRE');
  });

  test('remove vaga sem histórico; com histórico retorna 409', async () => {
    assert.equal((await api().delete('/vagas/3')
      .set('Authorization', usuarios.empresario)).status, 204);
    await entrada(1);
    assert.equal((await api().delete('/vagas/1')
      .set('Authorization', usuarios.admin)).status, 409);
  });
});
