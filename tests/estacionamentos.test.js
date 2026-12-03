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

// Grade cheia (todas as posições são vagas).
const gradeCheia = (linhas, colunas) =>
  Array.from({ length: linhas }, () => Array(colunas).fill(true));

const andar = (nome, linhas, colunas, mapa = gradeCheia(linhas, colunas)) =>
  ({ nome, linhas, colunas, mapa });

const novoEstacionamento = (extra = {}) => ({
  nome: 'Zona Sul',
  endereco: 'Av. Wenceslau Escobar, 1000',
  cidade: 'Porto Alegre',
  andares: [andar('Térreo', 2, 3)],
  ...extra
});

describe('GET /estacionamentos', () => {
  test('cliente vê todos, sem permissão de administrar nem dados do responsável', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.length, 2);
    assert.ok(resposta.body.every(e => e.administravel === false));
    assert.ok(resposta.body.every(e => e.responsavelEmail === null));
  });

  test('empresário só administra o próprio estacionamento', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.empresario);
    assert.deepEqual(
      resposta.body.map(e => [e.id, e.administravel]),
      [[1, true], [2, false]]
    );
  });

  test('admin administra todos e vê o empresário responsável', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.admin);
    assert.ok(resposta.body.every(e => e.administravel === true));
    assert.equal(resposta.body[0].responsavelEmail, 'empresario-1@teste.com');
    assert.equal(resposta.body[1].responsavelUid, 'empresario-2');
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

describe('POST /estacionamentos (mapa de vagas por andar)', () => {
  test('cliente não pode cadastrar (403)', async () => {
    const resposta = await api().post('/estacionamentos')
      .set('Authorization', usuarios.cliente)
      .send(novoEstacionamento());
    assert.equal(resposta.status, 403);
  });

  test('empresário não pode cadastrar: só o admin cria (403)', async () => {
    const resposta = await api().post('/estacionamentos')
      .set('Authorization', usuarios.empresario)
      .send(novoEstacionamento());
    assert.equal(resposta.status, 403);
  });

  test('admin cadastra e só as posições marcadas viram vagas', async () => {
    // Grade 3 x 4 com duas posições apagadas (A4 e C1): 10 vagas.
    const mapa = [
      [true, true, true, false],
      [true, true, true, true],
      [false, true, true, true]
    ];
    const resposta = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
      .send(novoEstacionamento({ andares: [andar('Térreo', 3, 4, mapa)] }));
    assert.equal(resposta.status, 201);
    assert.equal(resposta.body.totalVagas, 10);
    assert.deepEqual(
      resposta.body.andares[0],
      { nome: 'Térreo', linhas: 3, colunas: 4, capacidade: 10 }
    );

    const vagas = await request(ambiente.vagasApp)
      .get(`/vagas/estacionamento/${resposta.body.id}`)
      .set('Authorization', usuarios.cliente);
    const numeros = vagas.body.map(v => v.numero);
    assert.deepEqual(numeros, [
      'A1', 'A2', 'A3',
      'B1', 'B2', 'B3', 'B4',
      'C2', 'C3', 'C4'
    ]);
    const c2 = vagas.body.find(v => v.numero === 'C2');
    assert.deepEqual([c2.linha, c2.coluna, c2.status], [3, 2, 'LIVRE']);
  });

  test('cada andar tem a sua grade e as vagas ficam no setor do andar', async () => {
    const resposta = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
      .send(novoEstacionamento({
        andares: [andar('Térreo', 10, 20), andar('1º Andar', 2, 5)]
      }));
    assert.equal(resposta.status, 201);
    assert.equal(resposta.body.totalVagas, 210);

    const andares = await api().get(`/estacionamentos/${resposta.body.id}/andares`)
      .set('Authorization', usuarios.cliente);
    assert.deepEqual(
      andares.body.map(a => [a.nome, a.linhas, a.colunas, a.capacidade]),
      [['Térreo', 10, 20, 200], ['1º Andar', 2, 5, 10]]
    );

    const resumo = await api().get(`/estacionamentos/${resposta.body.id}/disponibilidade`)
      .set('Authorization', usuarios.cliente);
    const setores = Object.fromEntries(
      resumo.body.disponibilidade.setores.map(s => [s.setor, s.livres])
    );
    assert.deepEqual(setores, { 'Térreo': 200, '1º Andar': 10 });
  });

  test('admin cadastra já definindo o empresário responsável', async () => {
    const criado = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
      .send(novoEstacionamento({ responsavelUid: 'empresario-2' }));
    assert.equal(criado.status, 201);

    const doResponsavel = await api().get(`/estacionamentos/${criado.body.id}`)
      .set('Authorization', usuarios.outroEmpresario);
    assert.equal(doResponsavel.body.administravel, true);
    const deOutro = await api().get(`/estacionamentos/${criado.body.id}`)
      .set('Authorization', usuarios.empresario);
    assert.equal(deOutro.body.administravel, false);
  });

  test('responsável precisa ser empresário (400) e existir (404)', async () => {
    const cliente = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
      .send(novoEstacionamento({ responsavelUid: 'cliente-1' }));
    assert.equal(cliente.status, 400);

    const inexistente = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
      .send(novoEstacionamento({ responsavelUid: 'nao-existe' }));
    assert.equal(inexistente.status, 404);
  });

  const invalidos = [
    ['sem andares', novoEstacionamento({ andares: [] })],
    ['sem nome', novoEstacionamento({ nome: '  ' })],
    ['andares com nomes repetidos', novoEstacionamento({
      andares: [andar('Térreo', 1, 1), andar('térreo', 1, 1)]
    })],
    ['andar sem nenhuma vaga marcada', novoEstacionamento({
      andares: [andar('Térreo', 2, 2, [[false, false], [false, false]])]
    })],
    ['mapa com tamanho diferente da grade', novoEstacionamento({
      andares: [andar('Térreo', 2, 3, [[true, true, true]])]
    })],
    ['mapa com valor que não é verdadeiro/falso', novoEstacionamento({
      andares: [andar('Térreo', 1, 2, [[true, 'sim']])]
    })],
    ['mais de 26 vagas na vertical', novoEstacionamento({
      andares: [andar('Térreo', 27, 1)]
    })],
    ['mais de 40 vagas na horizontal', novoEstacionamento({
      andares: [andar('Térreo', 1, 41)]
    })],
    ['grade com números quebrados', novoEstacionamento({
      andares: [{ nome: 'Térreo', linhas: 1.5, colunas: 2, mapa: [[true, true]] }]
    })]
  ];
  for (const [caso, corpo] of invalidos) {
    test(`rejeita ${caso} (400)`, async () => {
      const resposta = await api().post('/estacionamentos')
        .set('Authorization', usuarios.admin)
        .send(corpo);
      assert.equal(resposta.status, 400);
      assert.ok(resposta.body.mensagem);
    });
  }

  test('JSON malformado retorna 400', async () => {
    const resposta = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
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

describe('PUT /estacionamentos/:id/responsavel', () => {
  test('admin troca o responsável e o acesso muda na hora', async () => {
    const resposta = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: 'empresario-2' });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.responsavelUid, 'empresario-2');

    const novo = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.outroEmpresario)
      .send({ nome: 'Centro', endereco: 'Av. Borges, 1', cidade: 'Porto Alegre' });
    assert.equal(novo.status, 200);
    const antigo = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.empresario)
      .send({ nome: 'Centro', endereco: 'Av. Borges, 1', cidade: 'Porto Alegre' });
    assert.equal(antigo.status, 403);
  });

  test('admin pode deixar o estacionamento sem responsável', async () => {
    const resposta = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: null });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.responsavelUid, null);
  });

  test('não aceita cliente como responsável (400)', async () => {
    const resposta = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: 'cliente-1' });
    assert.equal(resposta.status, 400);
  });

  test('corpo sem responsavelUid retorna 400', async () => {
    const resposta = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin)
      .send({});
    assert.equal(resposta.status, 400);
  });

  test('estacionamento inexistente retorna 404', async () => {
    const resposta = await api().put('/estacionamentos/999/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: 'empresario-1' });
    assert.equal(resposta.status, 404);
  });

  test('empresário não define responsável, nem do próprio (403)', async () => {
    const resposta = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.empresario)
      .send({ responsavelUid: 'empresario-1' });
    assert.equal(resposta.status, 403);
  });
});

