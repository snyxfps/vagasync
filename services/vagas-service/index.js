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
const { ensureUsersTable, createProfileLoader } = require('../shared/perfis');
const { exigirPapel, GESTAO, OPERACAO } = require('../shared/acesso');
const { runSeedOnce } = require('../shared/seeds');
const {
  limitByIp,
  limitByUser,
  limitWrites
} = require('../shared/rate-limit');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const PORT = process.env.PORT || 3002;
const statusValido = status => status === 'LIVRE' || status === 'OCUPADA';

app.use(cors());

async function usuarioAdministraEstacionamento(uid, estacionamentoId) {
  const resultado = await pool.query(
    'SELECT 1 FROM estacionamentos WHERE id = $1 AND "ownerUid" = $2',
    [estacionamentoId, uid]
  );
  return resultado.rowCount > 0;
}

async function requireVagaManager(req, res, next) {
  if (req.user.admin) return next();
  if (!req.user.entrepreneur) {
    return res.status(403).json({
      mensagem: 'Acesso restrito a administradores e empresários aprovados'
    });
  }

  try {
    let estacionamentoId = Number(req.body?.estacionamentoId);
    if (req.method !== 'POST' ||
        !Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1) {
      const vaga = await pool.query(
        'SELECT "estacionamentoId" FROM vagas WHERE id = $1',
        [req.params.id]
      );
      if (vaga.rowCount === 0) {
        return res.status(404).json({ mensagem: 'Vaga não encontrada' });
      }
      estacionamentoId = vaga.rows[0].estacionamentoId;
    }

    if (!await usuarioAdministraEstacionamento(req.user.uid, estacionamentoId)) {
      return res.status(403).json({
        mensagem: 'Você não administra este estacionamento'
      });
    }
    const novoEstacionamentoId = Number(req.body?.estacionamentoId);
    if (req.method === 'PUT' &&
        Number.isSafeInteger(novoEstacionamentoId) &&
        novoEstacionamentoId !== estacionamentoId &&
        !await usuarioAdministraEstacionamento(req.user.uid, novoEstacionamentoId)) {
      return res.status(403).json({
        mensagem: 'Você não administra o estacionamento de destino'
      });
    }
    next();
  } catch (erro) {
    next(erro);
  }
}

const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
      }
    },
    info: {
      title: 'VagaSync - Vagas API',
      version: '1.0.0',
      description: 'API responsável pelo gerenciamento e monitoramento das vagas do VagaSync'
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

// --- Papel no estacionamento (ADMIN, PROPRIETARIO ou OPERADOR) --------------
// Cada rota descobre o estacionamento pela vaga, pelo registro de entrada ou
// pelo parâmetro da URL, e exige o papel adequado (ver shared/acesso.js).
async function estacionamentoDaVaga(req, res) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ mensagem: 'ID inválido' });
    return;
  }
  const vaga = await pool.query('SELECT "estacionamentoId" FROM vagas WHERE id = $1', [id]);
  if (vaga.rowCount === 0) {
    res.status(404).json({ mensagem: 'Vaga não encontrada' });
    return;
  }
  return vaga.rows[0].estacionamentoId;
}

async function estacionamentoDoRegistro(req, res) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ mensagem: 'ID de registro inválido' });
    return;
  }
  const registro = await pool.query(
    'SELECT estacionamento_id FROM reservas_veiculos WHERE id = $1',
    [id]
  );
  if (registro.rowCount === 0) {
    res.status(404).json({ mensagem: 'Registro não encontrado' });
    return;
  }
  return registro.rows[0].estacionamento_id;
}

const estacionamentoDaRota = req => Number(req.params.estacionamentoId);

/**
 * @swagger
 * /vagas:
 *   get:
 *     summary: Lista todas as vagas de todos os estacionamentos (admin)
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
 *     responses:
 *       200:
 *         description: Lista de vagas retornada com sucesso
 */
app.get('/vagas', requireAdmin, async (req, res) => {
  const resultado = await pool.query(
    `SELECT id, "estacionamentoId", setor, numero, status, linha, coluna
     FROM vagas ORDER BY id`
  );
  res.json(resultado.rows);
});

