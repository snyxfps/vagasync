const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');
const path = require('path');
const {
  initializeFirebaseAuth,
  requireAuth,
  requireAdmin,
  requireParkingManager
} = require('../shared/auth');
const { buildFloorLayout } = require('../shared/capacity');
const { runSeedOnce } = require('../shared/seeds');
const {
  PERFIS,
  ensureUsersTable,
  createProfileLoader
} = require('../shared/perfis');
const {
  limitByIp,
  limitByUser,
  limitWrites
} = require('../shared/rate-limit');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const PORT = process.env.PORT || 3001;
const VAGAS_SERVICE_URL =
  process.env.VAGAS_SERVICE_URL || 'http://vagas:3002';

app.use(cors());

const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
      }
    },
    info: {
      title: 'VagaSync - Estacionamentos API',
      version: '1.0.0',
      description: 'API responsável pelo gerenciamento dos estacionamentos do VagaSync'
    }
  },
  apis: [path.join(__dirname, 'index.js')]
};

app.use(
  '/api-docs',
  swaggerUi.serve,
  swaggerUi.setup(swaggerJsdoc(swaggerOptions))
);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.use(limitByIp);
app.use(requireAuth);
app.use(createProfileLoader(pool));
app.use(limitByUser);
app.use(limitWrites);
app.use(express.json());

async function requireParkingOwnership(req, res, next) {
  if (req.user.admin) return next();
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  try {
    const estacionamento = await pool.query(
      'SELECT 1 FROM estacionamentos WHERE id = $1 AND "ownerUid" = $2',
      [id, req.user.uid]
    );
    if (estacionamento.rowCount === 0) {
      return res.status(403).json({
        mensagem: 'Você não administra este estacionamento'
      });
    }
    next();
  } catch (erro) {
    next(erro);
  }
}

/**
 * @swagger
 * /estacionamentos:
 *   get:
 *     summary: Lista todos os estacionamentos
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Estacionamentos
 *     responses:
 *       200:
 *         description: Lista de estacionamentos retornada com sucesso
 */
// O responsável (empresário) só é exposto para o administrador.
const CAMPOS_ESTACIONAMENTO = `
  e.id, e.nome, e.endereco, e.cidade,
  ($1::boolean OR e."ownerUid" = $2) AS administravel,
  CASE WHEN $1::boolean THEN e."ownerUid" END AS "responsavelUid",
  CASE WHEN $1::boolean THEN u.email END AS "responsavelEmail"`;

app.get('/estacionamentos', async (req, res) => {
  const resultado = await pool.query(
    `SELECT ${CAMPOS_ESTACIONAMENTO}
     FROM estacionamentos e
     LEFT JOIN usuarios u ON u.uid = e."ownerUid"
     ORDER BY e.id`,
    [Boolean(req.user.admin), req.user.uid]
  );
  res.json(resultado.rows);
});

/**
 * @swagger
 * /estacionamentos/{id}:
 *   get:
 *     summary: Busca um estacionamento pelo ID
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Estacionamentos
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Estacionamento encontrado
 *       404:
 *         description: Estacionamento não encontrado
 */
app.get('/estacionamentos/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const resultado = await pool.query(
    `SELECT ${CAMPOS_ESTACIONAMENTO}
     FROM estacionamentos e
     LEFT JOIN usuarios u ON u.uid = e."ownerUid"
     WHERE e.id = $3`,
    [Boolean(req.user.admin), req.user.uid, id]
  );

  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
  }

  res.json(resultado.rows[0]);
});

app.get('/estacionamentos/:id/andares', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const resultado = await pool.query(
    `SELECT id, nome, linhas, colunas, capacidade
     FROM andares_estacionamento
     WHERE "estacionamentoId" = $1 ORDER BY id`,
    [id]
  );
  res.json(resultado.rows);
});

// Valida o empresário indicado como responsável. Retorna a mensagem de erro
// (ou null se estiver tudo certo).
async function validarResponsavel(uid, cliente = pool) {
  if (uid === null || uid === undefined) return null;
  if (typeof uid !== 'string' || !uid.trim()) {
    return { status: 400, mensagem: 'responsavelUid inválido' };
  }
  const usuario = await cliente.query(
    'SELECT perfil FROM usuarios WHERE uid = $1',
    [uid]
  );
  if (usuario.rowCount === 0) {
    return { status: 404, mensagem: 'Usuário responsável não encontrado' };
  }
  if (usuario.rows[0].perfil !== 'EMPRESARIO') {
    return { status: 400, mensagem: 'O responsável precisa ter o perfil de empresário' };
  }
  return null;
}

