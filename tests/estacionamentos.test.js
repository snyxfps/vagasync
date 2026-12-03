const { describe, test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { iniciarServicos, resetarBanco, usuarios } = require('./helpers');

let ambiente;
let api;

before(async () => {
  ambiente = await iniciarServicos();
  api = () => request(ambiente.estacionamentosApp);
});
beforeEach(() => resetarBanco(ambiente.db));
after(() => ambiente.encerrar());

const novoEstacionamento = (andares) => ({
  nome: 'Zona Sul',
  endereco: 'Av. Wenceslau Escobar, 1000',
  cidade: 'Porto Alegre',
  andares: andares ?? [{
    nome: 'Térreo',
    largura: 25,
    comprimento: 30,
    larguraVaga: 2.5,
    comprimentoVaga: 5,
    percentualCirculacao: 35
  }]
});

describe('GET /estacionamentos', () => {
  test('cliente vê todos, sem permissão de administrar', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.length, 2);
    assert.ok(resposta.body.every(e => e.administravel === false));
  });

  test('empresário só administra o próprio estacionamento', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.empresario);
    assert.deepEqual(
      resposta.body.map(e => [e.id, e.administravel]),
      [[1, true], [2, false]]
    );
  });

  test('admin administra todos', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.admin);
    assert.ok(resposta.body.every(e => e.administravel === true));
  });
});

describe('GET /estacionamentos/:id', () => {
  test('retorna o estacionamento', async () => {
    const resposta = await api().get('/estacionamentos/1')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.nome, 'Centro');
    assert.equal(resposta.body.cidade, 'Porto Alegre');
  });

  test('inexistente retorna 404', async () => {
    const resposta = await api().get('/estacionamentos/999')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 404);
  });

  test('ID inválido retorna 400', async () => {
    const resposta = await api().get('/estacionamentos/abc')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 400);
  });
});

describe('POST /estacionamentos', () => {
  test('cliente não pode cadastrar (403)', async () => {
    const resposta = await api().post('/estacionamentos')
      .set('Authorization', usuarios.cliente)
      .send(novoEstacionamento());
    assert.equal(resposta.status, 403);
  });

  test('empresário cadastra e as vagas são geradas pela estimativa', async () => {
    const resposta = await api().post('/estacionamentos')
      .set('Authorization', usuarios.empresario)
      .send(novoEstacionamento());
    assert.equal(resposta.status, 201);
    // 25 x 30 = 750 m², 65% útil = 487,5 m² / 12,5 m² por vaga = 39 vagas
    assert.equal(resposta.body.totalVagas, 39);
    assert.equal(resposta.body.andares[0].capacidade, 39);

    const id = resposta.body.id;
    const vagas = await request(ambiente.vagasApp)
      .get(`/vagas/estacionamento/${id}`)
      .set('Authorization', usuarios.cliente);
    assert.equal(vagas.body.length, 39);
    const numeros = vagas.body.map(v => v.numero);
    // 10 vagas por fileira (25 m / 2,5 m): A1..A10, B1..B10, ..., D1..D9
    assert.ok(numeros.includes('A1'));
    assert.ok(numeros.includes('A10'));
    assert.ok(numeros.includes('D9'));
    assert.ok(!numeros.includes('D10'));
    assert.ok(vagas.body.every(v => v.status === 'LIVRE'));

    const andares = await api().get(`/estacionamentos/${id}/andares`)
      .set('Authorization', usuarios.cliente);
    assert.equal(andares.status, 200);
    assert.equal(andares.body.length, 1);
    assert.equal(andares.body[0].nome, 'Térreo');
  });

  test('o novo estacionamento pertence a quem cadastrou', async () => {
    const criado = await api().post('/estacionamentos')
      .set('Authorization', usuarios.empresario)
      .send(novoEstacionamento());
    const doOutro = await api().get(`/estacionamentos/${criado.body.id}`)
      .set('Authorization', usuarios.outroEmpresario);
    assert.equal(doOutro.body.administravel, false);
  });

  test('admin também pode cadastrar', async () => {
    const resposta = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
      .send(novoEstacionamento());
    assert.equal(resposta.status, 201);
  });

  const invalidos = [
    ['sem andares', { ...novoEstacionamento(), andares: [] }],
    ['sem nome', { ...novoEstacionamento(), nome: '  ' }],
    ['andares com nomes repetidos', novoEstacionamento([
      { nome: 'Térreo', largura: 10, comprimento: 10 },
      { nome: 'térreo', largura: 10, comprimento: 10 }
    ])],
    ['circulação acima de 70%', novoEstacionamento([
      { nome: 'Térreo', largura: 10, comprimento: 10, percentualCirculacao: 80 }
    ])],
    ['dimensão negativa', novoEstacionamento([
      { nome: 'Térreo', largura: -10, comprimento: 10 }
    ])],
    ['mais de 1.000 vagas no andar', novoEstacionamento([
      { nome: 'Térreo', largura: 200, comprimento: 200 }
    ])]
  ];
  for (const [caso, corpo] of invalidos) {
    test(`rejeita ${caso} (400)`, async () => {
      const resposta = await api().post('/estacionamentos')
        .set('Authorization', usuarios.empresario)
        .send(corpo);
      assert.equal(resposta.status, 400);
      assert.ok(resposta.body.mensagem);
    });
  }

  test('JSON malformado retorna 400', async () => {
    const resposta = await api().post('/estacionamentos')
      .set('Authorization', usuarios.empresario)
      .set('Content-Type', 'application/json')
      .send('{"nome": ');
    assert.equal(resposta.status, 400);
    assert.equal(resposta.body.mensagem, 'JSON inválido');
  });
});