/**
 * @swagger
 * /vagas/{id}:
 *   get:
 *     summary: Busca uma vaga pelo ID (quem opera o estacionamento)
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Vaga encontrada
 *       404:
 *         description: Vaga não encontrada
 */
app.get('/vagas/:id', exigirPapel(pool, estacionamentoDaVaga, OPERACAO), async (req, res) => {
  const resultado = await pool.query(
    `SELECT id, "estacionamentoId", setor, numero, status, linha, coluna
     FROM vagas WHERE id = $1`,
    [Number(req.params.id)]
  );
  res.json(resultado.rows[0]);
});

/**
 * @swagger
 * /vagas/{id}/entrada:
 *   post:
 *     summary: Marca a vaga como ocupada (operador, proprietário ou admin)
 *     description: >
 *       Controle simples de ocupação: a vaga fica ocupada na hora e a contagem
 *       de tempo começa. Para liberar, use /reservas/{id}/saida com o registro
 *       devolvido aqui (ou o registroId do mapa).
 *     security:
 *       - bearerAuth: []
 *     tags: [Operação]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       201:
 *         description: Vaga ocupada
 *       409:
 *         description: Vaga não está livre
 */
app.post('/vagas/:id/entrada', exigirPapel(pool, estacionamentoDaVaga, OPERACAO), async (req, res) => {
  const id = Number(req.params.id);
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const vaga = await cliente.query(
      'SELECT status FROM vagas WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (vaga.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return res.status(404).json({ mensagem: 'Vaga não encontrada' });
    }
    if (vaga.rows[0].status !== 'LIVRE') {
      await cliente.query('ROLLBACK');
      return res.status(409).json({ mensagem: 'Vaga não está livre' });
    }
    const resultado = await cliente.query(
      `INSERT INTO reservas_veiculos
        (estacionamento_id, vaga_id, numero_vaga, setor, usuario_uid,
         status, approved_at, decision_by, origem)
       SELECT "estacionamentoId", id, numero, setor, $1,
         'APROVADA', NOW(), $1, 'BALCAO'
       FROM vagas WHERE id = $2
       RETURNING id, vaga_id, numero_vaga, setor, status, approved_at`,
      [req.user.uid, id]
    );
    await cliente.query(`UPDATE vagas SET status = 'OCUPADA' WHERE id = $1`, [id]);
    await cliente.query('COMMIT');
    res.status(201).json(resultado.rows[0]);
  } catch (erro) {
    await cliente.query('ROLLBACK');
    if (erro.code === '23505') {
      return res.status(409).json({ mensagem: 'Vaga não está livre' });
    }
    throw erro;
  } finally {
    cliente.release();
  }
});

/**
 * @swagger
 * /vagas/estacionamento/{estacionamentoId}/reservas:
 *   get:
 *     summary: Histórico de movimentações do estacionamento (proprietário ou admin)
 *     security:
 *       - bearerAuth: []
 *     tags: [Operação]
 *     parameters:
 *       - in: path
 *         name: estacionamentoId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Últimas 50 movimentações, veículos no pátio primeiro
 */
app.get(
  '/vagas/estacionamento/:estacionamentoId/reservas',
  exigirPapel(pool, estacionamentoDaRota, GESTAO),
  async (req, res) => {
    const resultado = await pool.query(
      `SELECT r.id, r.vaga_id AS "vagaId", r.numero_vaga AS "numero",
         r.setor, r.placa, r.status, r.origem,
         r.approved_at AS "entradaEm", r.finished_at AS "saidaEm",
         r.duration_seconds AS "duracaoSegundos",
         COALESCE(u.nome, u.email) AS "registradoPor"
       FROM reservas_veiculos r
       LEFT JOIN usuarios u ON u.uid = r.usuario_uid
       WHERE r.estacionamento_id = $1 AND r.status IN ('APROVADA', 'FINALIZADA')
       ORDER BY CASE r.status WHEN 'APROVADA' THEN 0 ELSE 1 END,
         COALESCE(r.finished_at, r.approved_at) DESC
       LIMIT 50`,
      [req.estacionamentoId]
    );
    res.json(resultado.rows);
  }
);