/**
 * @swagger
 * /estacionamentos:
 *   post:
 *     summary: Cadastra um novo estacionamento
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Estacionamentos
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [nome, endereco, cidade]
 *             properties:
 *               nome: { type: string }
 *               endereco: { type: string }
 *               cidade: { type: string }
 *               responsavelUid:
 *                 type: string
 *                 description: UID de um usuário com perfil EMPRESARIO (opcional)
 *               andares:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [nome, linhas, colunas, mapa]
 *                   properties:
 *                     nome: { type: string, example: Térreo }
 *                     linhas: { type: integer, example: 2, description: Vagas na vertical }
 *                     colunas: { type: integer, example: 3, description: Vagas na horizontal }
 *                     mapa:
 *                       type: array
 *                       description: Uma linha por fileira; true = vaga, false = sem vaga
 *                       example: [[true, true, false], [true, true, true]]
 *                       items:
 *                         type: array
 *                         items: { type: boolean }
 *     responses:
 *       201:
 *         description: Estacionamento cadastrado com sucesso
 *       403:
 *         description: Apenas o administrador cadastra estacionamentos
 */
app.post('/estacionamentos', requireAdmin, async (req, res) => {
  const { nome, endereco, cidade, andares, responsavelUid = null } = req.body || {};
  if (![nome, endereco, cidade].every(value =>
    typeof value === 'string' && value.trim()
  ) || !Array.isArray(andares) || andares.length < 1 || andares.length > 20) {
    return res.status(400).json({
      mensagem: 'nome, endereco, cidade e de 1 a 20 andares são obrigatórios'
    });
  }

  let andaresMapeados;
  try {
    andaresMapeados = andares.map(buildFloorLayout);
    if (new Set(andaresMapeados.map(andar => andar.nome.toLocaleLowerCase('pt-BR'))).size !==
        andaresMapeados.length) {
      return res.status(400).json({ mensagem: 'Os nomes dos andares devem ser únicos' });
    }
  } catch (erro) {
    return res.status(400).json({ mensagem: erro.message });
  }

  const erroResponsavel = await validarResponsavel(responsavelUid);
  if (erroResponsavel) {
    return res.status(erroResponsavel.status).json({ mensagem: erroResponsavel.mensagem });
  }

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await cliente.query(
      `INSERT INTO estacionamentos (nome, endereco, cidade, "ownerUid")
       VALUES ($1, $2, $3, $4)
       RETURNING id, nome, endereco, cidade, "ownerUid" AS "responsavelUid"`,
      [nome.trim(), endereco.trim(), cidade.trim(), responsavelUid]
    );
    const estacionamento = resultado.rows[0];
    let totalVagas = 0;
    for (const andar of andaresMapeados) {
      await cliente.query(
        `INSERT INTO andares_estacionamento
          ("estacionamentoId", nome, linhas, colunas, capacidade)
         VALUES ($1, $2, $3, $4, $5)`,
        [estacionamento.id, andar.nome, andar.linhas, andar.colunas, andar.capacidade]
      );

      const parametros = [];
      const valores = andar.vagas.map(vaga => {
        const inicio = parametros.length;
        parametros.push(
          estacionamento.id, vaga.setor, vaga.numero, 'LIVRE', vaga.linha, vaga.coluna
        );
        return `($${inicio + 1}, $${inicio + 2}, $${inicio + 3}, $${inicio + 4}, ` +
          `$${inicio + 5}, $${inicio + 6})`;
      });
      await cliente.query(
        `INSERT INTO vagas ("estacionamentoId", setor, numero, status, linha, coluna)
         VALUES ${valores.join(', ')}`,
        parametros
      );
      totalVagas += andar.capacidade;
    }
    await cliente.query('COMMIT');
    res.status(201).json({ ...estacionamento, andares: andaresMapeados.map(
      ({ vagas, ...andar }) => andar
    ), totalVagas });
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }
});

/**
 * @swagger
 * /estacionamentos/{id}:
 *   put:
 *     summary: Atualiza um estacionamento
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Estacionamentos
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [nome, endereco, cidade]
 *             properties:
 *               nome: { type: string }
 *               endereco: { type: string }
 *               cidade: { type: string }
 *     responses:
 *       200:
 *         description: Estacionamento atualizado com sucesso
 *       404:
 *         description: Estacionamento não encontrado
 */
