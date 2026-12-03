const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const {
  iniciarServicos,
  resetarBanco,
  usuarios,
  createRateLimiter
} = require('./helpers');

let ambiente;

before(async () => {
  ambiente = await iniciarServicos();
  await resetarBanco(ambiente.db);
});
after(() => ambiente.encerrar());

describe('Rotas públicas', () => {
  for (const [nome, appKey] of [
    ['estacionamentos', 'estacionamentosApp'],
    ['vagas', 'vagasApp']
  ]) {
    test(`/health do serviço de ${nome} responde sem token`, async () => {
      const resposta = await request(ambiente[appKey]).get('/health');
      assert.equal(resposta.status, 200);
      assert.deepEqual(resposta.body, { status: 'ok' });
    });

    test(`/api-docs do serviço de ${nome} responde sem token`, async () => {
      const resposta = await request(ambiente[appKey]).get('/api-docs/');
      assert.equal(resposta.status, 200);
      assert.match(resposta.text, /swagger/i);
    });
  }
});

describe('Autenticação JWT', () => {
  const rotasProtegidas = [
    ['estacionamentosApp', 'get', '/estacionamentos'],
    ['estacionamentosApp', 'get', '/estacionamentos/1'],
    ['estacionamentosApp', 'post', '/estacionamentos'],
    ['estacionamentosApp', 'delete', '/estacionamentos/1'],
    ['vagasApp', 'get', '/vagas'],
    ['vagasApp', 'post', '/vagas/1/reservas'],
    ['vagasApp', 'post', '/reservas/1/aprovar']
  ];

  for (const [appKey, metodo, rota] of rotasProtegidas) {
    test(`${metodo.toUpperCase()} ${rota} sem token retorna 401`, async () => {
      const resposta = await request(ambiente[appKey])[metodo](rota);
      assert.equal(resposta.status, 401);
      assert.equal(resposta.body.mensagem, 'Token JWT Bearer obrigatório');
    });
  }

  test('cabeçalho que não é Bearer retorna 401', async () => {
    const resposta = await request(ambiente.vagasApp)
      .get('/vagas')
      .set('Authorization', 'Basic dXN1YXJpbzpzZW5oYQ==');
    assert.equal(resposta.status, 401);
  });

  test('token inválido retorna 401', async () => {
    const resposta = await request(ambiente.estacionamentosApp)
      .get('/estacionamentos')
      .set('Authorization', 'Bearer token-falso');
    assert.equal(resposta.status, 401);
    assert.equal(resposta.body.mensagem, 'Token JWT inválido ou expirado');
  });

  test('token expirado retorna 401', async () => {
    const resposta = await request(ambiente.vagasApp)
      .get('/vagas')
      .set('Authorization', 'Bearer expirado');
    assert.equal(resposta.status, 401);
    assert.equal(resposta.body.mensagem, 'Token JWT inválido ou expirado');
  });

  test('token válido libera o acesso', async () => {
    const resposta = await request(ambiente.estacionamentosApp)
      .get('/estacionamentos')
      .set('Authorization', usuarios.cliente);
    assert.equal(resposta.status, 200);
  });
});

describe('Limite de requisições', () => {
  function appComLimite(limite) {
    const app = express();
    app.use(createRateLimiter({
      limit: limite,
      windowMs: 60_000,
      keyGenerator: req => req.ip,
      mensagem: 'Limite excedido'
    }));
    app.get('/', (req, res) => res.json({ ok: true }));
    return app;
  }

  test('bloqueia com 429 ao passar do limite e informa Retry-After', async () => {
    const app = appComLimite(3);
    for (let i = 0; i < 3; i++) {
      const resposta = await request(app).get('/');
      assert.equal(resposta.status, 200);
      assert.equal(resposta.headers['ratelimit-remaining'], String(2 - i));
    }
    const bloqueada = await request(app).get('/');
    assert.equal(bloqueada.status, 429);
    assert.equal(bloqueada.body.mensagem, 'Limite excedido');
    assert.ok(Number(bloqueada.headers['retry-after']) > 0);
  });
});