/**
 * @swagger
 * /reservas/{id}/saida:
 *   post:
 *     summary: Registra a saída do veículo e grava a permanência (operador, proprietário ou admin)
 *     security:
 *       - bearerAuth: []
 *     tags: [Operação]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Saída registrada, com a duração em segundos
 *       409:
 *         description: O veículo já saiu
 */
app.post('/reservas/:id/saida', exigirPapel(pool, estacionamentoDoRegistro, OPERACAO), async (req, res) => {
  const id = Number(req.params.id);
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await cliente.query(
      `UPDATE reservas_veiculos
       SET status = 'FINALIZADA', finished_at = NOW(),
         duration_seconds = FLOOR(EXTRACT(EPOCH FROM (NOW() - approved_at)))::integer,
         decision_by = $2
       WHERE id = $1 AND status = 'APROVADA'
       RETURNING id, vaga_id, placa, approved_at, finished_at, duration_seconds`,
      [id, req.user.uid]
    );
    if (resultado.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return res.status(409).json({
        mensagem: 'Este veículo não está mais no estacionamento'
      });
    }
    await cliente.query(
      `UPDATE vagas SET status = 'LIVRE'
       WHERE id = $1 AND status = 'OCUPADA'`,
      [resultado.rows[0].vaga_id]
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
 * /vagas:
 *   post:
 *     summary: Cadastra uma vaga
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [estacionamentoId, setor, numero, status]
 *             properties:
 *               estacionamentoId: { type: integer, example: 1 }
 *               setor: { type: string, example: Térreo }
 *               numero: { type: string, example: A03 }
 *               status: { type: string, enum: [LIVRE, OCUPADA] }
 *     responses:
 *       201:
 *         description: Vaga cadastrada com sucesso
 */
app.post('/vagas', requireParkingManager, requireVagaManager, async (req, res) => {
  const { estacionamentoId, setor, numero, status } = req.body || {};
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1 ||
      typeof setor !== 'string' || !setor.trim() ||
      typeof numero !== 'string' || !numero.trim() ||
      !statusValido(status)) {
    return res.status(400).json({
      mensagem: 'estacionamentoId, setor, numero e status válidos são obrigatórios'
    });
  }

  let resultado;
  try {
    resultado = await pool.query(
      `INSERT INTO vagas ("estacionamentoId", setor, numero, status)
       VALUES ($1, $2, $3, $4)
       RETURNING id, "estacionamentoId", setor, numero, status`,
      [estacionamentoId, setor.trim(), numero.trim(), status]
    );
  } catch (erro) {
    // Chave estrangeira: o estacionamento informado não existe.
    if (erro.code === '23503') {
      return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
    }
    throw erro;
  }
  res.status(201).json(resultado.rows[0]);
});

/**
 * @swagger
 * /vagas/{id}:
 *   put:
 *     summary: Atualiza uma vaga
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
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
 *             required: [estacionamentoId, setor, numero, status]
 *             properties:
 *               estacionamentoId: { type: integer, example: 1 }
 *               setor: { type: string, example: Térreo }
 *               numero: { type: string, example: A03 }
 *               status: { type: string, enum: [LIVRE, OCUPADA] }
 *     responses:
 *       200:
 *         description: Vaga atualizada com sucesso
 *       400:
 *         description: Dados inválidos
 *       404:
 *         description: Vaga não encontrada
 */
app.put('/vagas/:id', requireParkingManager, requireVagaManager, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const { estacionamentoId, setor, numero, status } = req.body || {};
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1 ||
      typeof setor !== 'string' || !setor.trim() ||
      typeof numero !== 'string' || !numero.trim() ||
      !statusValido(status)) {
    return res.status(400).json({
      mensagem: 'estacionamentoId, setor, numero e status válidos são obrigatórios'
    });
  }

  const reservaAtiva = await pool.query(
    `SELECT 1 FROM reservas_veiculos
     WHERE vaga_id = $1 AND status IN ('PENDENTE', 'APROVADA')`,
    [id]
  );
  if (reservaAtiva.rowCount > 0) {
    return res.status(409).json({
      mensagem: 'Não é possível editar uma vaga com solicitação ou sessão ativa'
    });
  }

  const resultado = await pool.query(
    `UPDATE vagas
     SET "estacionamentoId" = $1, setor = $2, numero = $3, status = $4,
       "ocupadaPor" = CASE WHEN $4 = 'LIVRE' THEN NULL ELSE "ocupadaPor" END
     WHERE id = $5
     RETURNING id, "estacionamentoId", setor, numero, status`,
    [estacionamentoId, setor.trim(), numero.trim(), status, id]
  );
  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Vaga não encontrada' });
  }
  res.json(resultado.rows[0]);
});