app.put('/estacionamentos/:id', requireParkingManager, requireParkingOwnership, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const { nome, endereco, cidade } = req.body || {};
  if (![nome, endereco, cidade].every(value =>
    typeof value === 'string' && value.trim()
  )) {
    return res.status(400).json({
      mensagem: 'nome, endereco e cidade são obrigatórios'
    });
  }

  const resultado = await pool.query(
    `UPDATE estacionamentos
     SET nome = $1, endereco = $2, cidade = $3
     WHERE id = $4
     RETURNING id, nome, endereco, cidade`,
    [nome.trim(), endereco.trim(), cidade.trim(), id]
  );
  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
  }
  res.json(resultado.rows[0]);
});

/**
 * @swagger
 * /estacionamentos/{id}:
 *   delete:
 *     summary: Remove um estacionamento
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Estacionamentos
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       204:
 *         description: Estacionamento removido com sucesso
 *       409:
 *         description: Estacionamento possui vagas ou histórico de veículos
 *       404:
 *         description: Estacionamento não encontrado
 */
app.delete('/estacionamentos/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  // Sem histórico de veículos, o estacionamento é removido junto com as vagas
  // e os andares (o mapa pode ter centenas de vagas). Com histórico, não.
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const estacionamento = await cliente.query(
      'SELECT id FROM estacionamentos WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (estacionamento.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
    }
    const historico = await cliente.query(
      'SELECT 1 FROM reservas_veiculos WHERE estacionamento_id = $1 LIMIT 1',
      [id]
    );
    if (historico.rowCount > 0) {
      await cliente.query('ROLLBACK');
      return res.status(409).json({
        mensagem: 'O estacionamento possui histórico de veículos e não pode ser excluído'
      });
    }
    await cliente.query('DELETE FROM vagas WHERE "estacionamentoId" = $1', [id]);
    await cliente.query('DELETE FROM estacionamentos WHERE id = $1', [id]);
    await cliente.query('COMMIT');
  } catch (erro) {
    await cliente.query('ROLLBACK');
    if (erro.code === '23503') {
      return res.status(409).json({
        mensagem: 'O estacionamento possui histórico de veículos e não pode ser excluído'
      });
    }
    throw erro;
  } finally {
    cliente.release();
  }
  res.status(204).send();
});

/**
 * @swagger
 * /estacionamentos/{id}/responsavel:
 *   put:
 *     summary: Define o empresário responsável pelo estacionamento (admin)
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Estacionamentos
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [responsavelUid]
 *             properties:
 *               responsavelUid:
 *                 type: string
 *                 nullable: true
 *                 description: UID do empresário, ou null para deixar sem responsável
 *     responses:
 *       200:
 *         description: Responsável atualizado
 *       400:
 *         description: O usuário não é empresário
 *       404:
 *         description: Estacionamento ou usuário não encontrado
 */
app.put('/estacionamentos/:id/responsavel', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  if (!req.body || !('responsavelUid' in req.body)) {
    return res.status(400).json({ mensagem: 'responsavelUid é obrigatório (use null para remover)' });
  }
  const { responsavelUid } = req.body;
  const erroResponsavel = await validarResponsavel(responsavelUid);
  if (erroResponsavel) {
    return res.status(erroResponsavel.status).json({ mensagem: erroResponsavel.mensagem });
  }

  const resultado = await pool.query(
    `UPDATE estacionamentos SET "ownerUid" = $1 WHERE id = $2
     RETURNING id, nome, "ownerUid" AS "responsavelUid"`,
    [responsavelUid, id]
  );
  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
  }
  res.json(resultado.rows[0]);
});

/**
 * @swagger
 * /usuarios/me:
 *   get:
 *     summary: Retorna o perfil do usuário autenticado
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Usuários
 *     responses:
 *       200:
 *         description: Perfil do usuário (CLIENTE ou EMPRESARIO) e se é administrador
 */
app.get('/usuarios/me', (req, res) => {
  res.json({
    uid: req.user.uid,
    email: req.user.email || null,
    perfil: req.user.perfil,
    admin: req.user.admin === true
  });
});

/**
 * @swagger
 * /usuarios:
 *   get:
 *     summary: Lista os usuários cadastrados e os estacionamentos de cada um (admin)
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Usuários
 *     responses:
 *       200:
 *         description: Lista de usuários
 *       403:
 *         description: Acesso restrito a administradores
 */