describe('DELETE /estacionamentos/:id', () => {
  test('admin remove estacionamento junto com as vagas e os andares', async () => {
    const criado = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
      .send(novoEstacionamento({ andares: [andar('Térreo', 5, 10)] }));
    const id = criado.body.id;

    const removido = await api().delete(`/estacionamentos/${id}`)
      .set('Authorization', usuarios.admin);
    assert.equal(removido.status, 204);

    const restantes = await ambiente.db.query(
      `SELECT
         (SELECT COUNT(*)::int FROM vagas WHERE "estacionamentoId" = $1) AS vagas,
         (SELECT COUNT(*)::int FROM andares_estacionamento WHERE "estacionamentoId" = $1) AS andares`,
      [id]
    );
    assert.deepEqual(restantes.rows[0], { vagas: 0, andares: 0 });
    // As vagas dos outros estacionamentos continuam lá.
    const outras = await ambiente.db.query('SELECT COUNT(*)::int AS n FROM vagas');
    assert.equal(outras.rows[0].n, 4);
  });

  test('estacionamento inexistente retorna 404', async () => {
    const resposta = await api().delete('/estacionamentos/999')
      .set('Authorization', usuarios.admin);
    assert.equal(resposta.status, 404);
  });

  test('admin remove estacionamento sem vagas e depois retorna 404', async () => {
    const vazio = await ambiente.db.query(`
      INSERT INTO estacionamentos (nome, endereco, cidade)
      VALUES ('Vazio', 'Rua A, 1', 'Porto Alegre') RETURNING id
    `);
    const id = vazio.rows[0].id;

    const removido = await api().delete(`/estacionamentos/${id}`)
      .set('Authorization', usuarios.admin);
    assert.equal(removido.status, 204);

    const consulta = await api().get(`/estacionamentos/${id}`)
      .set('Authorization', usuarios.admin);
    assert.equal(consulta.status, 404);
  });

  test('empresário não remove, nem o próprio estacionamento (403)', async () => {
    const resposta = await api().delete('/estacionamentos/1')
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
