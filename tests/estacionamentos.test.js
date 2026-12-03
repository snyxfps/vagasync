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

describe('GET /estacionamentos (cada perfil vê só os seus)', () => {
  test('conta sem perfil não vê nenhum estacionamento', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.semPerfil);
    assert.equal(resposta.status, 200);
    assert.deepEqual(resposta.body, []);
  });

  test('proprietário vê só os próprios, como administráveis', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.empresario);
    assert.deepEqual(
      resposta.body.map(e => [e.id, e.papel, e.administravel]),
      [[1, 'PROPRIETARIO', true]]
    );
  });

  test('operador vê só onde trabalha, sem administrar', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.operador);
    assert.deepEqual(
      resposta.body.map(e => [e.id, e.papel, e.administravel]),
      [[1, 'OPERADOR', false]]
    );
    assert.equal(resposta.body[0].responsavelEmail, null);
  });

  test('admin vê todos e o proprietário de cada um', async () => {
    const resposta = await api().get('/estacionamentos')
      .set('Authorization', usuarios.admin);
    assert.equal(resposta.body.length, 2);
    assert.ok(resposta.body.every(e => e.administravel === true));
    assert.equal(resposta.body[0].responsavelEmail, 'empresario-1@teste.com');
    assert.equal(resposta.body[1].responsavelUid, 'empresario-2');
  });
});

describe('GET /estacionamentos/:id', () => {
  test('operador consulta o estacionamento em que trabalha', async () => {
    const resposta = await api().get('/estacionamentos/1')
      .set('Authorization', usuarios.operador);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.nome, 'Centro');
    assert.equal(resposta.body.papel, 'OPERADOR');
  });

  test('sem vínculo com o estacionamento retorna 403', async () => {
    for (const usuario of [usuarios.operador, usuarios.empresario, usuarios.semPerfil]) {
      const resposta = await api().get('/estacionamentos/2').set('Authorization', usuario);
      assert.equal(resposta.status, 403);
    }
  });

  test('admin recebe 404 para inexistente e 400 para ID inválido', async () => {
    const inexistente = await api().get('/estacionamentos/999')
      .set('Authorization', usuarios.admin);
    assert.equal(inexistente.status, 404);
    const invalido = await api().get('/estacionamentos/abc')
      .set('Authorization', usuarios.admin);
    assert.equal(invalido.status, 400);
  });
});

