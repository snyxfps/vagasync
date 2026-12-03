const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');
const path = require('path');
const {
  initializeFirebaseAuth,
  requireAuth,
  requireParkingManager
} = require('../shared/auth');
const { ensureUsersTable, createProfileLoader } = require('../shared/perfis');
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

async function requireReservationManager(req, res, next) {
  if (req.user.admin) return next();
  if (!req.user.entrepreneur) {
    return res.status(403).json({
      mensagem: 'Acesso restrito a administradores e empresários aprovados'
    });
  }

  try {
    const reserva = await pool.query(
      'SELECT estacionamento_id FROM reservas_veiculos WHERE id = $1',
      [req.params.id]
    );
    if (reserva.rowCount === 0) {
      return res.status(404).json({ mensagem: 'Solicitação não encontrada' });
    }
    if (!await usuarioAdministraEstacionamento(
      req.user.uid,
      reserva.rows[0].estacionamento_id
    )) {
      return res.status(403).json({
        mensagem: 'Você não administra este estacionamento'
      });
    }
    next();
  } catch (erro) {
    next(erro);
  }
}

async function requireParkingIdManager(req, res, next) {
  if (req.user.admin) return next();
  const estacionamentoId = Number(req.params.estacionamentoId);
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1) {
    return res.status(400).json({ mensagem: 'ID de estacionamento inválido' });
  }
  try {
    if (!req.user.entrepreneur ||
        !await usuarioAdministraEstacionamento(req.user.uid, estacionamentoId)) {
      return res.status(403).json({
        mensagem: 'Você não administra este estacionamento'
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

/**
 * @swagger
 * /vagas:
 *   get:
 *     summary: Lista todas as vagas
 *     security:
 *       - bearerAuth: []
 *     tags: [Vagas]
 *     responses:
 *       200:
 *         description: Lista de vagas retornada com sucesso
 */
app.get('/vagas', async (req, res) => {
  const resultado = await pool.query(
    `SELECT vagas.id, vagas."estacionamentoId", vagas.setor,
       vagas.numero, vagas.status,
       COALESCE(reserva.usuario_uid = $1 AND reserva.origem = 'APP', false) AS "reservadaPorMim",
       CASE WHEN reserva.usuario_uid = $1 AND reserva.origem = 'APP' THEN reserva.id END AS "reservaId"
     FROM vagas
     LEFT JOIN LATERAL (
       SELECT id, usuario_uid, origem FROM reservas_veiculos r
       WHERE r.vaga_id = vagas.id AND r.status IN ('PENDENTE', 'APROVADA')
       LIMIT 1
     ) reserva ON true
     ORDER BY vagas.id`,
    [req.user.uid]
  );
  res.json(resultado.rows);
});

/**
 * @swagger
 * /vagas/{id}:
 *   get:
 *     summary: Busca uma vaga pelo ID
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
app.get('/vagas/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const resultado = await pool.query(
    `SELECT vagas.id, vagas."estacionamentoId", vagas.setor,
       vagas.numero, vagas.status,
       COALESCE(reserva.usuario_uid = $2 AND reserva.origem = 'APP', false) AS "reservadaPorMim",
       CASE WHEN reserva.usuario_uid = $2 AND reserva.origem = 'APP' THEN reserva.id END AS "reservaId"
     FROM vagas
     LEFT JOIN LATERAL (
       SELECT id, usuario_uid, origem FROM reservas_veiculos r
       WHERE r.vaga_id = vagas.id AND r.status IN ('PENDENTE', 'APROVADA')
       LIMIT 1
     ) reserva ON true
     WHERE vagas.id = $1`,
    [id, req.user.uid]
  );
  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Vaga não encontrada' });
  }
  res.json(resultado.rows[0]);
});

/**
 * @swagger
 * /vagas/{id}/reservas:
 *   post:
 *     summary: Solicita uma vaga e informa a placa do veículo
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
 *             required: [placa]
 *             properties:
 *               placa: { type: string, example: ABC1D23 }
 *     responses:
 *       201:
 *         description: Solicitação enviada ao empresário
 *       404:
 *         description: Vaga não encontrada
 *       409:
 *         description: Vaga indisponível ou cliente possui outra solicitação ativa
 */
// Normaliza e valida placas no padrão antigo (ABC1234) e Mercosul (ABC1D23).
function normalizarPlaca(valor) {
  const placa = typeof valor === 'string'
    ? valor.toUpperCase().replace(/[\s-]/g, '')
    : '';
  return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placa) ? placa : null;
}

app.post('/vagas/:id/reservas', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const placa = normalizarPlaca(req.body?.placa);
  if (!placa) {
    return res.status(400).json({ mensagem: 'Informe uma placa válida (ex.: ABC1D23)' });
  }

  const cliente = await pool.connect();
  let transacaoAberta = false;
  try {
    await cliente.query('BEGIN');
    transacaoAberta = true;
    const vaga = await cliente.query(
      'SELECT id, status FROM vagas WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (vaga.rowCount === 0) {
      await cliente.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(404).json({ mensagem: 'Vaga não encontrada' });
    }
    if (vaga.rows[0].status !== 'LIVRE') {
      await cliente.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(409).json({ mensagem: 'Vaga não está livre' });
    }

    const resultado = await cliente.query(
      `INSERT INTO reservas_veiculos
        (estacionamento_id, vaga_id, numero_vaga, setor, usuario_uid, placa, status)
       SELECT "estacionamentoId", id, numero, setor, $1, $2, 'PENDENTE'
       FROM vagas WHERE id = $3
       RETURNING id, estacionamento_id, vaga_id, numero_vaga, setor, placa,
         status, requested_at`,
      [req.user.uid, placa, id]
    );
    await cliente.query(
      `UPDATE vagas SET status = 'PENDENTE' WHERE id = $1`,
      [id]
    );
    await cliente.query('COMMIT');
    transacaoAberta = false;
    res.status(201).json(resultado.rows[0]);
  } catch (erro) {
    if (transacaoAberta) await cliente.query('ROLLBACK');
    if (erro.code === '23505') {
      return res.status(409).json({
        mensagem: 'Você já possui uma reserva ativa'
      });
    }
    throw erro;
  } finally {
    cliente.release();
  }
});

/**
 * @swagger
 * /vagas/{id}/entrada:
 *   post:
 *     summary: Registra a entrada de um veículo no balcão (empresário ou admin)
 *     description: >
 *       Para clientes que chegam sem usar o app. A vaga fica ocupada na hora e
 *       a contagem de tempo começa; a saída é registrada em /reservas/{id}/saida.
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
 *             required: [placa]
 *             properties:
 *               placa: { type: string, example: ABC1D23 }
 *     responses:
 *       201:
 *         description: Entrada registrada
 *       409:
 *         description: Vaga não está livre
 */
app.post('/vagas/:id/entrada', requireParkingManager, requireVagaManager, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const placa = normalizarPlaca(req.body?.placa);
  if (!placa) {
    return res.status(400).json({ mensagem: 'Informe uma placa válida (ex.: ABC1D23)' });
  }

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
        (estacionamento_id, vaga_id, numero_vaga, setor, usuario_uid, placa,
         status, approved_at, decision_by, origem)
       SELECT "estacionamentoId", id, numero, setor, $1, $2,
         'APROVADA', NOW(), $1, 'BALCAO'
       FROM vagas WHERE id = $3
       RETURNING id, vaga_id, numero_vaga, setor, placa, status, approved_at, origem`,
      [req.user.uid, placa, id]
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
 * /reservas/{id}:
 *   delete:
 *     summary: Cancela uma solicitação que ainda aguarda aprovação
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
 *         description: Solicitação cancelada
 *       403:
 *         description: A reserva pertence a outro usuário
 *       404:
 *         description: Vaga não encontrada
 */
app.delete('/reservas/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await cliente.query(
      `UPDATE reservas_veiculos SET status = 'CANCELADA'
       WHERE id = $1 AND usuario_uid = $2 AND status = 'PENDENTE'
       RETURNING vaga_id`,
      [id, req.user.uid]
    );
    if (resultado.rowCount === 0) {
      await cliente.query('ROLLBACK');
      const reserva = await pool.query(
        'SELECT status FROM reservas_veiculos WHERE id = $1 AND usuario_uid = $2',
        [id, req.user.uid]
      );
      if (reserva.rowCount === 0) {
        return res.status(404).json({ mensagem: 'Solicitação não encontrada' });
      }
      return res.status(409).json({
        mensagem: 'Somente solicitações pendentes podem ser canceladas'
      });
    }
    await cliente.query(
      `UPDATE vagas SET status = 'LIVRE'
       WHERE id = $1 AND status = 'PENDENTE'`,
      [resultado.rows[0].vaga_id]
    );
    await cliente.query('COMMIT');
    res.status(204).send();
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }
});

app.get(
  '/vagas/estacionamento/:estacionamentoId/reservas',
  requireParkingManager,
  requireParkingIdManager,
  async (req, res) => {
    const estacionamentoId = Number(req.params.estacionamentoId);
    const resultado = await pool.query(
      `SELECT id, vaga_id AS "vagaId", numero_vaga AS "numero",
         setor, placa, status, origem, requested_at AS "solicitadaEm",
         approved_at AS "entradaEm", finished_at AS "saidaEm",
         duration_seconds AS "duracaoSegundos"
       FROM reservas_veiculos
       WHERE estacionamento_id = $1
       ORDER BY CASE status
         WHEN 'PENDENTE' THEN 0
         WHEN 'APROVADA' THEN 1
         ELSE 2 END, requested_at DESC
       LIMIT 50`,
      [estacionamentoId]
    );
    res.json(resultado.rows);
  }
);

app.post('/reservas/:id/aprovar', requireParkingManager, requireReservationManager, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID de solicitação inválido' });
  }
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await cliente.query(
      `UPDATE reservas_veiculos
       SET status = 'APROVADA', approved_at = NOW(), decision_by = $2
       WHERE id = $1 AND status = 'PENDENTE'
       RETURNING id, vaga_id, placa, approved_at`,
      [id, req.user.uid]
    );
    if (resultado.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return res.status(409).json({
        mensagem: 'A solicitação não está mais pendente'
      });
    }
    await cliente.query(
      `UPDATE vagas SET status = 'OCUPADA'
       WHERE id = $1 AND status = 'PENDENTE'`,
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

app.post('/reservas/:id/rejeitar', requireParkingManager, requireReservationManager, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID de solicitação inválido' });
  }
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await cliente.query(
      `UPDATE reservas_veiculos
       SET status = 'REJEITADA', decision_by = $2
       WHERE id = $1 AND status = 'PENDENTE'
       RETURNING id, vaga_id`,
      [id, req.user.uid]
    );
    if (resultado.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return res.status(409).json({
        mensagem: 'A solicitação não está mais pendente'
      });
    }
    await cliente.query(
      `UPDATE vagas SET status = 'LIVRE'
       WHERE id = $1 AND status = 'PENDENTE'`,
      [resultado.rows[0].vaga_id]
    );
    await cliente.query('COMMIT');
    res.json({ id, status: 'REJEITADA' });
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }
});

app.post('/reservas/:id/saida', requireParkingManager, requireReservationManager, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID de sessão inválido' });
  }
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
        mensagem: 'Somente sessões aprovadas podem ser finalizadas'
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
app.get('/vagas/estacionamento/:estacionamentoId', async (req, res) => {
  const estacionamentoId = Number(req.params.estacionamentoId);
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1) {
    return res.status(400).json({ mensagem: 'ID de estacionamento inválido' });
  }
  // Quem gerencia o estacionamento vê a placa e o pedido ativo de cada vaga
  // (para o mapa do empresário); os demais só veem livre/pendente/ocupada.
  const gerencia = Boolean(req.user.admin) || (
    req.user.entrepreneur &&
    await usuarioAdministraEstacionamento(req.user.uid, estacionamentoId)
  );
  const resultado = await pool.query(
    `SELECT vagas.id, vagas."estacionamentoId", vagas.setor,
       vagas.numero, vagas.status, vagas.linha, vagas.coluna,
       COALESCE(reserva.usuario_uid = $2 AND reserva.origem = 'APP', false) AS "reservadaPorMim",
       CASE WHEN (reserva.usuario_uid = $2 AND reserva.origem = 'APP') OR $3 THEN reserva.id END AS "reservaId",
       CASE WHEN $3 THEN reserva.placa END AS placa,
       CASE WHEN $3 THEN reserva.status END AS "statusReserva",
       CASE WHEN $3 THEN reserva.origem END AS origem,
       CASE WHEN $3 THEN reserva.requested_at END AS "solicitadaEm",
       CASE WHEN $3 THEN reserva.approved_at END AS "entradaEm"
     FROM vagas
     LEFT JOIN LATERAL (
       SELECT id, usuario_uid, placa, status, origem, requested_at, approved_at
       FROM reservas_veiculos r
       WHERE r.vaga_id = vagas.id AND r.status IN ('PENDENTE', 'APROVADA')
       LIMIT 1
     ) reserva ON true
     WHERE vagas."estacionamentoId" = $1
     ORDER BY vagas.setor, vagas.linha NULLS LAST, vagas.coluna, vagas.numero`,
    [estacionamentoId, req.user.uid, gerencia]
  );
  res.json(resultado.rows);
});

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
app.get('/vagas/estacionamento/:estacionamentoId/resumo', async (req, res) => {
  const estacionamentoId = Number(req.params.estacionamentoId);
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1) {
    return res.status(400).json({ mensagem: 'ID de estacionamento inválido' });
  }
  const resultado = await pool.query(
    `SELECT COUNT(*)::integer AS total,
       COUNT(*) FILTER (WHERE status = 'LIVRE')::integer AS livres,
       COUNT(*) FILTER (WHERE status = 'OCUPADA')::integer AS ocupadas,
       COUNT(*) FILTER (WHERE status = 'PENDENTE')::integer AS pendentes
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
app.get('/vagas/estacionamento/:estacionamentoId/resumo-setores', async (req, res) => {
  const estacionamentoId = Number(req.params.estacionamentoId);
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1) {
    return res.status(400).json({ mensagem: 'ID de estacionamento inválido' });
  }
  const resultado = await pool.query(
    `SELECT setor, COUNT(*)::integer AS total,
       COUNT(*) FILTER (WHERE status = 'LIVRE')::integer AS livres,
       COUNT(*) FILTER (WHERE status = 'OCUPADA')::integer AS ocupadas,
       COUNT(*) FILTER (WHERE status = 'PENDENTE')::integer AS pendentes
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
      vaga_id INTEGER NOT NULL,
      numero_vaga TEXT NOT NULL,
      setor TEXT NOT NULL,
      usuario_uid TEXT NOT NULL,
      placa TEXT NOT NULL,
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
          FOREIGN KEY (vaga_id) REFERENCES vagas(id) ON DELETE RESTRICT;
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
