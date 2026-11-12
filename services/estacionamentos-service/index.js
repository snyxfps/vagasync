const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');
const { initializeFirebaseAuth, requireAuth } = require('../shared/auth');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const PORT = process.env.PORT || 3001;
const VAGAS_SERVICE_URL =
  process.env.VAGAS_SERVICE_URL || 'http://vagas:3002';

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
      title: 'VagaSync - Estacionamentos API',
      version: '1.0.0',
      description: 'API responsável pelo gerenciamento dos estacionamentos do VagaSync'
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
app.get('/estacionamentos', async (req, res) => {
  const resultado = await pool.query(
    'SELECT id, nome, endereco, cidade FROM estacionamentos ORDER BY id'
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
    'SELECT id, nome, endereco, cidade FROM estacionamentos WHERE id = $1',
    [id]
  );

  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
  }

  res.json(resultado.rows[0]);
});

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
 *     responses:
 *       201:
 *         description: Estacionamento cadastrado com sucesso
 */
app.post('/estacionamentos', async (req, res) => {
  const { nome, endereco, cidade } = req.body || {};
  if (![nome, endereco, cidade].every(value =>
    typeof value === 'string' && value.trim()
  )) {
    return res.status(400).json({
      mensagem: 'nome, endereco e cidade são obrigatórios'
    });
  }

  const resultado = await pool.query(
    `INSERT INTO estacionamentos (nome, endereco, cidade)
     VALUES ($1, $2, $3)
     RETURNING id, nome, endereco, cidade`,
    [nome.trim(), endereco.trim(), cidade.trim()]
  );
  res.status(201).json(resultado.rows[0]);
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
app.put('/estacionamentos/:id', async (req, res) => {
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
 *       404:
 *         description: Estacionamento não encontrado
 */
app.delete('/estacionamentos/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const resultado = await pool.query(
    'DELETE FROM estacionamentos WHERE id = $1',
    [id]
  );
  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
  }
  res.status(204).send();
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

async function start() {
  await initializeFirebaseAuth();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS estacionamentos (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      endereco TEXT NOT NULL,
      cidade TEXT NOT NULL
    )
  `);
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
  app.listen(PORT, () => {
    console.log(`Estacionamentos Service rodando na porta ${PORT}`);
  });
}

start().catch(erro => {
  console.error('Não foi possível iniciar o serviço de estacionamentos:', erro);
  process.exitCode = 1;
});
