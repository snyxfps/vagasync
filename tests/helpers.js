// Infraestrutura compartilhada pelos testes de integração.
//
// - Usa um banco separado (vagasync_test) no mesmo PostgreSQL do Docker,
//   então os dados de demonstração do app nunca são apagados.
// - Simula o Firebase: o token "teste:<uid>:<perfis>" vira um usuário
//   autenticado. O middleware requireAuth real continua sendo exercitado.
// - Desliga o limite de requisições nas rotas (é testado à parte).
// - Sobe os dois serviços de verdade (Express + PostgreSQL); o serviço de estacionamentos conversa com o de vagas por HTTP, como no Docker.

const Module = require('node:module');
const path = require('node:path');
const { Client } = require('pg');

const DB_USER = 'vagasync';
const DB_PASSWORD = process.env.POSTGRES_PASSWORD || 'vagasync_dev';
const DB_HOST = process.env.TEST_DB_HOST || 'localhost:5432';
const ADMIN_URL = `postgres://${DB_USER}:${DB_PASSWORD}@${DB_HOST}/vagasync`;
const TEST_DB = 'vagasync_test';
const TEST_URL = `postgres://${DB_USER}:${DB_PASSWORD}@${DB_HOST}/${TEST_DB}`;

const SHARED = path.join(__dirname, '..', 'services', 'shared');

function stubModule(id, exports) {
  const file = require.resolve(id);
  const stub = new Module(file);
  stub.filename = file;
  stub.loaded = true;
  stub.exports = exports;
  require.cache[file] = stub;
}

function firebaseError(code) {
  return Object.assign(new Error(code), { code });
}

// Firebase falso: aceita apenas tokens no formato "teste:<uid>:<perfis>".
stubModule('firebase-admin/app', {
  applicationDefault: () => ({}),
  cert: () => ({}),
  getApps: () => [],
  initializeApp: () => ({})
});
stubModule('firebase-admin/auth', {
  getAuth: () => ({
    async verifyIdToken(token) {
      if (token === 'expirado') throw firebaseError('auth/id-token-expired');
      const [prefixo, uid, perfis = ''] = token.split(':');
      if (prefixo !== 'teste' || !uid) {
        throw firebaseError('auth/argument-error');
      }
      const claims = { uid, email: `${uid}@teste.com` };
      for (const perfil of perfis.split(',').filter(Boolean)) {
        claims[perfil] = true;
      }
      return claims;
    }
  })
});

// Limites de requisição desligados nas rotas (testados em autenticacao.test.js).
const rateLimit = require(path.join(SHARED, 'rate-limit'));
const createRateLimiter = rateLimit.createRateLimiter;
const passar = (req, res, next) => next();
rateLimit.limitByIp = passar;
rateLimit.limitByUser = passar;
rateLimit.limitWrites = passar;

// Usuários usados nos testes. Os perfis vêm do banco (tabela "usuarios",
// preenchida em resetarBanco); só o admin vem do token.
const usuarios = {
  semPerfil: 'Bearer teste:sem-perfil-1', // conta sem acesso
  empresario: 'Bearer teste:empresario-1', // proprietário do estacionamento 1
  outroEmpresario: 'Bearer teste:empresario-2', // proprietário do 2
  operador: 'Bearer teste:operador-1', // opera o estacionamento 1
  outroOperador: 'Bearer teste:operador-2', // opera o estacionamento 2
  admin: 'Bearer teste:admin-1:admin'
};

async function criarBancoDeTeste() {
  const cliente = new Client({ connectionString: ADMIN_URL });
  try {
    await cliente.connect();
  } catch (erro) {
    throw new Error(
      'Não foi possível conectar ao PostgreSQL em ' + DB_HOST +
      '. Suba o banco com "docker compose up -d db" antes de rodar os testes.',
      { cause: erro }
    );
  }
  try {
    const existe = await cliente.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [TEST_DB]
    );
    if (existe.rowCount === 0) {
      await cliente.query(`CREATE DATABASE ${TEST_DB}`);
    }
  } finally {
    await cliente.end();
  }
}