describe('POST /estacionamentos (mapa de vagas por andar)', () => {
  test('só o admin cadastra: proprietário, operador e sem perfil recebem 403', async () => {
    for (const usuario of [usuarios.empresario, usuarios.operador, usuarios.semPerfil]) {
      const resposta = await api().post('/estacionamentos')
        .set('Authorization', usuario)
        .send(novoEstacionamento());
      assert.equal(resposta.status, 403);
    }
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
      .set('Authorization', usuarios.admin);
    assert.deepEqual(vagas.body.map(v => v.numero), [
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
      .set('Authorization', usuarios.admin);
    assert.deepEqual(
      andares.body.map(a => [a.nome, a.linhas, a.colunas, a.capacidade]),
      [['Térreo', 10, 20, 200], ['1º Andar', 2, 5, 10]]
    );

    const resumo = await api().get(`/estacionamentos/${resposta.body.id}/disponibilidade`)
      .set('Authorization', usuarios.admin);
    const setores = Object.fromEntries(
      resumo.body.disponibilidade.setores.map(s => [s.setor, s.livres])
    );
    assert.deepEqual(setores, { 'Térreo': 200, '1º Andar': 10 });
  });

  test('admin cadastra já definindo o proprietário', async () => {
    const criado = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
      .send(novoEstacionamento({ responsavelUid: 'empresario-2' }));
    assert.equal(criado.status, 201);

    const doResponsavel = await api().get(`/estacionamentos/${criado.body.id}`)
      .set('Authorization', usuarios.outroEmpresario);
    assert.equal(doResponsavel.body.administravel, true);
    const deOutro = await api().get(`/estacionamentos/${criado.body.id}`)
      .set('Authorization', usuarios.empresario);
    assert.equal(deOutro.status, 403);
  });

  test('proprietário precisa ser empresário (400) e existir (404)', async () => {
    for (const uid of ['sem-perfil-1', 'operador-1']) {
      const resposta = await api().post('/estacionamentos')
        .set('Authorization', usuarios.admin)
        .send(novoEstacionamento({ responsavelUid: uid }));
      assert.equal(resposta.status, 400, uid);
    }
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

describe('PUT /estacionamentos/:id (configurar o estabelecimento)', () => {
  const dados = { nome: 'Centro Novo', endereco: 'Rua Nova, 1', cidade: 'Canoas' };

  test('proprietário atualiza o próprio estacionamento', async () => {
    const resposta = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.empresario)
      .send(dados);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.nome, 'Centro Novo');
    assert.equal(resposta.body.cidade, 'Canoas');
  });

  test('proprietário não atualiza estacionamento de outro (403)', async () => {
    const resposta = await api().put('/estacionamentos/2')
      .set('Authorization', usuarios.empresario)
      .send(dados);
    assert.equal(resposta.status, 403);
  });

  test('operador não altera o estabelecimento (403)', async () => {
    const resposta = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.operador)
      .send(dados);
    assert.equal(resposta.status, 403);
  });

  test('admin atualiza qualquer estacionamento e recebe 404 se não existe', async () => {
    const resposta = await api().put('/estacionamentos/2')
      .set('Authorization', usuarios.admin)
      .send(dados);
    assert.equal(resposta.status, 200);
    const inexistente = await api().put('/estacionamentos/999')
      .set('Authorization', usuarios.admin)
      .send(dados);
    assert.equal(inexistente.status, 404);
  });

  test('dados incompletos retornam 400', async () => {
    const resposta = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.empresario)
      .send({ nome: 'Só o nome' });
    assert.equal(resposta.status, 400);
  });
});

describe('PUT /estacionamentos/:id/andares (proprietário redesenha o mapa)', () => {
  // Cria, pelo admin, um estacionamento do empresario-1 com um andar 2 x 3 cheio.
  async function criarComMapa() {
    const criado = await api().post('/estacionamentos')
      .set('Authorization', usuarios.admin)
      .send(novoEstacionamento({ responsavelUid: 'empresario-1', andares: [andar('Térreo', 2, 3)] }));
    const andares = await api().get(`/estacionamentos/${criado.body.id}/andares`)
      .set('Authorization', usuarios.empresario);
    return { id: criado.body.id, andarId: andares.body[0].id, mapa: andares.body[0].mapa };
  }

  async function numerosDasVagas(id) {
    const vagas = await request(ambiente.vagasApp).get(`/vagas/estacionamento/${id}`)
      .set('Authorization', usuarios.admin);
    return vagas.body.map(v => `${v.setor}:${v.numero}`).sort();
  }

  test('GET /andares devolve o mapa atual de cada andar', async () => {
    const { mapa } = await criarComMapa();
    assert.deepEqual(mapa, [[true, true, true], [true, true, true]]);
  });

  test('proprietário aumenta a grade, apaga e acrescenta vagas', async () => {
    const { id, andarId } = await criarComMapa();
    const resposta = await api().put(`/estacionamentos/${id}/andares`)
      .set('Authorization', usuarios.empresario)
      .send({ andares: [{ id: andarId, nome: 'Térreo', linhas: 2, colunas: 4, mapa: [
        [true, false, true, true],
        [true, true, true, true]
      ] }] });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.totalVagas, 7);
    assert.equal(resposta.body.vagasRemovidas, 1);
    assert.equal(resposta.body.vagasCriadas, 2);
    assert.deepEqual(await numerosDasVagas(id), [
      'Térreo:A1', 'Térreo:A3', 'Térreo:A4', 'Térreo:B1', 'Térreo:B2', 'Térreo:B3', 'Térreo:B4'
    ]);
  });

  test('renomeia andar, acrescenta outro e as vagas acompanham', async () => {
    const { id, andarId } = await criarComMapa();
    const resposta = await api().put(`/estacionamentos/${id}/andares`)
      .set('Authorization', usuarios.empresario)
      .send({ andares: [
        { id: andarId, nome: 'Piso 1', linhas: 2, colunas: 3, mapa: gradeCheia(2, 3) },
        andar('Piso 2', 1, 2)
      ] });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.totalVagas, 8);
    const vagas = await numerosDasVagas(id);
    assert.equal(vagas.filter(v => v.startsWith('Piso 1:')).length, 6);
    assert.deepEqual(vagas.filter(v => v.startsWith('Piso 2:')), ['Piso 2:A1', 'Piso 2:A2']);
  });

  test('não apaga vaga ocupada (409) e nada muda', async () => {
    const { id, andarId } = await criarComMapa();
    const vagas = await request(ambiente.vagasApp).get(`/vagas/estacionamento/${id}`)
      .set('Authorization', usuarios.admin);
    const a1 = vagas.body.find(v => v.numero === 'A1');
    await request(ambiente.vagasApp).post(`/vagas/${a1.id}/entrada`)
      .set('Authorization', usuarios.empresario);

    const resposta = await api().put(`/estacionamentos/${id}/andares`)
      .set('Authorization', usuarios.empresario)
      .send({ andares: [{ id: andarId, nome: 'Térreo', linhas: 2, colunas: 3, mapa: [
        [false, true, true], [true, true, true]
      ] }] });
    assert.equal(resposta.status, 409);
    assert.match(resposta.body.mensagem, /A1/);
    assert.equal((await numerosDasVagas(id)).length, 6);
  });

  test('vaga apagada some do mapa, mas o histórico dela continua', async () => {
    const { id, andarId } = await criarComMapa();
    const vagas = await request(ambiente.vagasApp).get(`/vagas/estacionamento/${id}`)
      .set('Authorization', usuarios.admin);
    const a1 = vagas.body.find(v => v.numero === 'A1');
    const registro = await request(ambiente.vagasApp).post(`/vagas/${a1.id}/entrada`)
      .set('Authorization', usuarios.empresario);
    await request(ambiente.vagasApp).post(`/reservas/${registro.body.id}/saida`)
      .set('Authorization', usuarios.empresario);

    const resposta = await api().put(`/estacionamentos/${id}/andares`)
      .set('Authorization', usuarios.empresario)
      .send({ andares: [{ id: andarId, nome: 'Térreo', linhas: 2, colunas: 3, mapa: [
        [false, true, true], [true, true, true]
      ] }] });
    assert.equal(resposta.status, 200);
    const historico = await request(ambiente.vagasApp)
      .get(`/vagas/estacionamento/${id}/reservas`)
      .set('Authorization', usuarios.empresario);
    assert.equal(historico.body.length, 1);
    assert.equal(historico.body[0].numero, 'A1');
  });

  test('operador e proprietário de outro estacionamento não redesenham (403)', async () => {
    const { id, andarId } = await criarComMapa();
    const corpo = { andares: [{ id: andarId, nome: 'Térreo', linhas: 1, colunas: 1, mapa: [[true]] }] };
    for (const usuario of [usuarios.operador, usuarios.outroEmpresario]) {
      const resposta = await api().put(`/estacionamentos/${id}/andares`)
        .set('Authorization', usuario).send(corpo);
      assert.equal(resposta.status, 403);
    }
  });

  test('rejeita mapa inválido e andar de outro estacionamento (400)', async () => {
    const { id, andarId } = await criarComMapa();
    const semVaga = await api().put(`/estacionamentos/${id}/andares`)
      .set('Authorization', usuarios.empresario)
      .send({ andares: [{ id: andarId, nome: 'Térreo', linhas: 1, colunas: 1, mapa: [[false]] }] });
    assert.equal(semVaga.status, 400);
    const outro = await api().put(`/estacionamentos/${id}/andares`)
      .set('Authorization', usuarios.empresario)
      .send({ andares: [{ id: 99999, nome: 'Térreo', linhas: 1, colunas: 1, mapa: [[true]] }] });
    assert.equal(outro.status, 400);
  });
});

