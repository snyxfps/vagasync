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

async function perfilNoBanco(uid) {
  const resultado = await ambiente.db.query('SELECT perfil FROM usuarios WHERE uid = $1', [uid]);
  return resultado.rows[0]?.perfil;
}

function adicionarOperador(estacionamentoId, uidNovo, usuario = usuarios.empresario, nome = 'Carla Operadora') {
  // O token da conta nova é o que o navegador obtém ao criá-la no Firebase.
  return api().post(`/estacionamentos/${estacionamentoId}/operadores`)
    .set('Authorization', usuario)
    .send({ token: `teste:${uidNovo}`, nome });
}

describe('Registro automático de contas', () => {
  test('o primeiro acesso cadastra a conta SEM_PERFIL, sem acesso a nada', async () => {
    const resposta = await api().get('/usuarios/me')
      .set('Authorization', 'Bearer teste:conta-nova');
    assert.equal(resposta.status, 200);
    assert.deepEqual(resposta.body, {
      uid: 'conta-nova',
      email: 'conta-nova@teste.com',
      perfil: 'SEM_PERFIL',
      admin: false
    });
    assert.equal(await perfilNoBanco('conta-nova'), 'SEM_PERFIL');
  });

  test('o serviço de vagas também registra a conta', async () => {
    await request(ambiente.vagasApp).get('/vagas/estacionamento/1')
      .set('Authorization', 'Bearer teste:via-vagas');
    assert.equal(await perfilNoBanco('via-vagas'), 'SEM_PERFIL');
  });

  test('/usuarios/me informa proprietário, operador e admin', async () => {
    const perfil = async usuario =>
      (await api().get('/usuarios/me').set('Authorization', usuario)).body;
    assert.equal((await perfil(usuarios.empresario)).perfil, 'EMPRESARIO');
    assert.equal((await perfil(usuarios.operador)).perfil, 'OPERADOR');
    assert.equal((await perfil(usuarios.admin)).admin, true);
  });

  test('quem tinha a claim antiga "entrepreneur" entra como EMPRESARIO', async () => {
    await api().get('/usuarios/me')
      .set('Authorization', 'Bearer teste:empresario-antigo:entrepreneur');
    assert.equal(await perfilNoBanco('empresario-antigo'), 'EMPRESARIO');
  });
});

describe('Admin: usuários e proprietários', () => {
  test('lista os usuários com perfil, estacionamentos e onde operam', async () => {
    const resposta = await api().get('/usuarios').set('Authorization', usuarios.admin);
    assert.equal(resposta.status, 200);
    const porUid = Object.fromEntries(resposta.body.map(u => [u.uid, u]));
    assert.deepEqual(porUid['empresario-1'].estacionamentos, [{ id: 1, nome: 'Centro' }]);
    assert.deepEqual(porUid['operador-1'].operaEm, [{ id: 1, nome: 'Centro' }]);
    assert.equal(porUid['operador-1'].nome, 'Ana Operadora');
    assert.equal(porUid['sem-perfil-1'].perfil, 'SEM_PERFIL');
  });

  test('proprietário e operador não listam usuários (403)', async () => {
    for (const usuario of [usuarios.empresario, usuarios.operador]) {
      assert.equal((await api().get('/usuarios').set('Authorization', usuario)).status, 403);
    }
  });

  test('admin torna uma conta proprietária e o acesso vale na hora', async () => {
    const resposta = await api().put('/usuarios/sem-perfil-1/perfil')
      .set('Authorization', usuarios.admin).send({ perfil: 'EMPRESARIO' });
    assert.equal(resposta.status, 200);
    await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin).send({ responsavelUid: 'sem-perfil-1' });
    const edicao = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.semPerfil)
      .send({ nome: 'Centro', endereco: 'Av. Borges, 1', cidade: 'Porto Alegre' });
    assert.equal(edicao.status, 200);
  });

  test('não remove o perfil de proprietário que ainda tem estacionamento (409)', async () => {
    const resposta = await api().put('/usuarios/empresario-1/perfil')
      .set('Authorization', usuarios.admin).send({ perfil: 'SEM_PERFIL' });
    assert.equal(resposta.status, 409);
    assert.match(resposta.body.mensagem, /Centro/);
  });

  test('admin não define OPERADOR (quem cria operador é o proprietário) (400)', async () => {
    const resposta = await api().put('/usuarios/sem-perfil-1/perfil')
      .set('Authorization', usuarios.admin).send({ perfil: 'OPERADOR' });
    assert.equal(resposta.status, 400);
  });

  test('usuário inexistente retorna 404', async () => {
    const resposta = await api().put('/usuarios/nao-existe/perfil')
      .set('Authorization', usuarios.admin).send({ perfil: 'EMPRESARIO' });
    assert.equal(resposta.status, 404);
  });
});