let ambiente;

async function iniciarServicos() {
  if (ambiente) return ambiente;

  await criarBancoDeTeste();
  process.env.DATABASE_URL = TEST_URL;
  process.env.FIREBASE_PROJECT_ID = 'vagasync-teste';
  delete process.env.FIREBASE_SERVICE_ACCOUNT;

  await require(path.join(SHARED, 'auth')).initializeFirebaseAuth();

  // O serviço de vagas cria a tabela "vagas", da qual o de estacionamentos depende.
  const vagas = require('../services/vagas-service/index.js');
  await vagas.initDatabase();
  const servidorVagas = await new Promise(resolve => {
    const servidor = vagas.app.listen(0, '127.0.0.1', () => resolve(servidor));
  });
  process.env.VAGAS_SERVICE_URL =
    `http://127.0.0.1:${servidorVagas.address().port}`;

  const estacionamentos = require('../services/estacionamentos-service/index.js');
  await estacionamentos.initDatabase();

  ambiente = {
    vagasApp: vagas.app,
    estacionamentosApp: estacionamentos.app,
    db: vagas.pool,
    async encerrar() {
      await new Promise(resolve => servidorVagas.close(resolve));
      await vagas.pool.end();
      await estacionamentos.pool.end();
      ambiente = undefined;
    }
  };
  return ambiente;
}

// Estado conhecido antes de cada teste:
//   usuários: empresario-1 e empresario-2 (EMPRESARIO), operador-1 (opera o 1),
//             operador-2 (opera o 2), sem-perfil-1 (SEM_PERFIL)
//   estacionamento 1 (empresario-1): vagas 1 A01 LIVRE, 2 A02 OCUPADA, 3 B01 LIVRE
//   estacionamento 2 (empresario-2): vaga 4 A01 LIVRE
async function resetarBanco(db) {
  await db.query(`
    TRUNCATE reservas_veiculos, vagas, andares_estacionamento, estacionamentos,
      operadores_estacionamento, usuarios
    RESTART IDENTITY CASCADE
  `);
  await db.query(`
    INSERT INTO usuarios (uid, email, nome, perfil) VALUES
      ('empresario-1', 'empresario-1@teste.com', NULL, 'EMPRESARIO'),
      ('empresario-2', 'empresario-2@teste.com', NULL, 'EMPRESARIO'),
      ('operador-1', 'operador-1@teste.com', 'Ana Operadora', 'OPERADOR'),
      ('operador-2', 'operador-2@teste.com', 'Beto Operador', 'OPERADOR'),
      ('sem-perfil-1', 'sem-perfil-1@teste.com', NULL, 'SEM_PERFIL')
  `);
  await db.query(`
    INSERT INTO estacionamentos (nome, endereco, cidade, "ownerUid") VALUES
      ('Centro', 'Av. Borges de Medeiros, 1000', 'Porto Alegre', 'empresario-1'),
      ('Moinhos', 'Rua Padre Chagas, 500', 'Porto Alegre', 'empresario-2')
  `);
  await db.query(`
    INSERT INTO operadores_estacionamento (estacionamento_id, uid) VALUES
      (1, 'operador-1'), (2, 'operador-2')
  `);
  await db.query(`
    INSERT INTO vagas ("estacionamentoId", setor, numero, status) VALUES
      (1, 'Térreo', 'A01', 'LIVRE'),
      (1, 'Térreo', 'A02', 'OCUPADA'),
      (1, 'Subsolo', 'B01', 'LIVRE'),
      (2, 'Térreo', 'A01', 'LIVRE')
  `);
}

async function statusDaVaga(db, id) {
  const resultado = await db.query('SELECT status FROM vagas WHERE id = $1', [id]);
  return resultado.rows[0]?.status;
}

module.exports = {
  iniciarServicos,
  resetarBanco,
  statusDaVaga,
  usuarios,
  createRateLimiter
};