/**
 * @swagger
 * /vagas/{id}:
 *   delete:
 *     summary: Remove uma vaga
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       204:
 *         description: Vaga removida com sucesso
 *       409:
 *         description: A vaga possui histórico de veículos
 *       404:
 *         description: Vaga não encontrada
 */
app.delete('/vagas/:id', requireParkingManager, requireVagaManager, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const historico = await pool.query(
    'SELECT 1 FROM reservas_veiculos WHERE vaga_id = $1 LIMIT 1',
    [id]
  );
  if (historico.rowCount > 0) {
    return res.status(409).json({
      mensagem: 'A vaga possui histórico de veículos e não pode ser excluída'
    });
  }
  let resultado;
  try {
    resultado = await pool.query(
      'DELETE FROM vagas WHERE id = $1',
      [id]
    );
  } catch (erro) {
    if (erro.code === '23503') {
      return res.status(409).json({
        mensagem: 'A vaga possui histórico de veículos e não pode ser excluída'
      });
    }
    throw erro;
  }
  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Vaga não encontrada' });
  }
  res.status(204).send();
});

/**
 * @swagger
 * /vagas/estacionamento/{estacionamentoId}:
 *   get:
 *     summary: Lista as vagas de um estacionamento
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
 *     parameters:
 *       - in: path
 *         name: estacionamentoId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Vagas retornadas com sucesso
 */
app.get(
  '/vagas/estacionamento/:estacionamentoId',
  exigirPapel(pool, estacionamentoDaRota, OPERACAO),
  async (req, res) => {
    // Mapa: cada vaga com a posição e, se ocupada, o veículo que está nela.
    const resultado = await pool.query(
      `SELECT vagas.id, vagas."estacionamentoId", vagas.setor,
         vagas.numero, vagas.status, vagas.linha, vagas.coluna,
         registro.id AS "registroId", registro.placa,
         registro.approved_at AS "entradaEm",
         COALESCE(u.nome, u.email) AS "registradoPor"
       FROM vagas
       LEFT JOIN LATERAL (
         SELECT id, usuario_uid, placa, approved_at
         FROM reservas_veiculos r
         WHERE r.vaga_id = vagas.id AND r.status = 'APROVADA'
         LIMIT 1
       ) registro ON true
       LEFT JOIN usuarios u ON u.uid = registro.usuario_uid
       WHERE vagas."estacionamentoId" = $1
       ORDER BY vagas.setor, vagas.linha NULLS LAST, vagas.coluna, vagas.numero`,
      [req.estacionamentoId]
    );
    res.json(resultado.rows);
  }
);

/**
 * @swagger
 * /vagas/{id}/status:
 *   put:
 *     summary: Atualiza o status de uma vaga
 *     description: Simula a atualização enviada por um sensor de ocupação.
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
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
 *             required: [status]
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [LIVRE, OCUPADA]
 *     responses:
 *       200:
 *         description: Status atualizado com sucesso
 *       400:
 *         description: Status inválido
 *       404:
 *         description: Vaga não encontrada
 */
app.put('/vagas/:id/status', requireParkingManager, requireVagaManager, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const { status } = req.body || {};
  if (!statusValido(status)) {
    return res.status(400).json({
      mensagem: 'Status deve ser LIVRE ou OCUPADA'
    });
  }
  const reservaAtiva = await pool.query(
    `SELECT 1 FROM reservas_veiculos
     WHERE vaga_id = $1 AND status IN ('PENDENTE', 'APROVADA')`,
    [id]
  );
  if (reservaAtiva.rowCount > 0) {
    return res.status(409).json({
      mensagem: 'A vaga tem uma solicitação ou sessão ativa; gerencie-a pelo controle de veículos'
    });
  }
  const resultado = await pool.query(
    `UPDATE vagas SET status = $1,
       "ocupadaPor" = CASE WHEN $1 = 'LIVRE' THEN NULL ELSE "ocupadaPor" END
     WHERE id = $2
     RETURNING id, "estacionamentoId", setor, numero, status`,
    [status, id]
  );
  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Vaga não encontrada' });
  }
  res.json(resultado.rows[0]);
});

