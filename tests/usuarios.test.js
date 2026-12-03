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
  const resultado = await ambiente.db.query(
    'SELECT perfil FROM usuarios WHERE uid = $1',
    [uid]
  );
  return resultado.rows[0]?.perfil;
}

describe('Registro automático de usuários', () => {
  test('o primeiro acesso cadastra o usuário como CLIENTE', async () => {
    assert.equal(await perfilNoBanco('novo-usuario'), undefined);
    const resposta = await api().get('/usuarios/me')
      .set('Authorization', 'Bearer teste:novo-usuario');
    assert.equal(resposta.status, 200);
    assert.deepEqual(resposta.body, {
      uid: 'novo-usuario',
      email: 'novo-usuario@teste.com',
      perfil: 'CLIENTE',
      admin: false
    });
    assert.equal(await perfilNoBanco('novo-usuario'), 'CLIENTE');
  });

  test('o serviço de vagas também registra o usuário', async () => {
    await request(ambiente.vagasApp).get('/vagas')
      .set('Authorization', 'Bearer teste:via-vagas');
    assert.equal(await perfilNoBanco('via-vagas'), 'CLIENTE');
  });

  test('/usuarios/me informa o perfil de empresário e de admin', async () => {
    const empresario = await api().get('/usuarios/me')
      .set('Authorization', usuarios.empresario);
    assert.equal(empresario.body.perfil, 'EMPRESARIO');
    assert.equal(empresario.body.admin, false);

    const admin = await api().get('/usuarios/me')
      .set('Authorization', usuarios.admin);
    assert.equal(admin.body.admin, true);
  });

  test('quem tinha a claim antiga "entrepreneur" entra como EMPRESARIO', async () => {
    await api().get('/usuarios/me')
      .set('Authorization', 'Bearer teste:empresario-antigo:entrepreneur');
    assert.equal(await perfilNoBanco('empresario-antigo'), 'EMPRESARIO');
  });

  test('a claim "entrepreneur" não dá acesso a quem é CLIENTE no banco', async () => {
    const resposta = await api().put('/estacionamentos/1')
      .set('Authorization', 'Bearer teste:cliente-1:entrepreneur')
      .send({ nome: 'X', endereco: 'Y', cidade: 'Z' });
    assert.equal(resposta.status, 403);
  });
});

describe('GET /usuarios', () => {
  test('admin lista os usuários com perfil e estacionamentos', async () => {
    const resposta = await api().get('/usuarios')
      .set('Authorization', usuarios.admin);
    assert.equal(resposta.status, 200);
    const porUid = Object.fromEntries(resposta.body.map(u => [u.uid, u]));
    assert.equal(porUid['empresario-1'].perfil, 'EMPRESARIO');
    assert.deepEqual(porUid['empresario-1'].estacionamentos, [{ id: 1, nome: 'Centro' }]);
    assert.equal(porUid['cliente-1'].perfil, 'CLIENTE');
    assert.deepEqual(porUid['cliente-1'].estacionamentos, []);
    assert.equal(porUid['admin-1'].admin, true);
  });

  test('cliente e empresário não listam usuários (403)', async () => {
    for (const usuario of [usuarios.cliente, usuarios.empresario]) {
      const resposta = await api().get('/usuarios').set('Authorization', usuario);
      assert.equal(resposta.status, 403);
    }
  });
});

describe('PUT /usuarios/:uid/perfil', () => {
  test('admin transforma cliente em empresário e o acesso vale na hora', async () => {
    const antes = await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: 'cliente-1' });
    assert.equal(antes.status, 400);

    const resposta = await api().put('/usuarios/cliente-1/perfil')
      .set('Authorization', usuarios.admin)
      .send({ perfil: 'EMPRESARIO' });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.body.perfil, 'EMPRESARIO');

    await api().put('/estacionamentos/1/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: 'cliente-1' });
    // O mesmo token de antes agora consegue administrar o estacionamento.
    const edicao = await api().put('/estacionamentos/1')
      .set('Authorization', usuarios.cliente)
      .send({ nome: 'Centro', endereco: 'Av. Borges, 1', cidade: 'Porto Alegre' });
    assert.equal(edicao.status, 200);
  });

  test('admin volta um empresário sem estacionamentos para cliente', async () => {
    await api().put('/estacionamentos/2/responsavel')
      .set('Authorization', usuarios.admin)
      .send({ responsavelUid: null });
    const resposta = await api().put('/usuarios/empresario-2/perfil')
      .set('Authorization', usuarios.admin)
      .send({ perfil: 'CLIENTE' });
    assert.equal(resposta.status, 200);
    assert.equal(await perfilNoBanco('empresario-2'), 'CLIENTE');
  });

  test('não rebaixa empresário que ainda é responsável por estacionamento (409)', async () => {
    const resposta = await api().put('/usuarios/empresario-1/perfil')
      .set('Authorization', usuarios.admin)
      .send({ perfil: 'CLIENTE' });
    assert.equal(resposta.status, 409);
    assert.match(resposta.body.mensagem, /Centro/);
    assert.equal(await perfilNoBanco('empresario-1'), 'EMPRESARIO');
  });

  test('perfil inválido retorna 400', async () => {
    const resposta = await api().put('/usuarios/cliente-1/perfil')
      .set('Authorization', usuarios.admin)
      .send({ perfil: 'ADMIN' });
    assert.equal(resposta.status, 400);
  });

  test('usuário inexistente retorna 404', async () => {
    const resposta = await api().put('/usuarios/nao-existe/perfil')
      .set('Authorization', usuarios.admin)
      .send({ perfil: 'EMPRESARIO' });
    assert.equal(resposta.status, 404);
  });

  test('empresário não muda perfis, nem o próprio (403)', async () => {
    const resposta = await api().put('/usuarios/cliente-1/perfil')
      .set('Authorization', usuarios.empresario)
      .send({ perfil: 'EMPRESARIO' });
    assert.equal(resposta.status, 403);
  });
});
