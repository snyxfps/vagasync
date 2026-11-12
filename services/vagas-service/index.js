const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');
const { initializeFirebaseAuth, requireAuth } = require('../shared/auth');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const PORT = process.env.PORT || 3002;
const statusValido = status => status === 'LIVRE' || status === 'OCUPADA';

app.use(cors());
app.use(express.json());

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
  apis: ['./index.js']
};

app.use(
  '/api-docs',
  swaggerUi.serve,
  swaggerUi.setup(swaggerJsdoc(swaggerOptions))
);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.use(requireAuth);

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
    `SELECT id, "estacionamentoId", setor, numero, status
     FROM vagas ORDER BY id`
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
    `SELECT id, "estacionamentoId", setor, numero, status
     FROM vagas WHERE id = $1`,
    [id]
  );
  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Vaga não encontrada' });
  }
  res.json(resultado.rows[0]);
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
app.post('/vagas', async (req, res) => {
  const { estacionamentoId, setor, numero, status } = req.body || {};
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1 ||
      typeof setor !== 'string' || !setor.trim() ||
      typeof numero !== 'string' || !numero.trim() ||
      !statusValido(status)) {
    return res.status(400).json({
      mensagem: 'estacionamentoId, setor, numero e status válidos são obrigatórios'
    });
  }

  const resultado = await pool.query(
    `INSERT INTO vagas ("estacionamentoId", setor, numero, status)
     VALUES ($1, $2, $3, $4)
     RETURNING id, "estacionamentoId", setor, numero, status`,
    [estacionamentoId, setor.trim(), numero.trim(), status]
  );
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
 *     responses:
 *       200:
 *         description: Vaga atualizada com sucesso
 *       404:
 *         description: Vaga não encontrada
 */
app.put('/vagas/:id', async (req, res) => {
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

  const resultado = await pool.query(
    `UPDATE vagas
     SET "estacionamentoId" = $1, setor = $2, numero = $3, status = $4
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
 *       404:
 *         description: Vaga não encontrada
 */
app.delete('/vagas/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const resultado = await pool.query(
    'DELETE FROM vagas WHERE id = $1',
    [id]
  );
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
  const resultado = await pool.query(
    `SELECT id, "estacionamentoId", setor, numero, status
     FROM vagas WHERE "estacionamentoId" = $1 ORDER BY id`,
    [estacionamentoId]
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
app.put('/vagas/:id/status', async (req, res) => {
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
  const resultado = await pool.query(
    `UPDATE vagas SET status = $1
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
       COUNT(*) FILTER (WHERE status = 'OCUPADA')::integer AS ocupadas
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
       COUNT(*) FILTER (WHERE status = 'OCUPADA')::integer AS ocupadas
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

async function start() {
  await initializeFirebaseAuth();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS vagas (
      id SERIAL PRIMARY KEY,
      "estacionamentoId" INTEGER NOT NULL,
      setor TEXT NOT NULL,
      numero TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('LIVRE', 'OCUPADA'))
    )
  `);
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
  app.listen(PORT, () => {
    console.log(`Vagas Service rodando na porta ${PORT}`);
  });
}

start().catch(erro => {
  console.error('Não foi possível iniciar o serviço de vagas:', erro);
  process.exitCode = 1;
});