describe('PUT /estacionamentos/:id/responsavel', () => {
  test('admin troca o proprietário e o acesso muda na hora', async () => {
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

  test('admin pode deixar o estacionamento sem proprietário', async () => {
    const resposta = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: null });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.responsavelUid, null);
  });

  test('não aceita conta que não é empresário (400) e exige o campo (400)', async () => {
    const semPerfil = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: 'sem-perfil-1' });
    assert.equal(semPerfil.status, 400);
    const vazio = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin)
      .send({});
    assert.equal(vazio.status, 400);
  });

  test('estacionamento inexistente retorna 404', async () => {
    const resposta = await api().put('/estacionamentos/999/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: 'empresario-1' });
    assert.equal(resposta.status, 404);
  });

  test('proprietário não define o proprietário, nem do próprio (403)', async () => {
    const resposta = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.empresario)
      .send({ responsavelUid: 'empresario-1' });
    assert.equal(resposta.status, 403);
  });
});

describe('DELETE /estacionamentos/:id', () => {
  test('admin remove estacionamento junto com vagas, andares e operadores', async () => {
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
    const outras = await ambiente.db.query('SELECT COUNT(*)::int AS n FROM vagas');
    assert.equal(outras.rows[0].n, 4);
  });

  test('estacionamento inexistente retorna 404', async () => {
    const resposta = await api().delete('/estacionamentos/999')
      .set('Authorization', usuarios.admin);
    assert.equal(resposta.status, 404);
  });

  test('proprietário e operador não excluem, nem o próprio (403)', async () => {
    for (const usuario of [usuarios.empresario, usuarios.operador]) {
      const resposta = await api().delete('/estacionamentos/1').set('Authorization', usuario);
      assert.equal(resposta.status, 403);
    }
  });

  test('não remove estacionamento com histórico de veículos (409)', async () => {
    await ambiente.db.query(`
      INSERT INTO reservas_veiculos
        (estacionamento_id, vaga_id, numero_vaga, setor, usuario_uid, placa, status, origem)
      VALUES (2, 4, 'A01', 'Térreo', 'operador-2', 'ABC1D23', 'FINALIZADA', 'BALCAO')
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
      .set('Authorization', usuarios.operador);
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

  test('sem acesso ao estacionamento retorna 403', async () => {
    const resposta = await api().get('/estacionamentos/1/disponibilidade')
      .set('Authorization', usuarios.outroOperador);
    assert.equal(resposta.status, 403);
  });

  test('admin recebe 404 para estacionamento inexistente', async () => {
    const resposta = await api().get('/estacionamentos/999/disponibilidade')
      .set('Authorization', usuarios.admin);
    assert.equal(resposta.status, 404);
  });
});