app.get('/usuarios', requireAdmin, async (req, res) => {
  const resultado = await pool.query(
    `SELECT u.uid, u.email, u.perfil, u.admin, u.criado_em AS "criadoEm",
       COALESCE(
         json_agg(json_build_object('id', e.id, 'nome', e.nome) ORDER BY e.id)
           FILTER (WHERE e.id IS NOT NULL),
         '[]'
       ) AS estacionamentos
     FROM usuarios u
     LEFT JOIN estacionamentos e ON e."ownerUid" = u.uid
     GROUP BY u.uid
     ORDER BY u.admin DESC, u.perfil DESC, u.email`
  );
  res.json(resultado.rows);
});

/**
 * @swagger
 * /usuarios/{uid}/perfil:
 *   put:
 *     summary: Altera o perfil de um usuário entre CLIENTE e EMPRESARIO (admin)
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Usuários
 *     parameters:
 *       - in: path
 *         name: uid
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [perfil]
 *             properties:
 *               perfil: { type: string, enum: [CLIENTE, EMPRESARIO] }
 *     responses:
 *       200:
 *         description: Perfil atualizado
 *       404:
 *         description: Usuário não encontrado
 *       409:
 *         description: O empresário ainda é responsável por estacionamentos
 */
app.put('/usuarios/:uid/perfil', requireAdmin, async (req, res) => {
  const { perfil } = req.body || {};
  if (!PERFIS.includes(perfil)) {
    return res.status(400).json({ mensagem: 'perfil deve ser CLIENTE ou EMPRESARIO' });
  }

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const usuario = await cliente.query(
      'SELECT uid FROM usuarios WHERE uid = $1 FOR UPDATE',
      [req.params.uid]
    );
    if (usuario.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return res.status(404).json({ mensagem: 'Usuário não encontrado' });
    }
    if (perfil === 'CLIENTE') {
      const estacionamentos = await cliente.query(
        'SELECT nome FROM estacionamentos WHERE "ownerUid" = $1 ORDER BY id',
        [req.params.uid]
      );
      if (estacionamentos.rowCount > 0) {
        await cliente.query('ROLLBACK');
        return res.status(409).json({
          mensagem: 'Este empresário ainda é responsável por: ' +
            estacionamentos.rows.map(e => e.nome).join(', ') +
            '. Defina outro responsável antes de alterar o perfil.'
        });
      }
    }
    const resultado = await cliente.query(
      `UPDATE usuarios SET perfil = $1 WHERE uid = $2
       RETURNING uid, email, perfil, admin`,
      [perfil, req.params.uid]
    );
    await cliente.query('COMMIT');
    res.json(resultado.rows[0]);
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }
});

/**
 * @swagger
 * /estacionamentos/{id}/disponibilidade:
 *   get:
 *     summary: Consulta a disponibilidade de vagas de um estacionamento
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Estacionamentos
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Disponibilidade retornada com sucesso
 *       404:
 *         description: Estacionamento não encontrado
 *       503:
 *         description: Serviço de vagas temporariamente indisponível
 */
app.get('/estacionamentos/:id/disponibilidade', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const resultado = await pool.query(
    'SELECT id, nome, endereco, cidade FROM estacionamentos WHERE id = $1',
    [id]
  );
  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
  }

  try {
    const resposta = await fetch(
      `${VAGAS_SERVICE_URL}/vagas/estacionamento/${id}/resumo-setores`,
      { headers: { Authorization: req.get('authorization') } }
    );
    if (!resposta.ok) {
      throw new Error(`Vagas service retornou HTTP ${resposta.status}`);
    }
    const disponibilidade = await resposta.json();
    res.json({
      estacionamento: resultado.rows[0],
      disponibilidade
    });
  } catch (erro) {
    console.error('Falha ao consultar disponibilidade de vagas:', erro);
    res.status(503).json({
      mensagem: 'Serviço de vagas temporariamente indisponível'
    });
  }
});

app.use((erro, req, res, next) => {
  if (erro.type === 'entity.parse.failed') {
    return res.status(400).json({ mensagem: 'JSON inválido' });
  }
  if (erro.type === 'entity.too.large') {
    return res.status(413).json({ mensagem: 'Corpo da requisição muito grande' });
  }
  console.error('Erro no serviço de estacionamentos:', erro);
  res.status(500).json({ mensagem: 'Erro interno do servidor' });
});