/**
 * @swagger
 * /vagas/estacionamento/{estacionamentoId}/resumo:
 *   get:
 *     summary: Retorna o resumo de vagas de um estacionamento
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
 *     parameters:
 *       - in: path
 *         name: estacionamentoId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Resumo retornado com sucesso
 */
app.get('/vagas/estacionamento/:estacionamentoId/resumo', exigirPapel(pool, estacionamentoDaRota, OPERACAO), async (req, res) => {
  const estacionamentoId = req.estacionamentoId;
  const resultado = await pool.query(
    `SELECT COUNT(*)::integer AS total,
       COUNT(*) FILTER (WHERE status = 'LIVRE')::integer AS livres,
       COUNT(*) FILTER (WHERE status <> 'LIVRE')::integer AS ocupadas
     FROM vagas WHERE "estacionamentoId" = $1`,
    [estacionamentoId]
  );
  res.json({ estacionamentoId, ...resultado.rows[0] });
});

/**
 * @swagger
 * /vagas/estacionamento/{estacionamentoId}/resumo-setores:
 *   get:
 *     summary: Retorna a disponibilidade agrupada por setor
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
 *     parameters:
 *       - in: path
 *         name: estacionamentoId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Resumo por setores retornado com sucesso
 */
app.get('/vagas/estacionamento/:estacionamentoId/resumo-setores', exigirPapel(pool, estacionamentoDaRota, OPERACAO), async (req, res) => {
  const estacionamentoId = req.estacionamentoId;
  const resultado = await pool.query(
    `SELECT setor, COUNT(*)::integer AS total,
       COUNT(*) FILTER (WHERE status = 'LIVRE')::integer AS livres,
       COUNT(*) FILTER (WHERE status <> 'LIVRE')::integer AS ocupadas
     FROM vagas WHERE "estacionamentoId" = $1
     GROUP BY setor ORDER BY setor`,
    [estacionamentoId]
  );
  res.json({ estacionamentoId, setores: resultado.rows });
});