describe('PUT /estacionamentos/:id', () => {
  const dados = { nome: 'Centro Novo', endereco: 'Rua Nova, 1', cidade: 'Canoas' };

  test('empresário atualiza o próprio estacionamento', async () => {
    const resposta = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.empresario)
      .send(dados);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.nome, 'Centro Novo');
    assert.equal(resposta.body.cidade, 'Canoas');
  });

  test('empresário não atualiza estacionamento de outro (403)', async () => {
    const resposta = await api().put('/estacionamentos/2')
      .set('Authorization', usuarios.empresario)
      .send(dados);
    assert.equal(resposta.status, 403);
  });

  test('cliente não atualiza (403)', async () => {
    const resposta = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.cliente)
      .send(dados);
    assert.equal(resposta.status, 403);
  });

  test('admin atualiza qualquer estacionamento', async () => {
    const resposta = await api().put('/estacionamentos/2')
      .set('Authorization', usuarios.admin)
      .send(dados);
    assert.equal(resposta.status, 200);
  });

  test('admin recebe 404 para estacionamento inexistente', async () => {
    const resposta = await api().put('/estacionamentos/999')
      .set('Authorization', usuarios.admin)
      .send(dados);
    assert.equal(resposta.status, 404);
  });

  test('dados incompletos retornam 400', async () => {
    const resposta = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.empresario)
      .send({ nome: 'Só o nome' });
    assert.equal(resposta.status, 400);
  });
});

describe('DELETE /estacionamentos/:id', () => {
  test('não remove estacionamento que ainda tem vagas (409)', async () => {
    const resposta = await api().delete('/estacionamentos/1')
      .set('Authorization', usuarios.empresario);
    assert.equal(resposta.status, 409);
  });

  test('remove estacionamento sem vagas e depois retorna 404', async () => {
    // 1 m x 1 m não comporta nenhuma vaga: estacionamento criado vazio.
    const criado = await api().post('/estacionamentos')
      .set('Authorization', usuarios.empresario)
      .send(novoEstacionamento([{ nome: 'Térreo', largura: 1, comprimento: 1 }]));
    assert.equal(criado.body.totalVagas, 0);

    const removido = await api().delete(`/estacionamentos/${criado.body.id}`)
      .set('Authorization', usuarios.empresario);
    assert.equal(removido.status, 204);

    const consulta = await api().get(`/estacionamentos/${criado.body.id}`)
      .set('Authorization', usuarios.empresario);
    assert.equal(consulta.status, 404);
  });

  test('empresário não remove estacionamento de outro (403)', async () => {
    const resposta = await api().delete('/estacionamentos/2')
      .set('Authorization', usuarios.empresario);
    assert.equal(resposta.status, 403);
  });

  test('não remove estacionamento com histórico de veículos (409)', async () => {
    await ambiente.db.query(`
      INSERT INTO reservas_veiculos
        (estacionamento_id, vaga_id, numero_vaga, setor, usuario_uid, placa, status)
      VALUES (2, 4, 'A01', 'Térreo', 'cliente-1', 'ABC1D23', 'FINALIZADA')
    `);
    const resposta = await api().delete('/estacionamentos/2')
      .set('Authorization', usuarios.admin);
    assert.equal(resposta.status, 409);
    assert.match(resposta.body.mensagem, /histórico/);
  });
});

describe('GET /estacionamentos/:id/disponibilidade (comunicação entre serviços)', () => {
  test('agrega a disponibilidade por setor vinda do serviço de vagas', async () => {
    const resposta = await api().get('/estacionamentos/1/disponibilidade')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.estacionamento.nome, 'Centro');
    const setores = Object.fromEntries(
      resposta.body.disponibilidade.setores.map(s => [s.setor, s])
    );
    assert.equal(setores['Térreo'].total, 2);
    assert.equal(setores['Térreo'].livres, 1);
    assert.equal(setores['Térreo'].ocupadas, 1);
    assert.equal(setores['Subsolo'].livres, 1);
  });

  test('estacionamento inexistente retorna 404', async () => {
    const resposta = await api().get('/estacionamentos/999/disponibilidade')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 404);
  });
});