describe('Proprietário: operadores do estacionamento', () => {
  test('cria um operador e ele passa a operar o estacionamento', async () => {
    const criado = await adicionarOperador(1, 'operador-novo');
    assert.equal(criado.status, 201);
    assert.deepEqual(criado.body, {
      uid: 'operador-novo', email: 'operador-novo@teste.com', nome: 'Carla Operadora'
    });
    assert.equal(await perfilNoBanco('operador-novo'), 'OPERADOR');

    const lista = await api().get('/estacionamentos/1/operadores')
      .set('Authorization', usuarios.empresario);
    assert.deepEqual(lista.body.map(o => o.nome).sort(), ['Ana Operadora', 'Carla Operadora']);

    const visao = await api().get('/estacionamentos')
      .set('Authorization', 'Bearer teste:operador-novo');
    assert.deepEqual(visao.body.map(e => [e.id, e.papel]), [[1, 'OPERADOR']]);
  });

  test('o mesmo operador pode trabalhar em dois estacionamentos do admin', async () => {
    await adicionarOperador(1, 'operador-novo', usuarios.admin);
    await adicionarOperador(2, 'operador-novo', usuarios.admin);
    const visao = await api().get('/estacionamentos')
      .set('Authorization', 'Bearer teste:operador-novo');
    assert.equal(visao.body.length, 2);
  });

  test('exige o nome e um token válido (400)', async () => {
    assert.equal((await adicionarOperador(1, 'x', usuarios.empresario, '  ')).status, 400);
    const tokenInvalido = await api().post('/estacionamentos/1/operadores')
      .set('Authorization', usuarios.empresario)
      .send({ token: 'falso', nome: 'Fulano' });
    assert.equal(tokenInvalido.status, 400);
  });

  test('não transforma proprietário nem admin em operador (409)', async () => {
    assert.equal((await adicionarOperador(1, 'empresario-2')).status, 409);
    const admin = await api().post('/estacionamentos/1/operadores')
      .set('Authorization', usuarios.empresario)
      .send({ token: 'teste:admin-2:admin', nome: 'Admin' });
    assert.equal(admin.status, 409);
  });

  test('proprietário não gerencia operadores de outro estacionamento; operador também não (403)', async () => {
    assert.equal((await adicionarOperador(2, 'operador-novo')).status, 403);
    assert.equal((await adicionarOperador(1, 'operador-novo', usuarios.operador)).status, 403);
    assert.equal((await api().get('/estacionamentos/1/operadores')
      .set('Authorization', usuarios.operador)).status, 403);
  });

  test('remove o operador: sem outro estacionamento, a conta fica SEM_PERFIL', async () => {
    const removido = await api().delete('/estacionamentos/1/operadores/operador-1')
      .set('Authorization', usuarios.empresario);
    assert.equal(removido.status, 204);
    assert.equal(await perfilNoBanco('operador-1'), 'SEM_PERFIL');
    const denovo = await api().delete('/estacionamentos/1/operadores/operador-1')
      .set('Authorization', usuarios.empresario);
    assert.equal(denovo.status, 404);
  });
});

describe('Indicadores do estacionamento', () => {
  test('proprietário vê ocupação, movimento do dia e permanência média', async () => {
    const vagas = request(ambiente.vagasApp);
    const registro = await vagas.post('/vagas/1/entrada')
      .set('Authorization', usuarios.operador).send({ placa: 'ABC1D23' });
    await vagas.post(`/reservas/${registro.body.id}/saida`).set('Authorization', usuarios.operador);
    await vagas.post('/vagas/3/entrada')
      .set('Authorization', usuarios.operador).send({ placa: 'XYZ9K88' });

    const resposta = await api().get('/estacionamentos/1/indicadores')
      .set('Authorization', usuarios.empresario);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.totalVagas, 3);
    assert.equal(resposta.body.ocupadas, 2); // A02 (marcada) + B01 (carro)
    assert.equal(resposta.body.ocupacaoPercentual, 67);
    assert.equal(resposta.body.entradasHoje, 2);
    assert.equal(resposta.body.saidasHoje, 1);
    assert.equal(resposta.body.operadores, 1);
    assert.ok(Number.isInteger(resposta.body.permanenciaMediaSegundos));
  });

  test('operador não vê os indicadores (403)', async () => {
    const resposta = await api().get('/estacionamentos/1/indicadores')
      .set('Authorization', usuarios.operador);
    assert.equal(resposta.status, 403);
  });
});