async function initDatabase() {
  await ensureUsersTable(pool);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS estacionamentos (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      endereco TEXT NOT NULL,
      cidade TEXT NOT NULL,
      "ownerUid" TEXT
    )
  `);
  await pool.query(
    'ALTER TABLE estacionamentos ADD COLUMN IF NOT EXISTS "ownerUid" TEXT'
  );
  // Andares: grade de fileiras (linhas) x colunas desenhada pelo admin.
  // As colunas de metragem são do modelo antigo (estimativa por área) e
  // ficam opcionais para não quebrar bancos já existentes.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS andares_estacionamento (
      id SERIAL PRIMARY KEY,
      "estacionamentoId" INTEGER NOT NULL REFERENCES estacionamentos(id) ON DELETE CASCADE,
      nome TEXT NOT NULL,
      linhas INTEGER CHECK (linhas BETWEEN 1 AND 26),
      colunas INTEGER CHECK (colunas BETWEEN 1 AND 40),
      largura NUMERIC CHECK (largura > 0),
      comprimento NUMERIC CHECK (comprimento > 0),
      "larguraVaga" NUMERIC CHECK ("larguraVaga" > 0),
      "comprimentoVaga" NUMERIC CHECK ("comprimentoVaga" > 0),
      "percentualCirculacao" NUMERIC
        CHECK ("percentualCirculacao" BETWEEN 0 AND 70),
      capacidade INTEGER NOT NULL CHECK (capacidade >= 0),
      UNIQUE ("estacionamentoId", nome)
    )
  `);
  await pool.query(`
    ALTER TABLE andares_estacionamento
      ADD COLUMN IF NOT EXISTS linhas INTEGER CHECK (linhas BETWEEN 1 AND 26),
      ADD COLUMN IF NOT EXISTS colunas INTEGER CHECK (colunas BETWEEN 1 AND 40),
      ALTER COLUMN largura DROP NOT NULL,
      ALTER COLUMN comprimento DROP NOT NULL,
      ALTER COLUMN "larguraVaga" DROP NOT NULL,
      ALTER COLUMN "comprimentoVaga" DROP NOT NULL,
      ALTER COLUMN "percentualCirculacao" DROP NOT NULL
  `);
  // O responsável precisa existir em "usuarios". NOT VALID: não revalida
  // estacionamentos antigos, só os novos e as alterações.
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'estacionamentos_responsavel_fk'
      ) THEN
        ALTER TABLE estacionamentos
          ADD CONSTRAINT estacionamentos_responsavel_fk
          FOREIGN KEY ("ownerUid") REFERENCES usuarios(uid)
          ON DELETE SET NULL NOT VALID;
      END IF;
    END
    $$
  `);
  // Estacionamentos de exemplo: só no primeiro start de um banco novo.
  await runSeedOnce(pool, 'estacionamentos-demonstracao', async () => {
    await pool.query(`
      INSERT INTO estacionamentos (id, nome, endereco, cidade)
      VALUES
        (1, 'VagaSync Centro', 'Av. Borges de Medeiros, 1000', 'Porto Alegre'),
        (2, 'VagaSync Moinhos', 'Rua Padre Chagas, 500', 'Porto Alegre')
      ON CONFLICT (id) DO NOTHING
    `);
    await pool.query(`
      SELECT setval(
        pg_get_serial_sequence('estacionamentos', 'id'),
        COALESCE((SELECT MAX(id) FROM estacionamentos), 1)
      )
    `);
  });
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'vagas_estacionamento_fk'
      ) THEN
        ALTER TABLE vagas
          ADD CONSTRAINT vagas_estacionamento_fk
          FOREIGN KEY ("estacionamentoId")
          REFERENCES estacionamentos(id) ON DELETE RESTRICT;
      END IF;
    END
    $$
  `);
}

async function start() {
  await initializeFirebaseAuth();
  await initDatabase();
  app.listen(PORT, () => {
    console.log(`Estacionamentos Service rodando na porta ${PORT}`);
  });
}

// Só sobe o servidor quando executado diretamente (node index.js);
// ao ser importado pelos testes, apenas expõe o app e o banco.
if (require.main === module) {
  start().catch(erro => {
    console.error('Não foi possível iniciar o serviço de estacionamentos:', erro);
    process.exitCode = 1;
  });
}

module.exports = { app, pool, initDatabase };