app.use((erro, req, res, next) => {
  if (erro.type === 'entity.parse.failed') {
    return res.status(400).json({ mensagem: 'JSON inválido' });
  }
  if (erro.type === 'entity.too.large') {
    return res.status(413).json({ mensagem: 'Corpo da requisição muito grande' });
  }
  console.error('Erro no serviço de vagas:', erro);
  res.status(500).json({ mensagem: 'Erro interno do servidor' });
});

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS vagas (
      id SERIAL PRIMARY KEY,
      "estacionamentoId" INTEGER NOT NULL,
      setor TEXT NOT NULL,
      numero TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('LIVRE', 'OCUPADA', 'PENDENTE'))
    )
  `);
  await pool.query('ALTER TABLE vagas DROP CONSTRAINT IF EXISTS vagas_status_check');
  await pool.query(`
    ALTER TABLE vagas ADD CONSTRAINT vagas_status_check
    CHECK (status IN ('LIVRE', 'OCUPADA', 'PENDENTE'))
  `);
  await pool.query(
    'ALTER TABLE vagas ADD COLUMN IF NOT EXISTS "ocupadaPor" TEXT'
  );
  // Posição da vaga no mapa do andar (nula para vagas cadastradas manualmente).
  await pool.query('ALTER TABLE vagas ADD COLUMN IF NOT EXISTS linha INTEGER');
  await pool.query('ALTER TABLE vagas ADD COLUMN IF NOT EXISTS coluna INTEGER');
  await ensureUsersTable(pool);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS vagas_ocupada_por_unica
    ON vagas ("ocupadaPor") WHERE "ocupadaPor" IS NOT NULL
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reservas_veiculos (
      id SERIAL PRIMARY KEY,
      estacionamento_id INTEGER NOT NULL,
      vaga_id INTEGER,
      numero_vaga TEXT NOT NULL,
      setor TEXT NOT NULL,
      usuario_uid TEXT NOT NULL,
      placa TEXT,
      status TEXT NOT NULL
        CHECK (status IN ('PENDENTE', 'APROVADA', 'REJEITADA', 'CANCELADA', 'FINALIZADA')),
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      approved_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ,
      duration_seconds INTEGER,
      decision_by TEXT
    )
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'reservas_veiculos_vaga_fk'
      ) THEN
        ALTER TABLE reservas_veiculos
          ADD CONSTRAINT reservas_veiculos_vaga_fk
          FOREIGN KEY (vaga_id) REFERENCES vagas(id) ON DELETE SET NULL;
      END IF;
    END
    $$
  `);
  // Controle de ocupação sem placa; e quando o proprietário redesenha o mapa,
  // a vaga apagada some, mas o histórico dela fica (vaga_id passa a NULL).
  await pool.query(`
    ALTER TABLE reservas_veiculos
      ALTER COLUMN placa DROP NOT NULL,
      ALTER COLUMN vaga_id DROP NOT NULL
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'reservas_veiculos_vaga_fk' AND confdeltype <> 'n'
      ) THEN
        ALTER TABLE reservas_veiculos DROP CONSTRAINT reservas_veiculos_vaga_fk;
        ALTER TABLE reservas_veiculos
          ADD CONSTRAINT reservas_veiculos_vaga_fk
          FOREIGN KEY (vaga_id) REFERENCES vagas(id) ON DELETE SET NULL;
      END IF;
    END
    $$
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS reservas_veiculos_estacionamento_data
    ON reservas_veiculos (estacionamento_id, requested_at DESC)
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS reservas_veiculos_vaga_ativa
    ON reservas_veiculos (vaga_id) WHERE status IN ('PENDENTE', 'APROVADA')
  `);
  // APP = pedido feito pelo cliente no app; BALCAO = entrada registrada pelo
  // empresário para quem chegou sem o app.
  await pool.query(`
    ALTER TABLE reservas_veiculos
    ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'APP'
      CHECK (origem IN ('APP', 'BALCAO'))
  `);
  // "Um pedido ativo por usuário" vale só para o app: o empresário registra
  // vários carros no balcão. Recria o índice antigo, que não tinha o filtro.
  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE indexname = 'reservas_veiculos_usuario_ativo'
          AND indexdef NOT LIKE '%origem%'
      ) THEN
        DROP INDEX reservas_veiculos_usuario_ativo;
      END IF;
    END
    $$
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS reservas_veiculos_usuario_ativo
    ON reservas_veiculos (usuario_uid)
    WHERE status IN ('PENDENTE', 'APROVADA') AND origem = 'APP'
  `);
  // Vagas de exemplo: só no primeiro start de um banco novo.
  await runSeedOnce(pool, 'vagas-demonstracao', async () => {
    await pool.query(`
      INSERT INTO vagas ("id", "estacionamentoId", setor, numero, status)
      VALUES
        (1, 1, 'Térreo', 'A01', 'LIVRE'),
        (2, 1, 'Térreo', 'A02', 'OCUPADA'),
        (3, 1, 'Subsolo', 'B01', 'LIVRE'),
        (4, 2, 'Térreo', 'A01', 'OCUPADA'),
        (5, 2, '1º Andar', 'C01', 'LIVRE')
      ON CONFLICT (id) DO NOTHING
    `);
    await pool.query(`
      SELECT setval(
        pg_get_serial_sequence('vagas', 'id'),
        COALESCE((SELECT MAX(id) FROM vagas), 1)
      )
    `);
  });
}

async function start() {
  await initializeFirebaseAuth();
  await initDatabase();
  app.listen(PORT, () => {
    console.log(`Vagas Service rodando na porta ${PORT}`);
  });
}

// Só sobe o servidor quando executado diretamente (node index.js);
// ao ser importado pelos testes, apenas expõe o app e o banco.
if (require.main === module) {
  start().catch(erro => {
    console.error('Não foi possível iniciar o serviço de vagas:', erro);
    process.exitCode = 1;
  });
}

module.exports = { app, pool, initDatabase };
