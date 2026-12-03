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
const { estimateFloor } = require('../shared/capacity');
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
app.get('/estacionamentos', async (req, res) => {
  const resultado = await pool.query(
    `SELECT id, nome, endereco, cidade,
       ($1::boolean OR "ownerUid" = $2) AS administravel
     FROM estacionamentos ORDER BY id`,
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
    `SELECT id, nome, endereco, cidade,
       ($2::boolean OR "ownerUid" = $3) AS administravel
     FROM estacionamentos WHERE id = $1`,
    [id, Boolean(req.user.admin), req.user.uid]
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
    `SELECT id, nome, largura, comprimento, "larguraVaga",
       "comprimentoVaga", "percentualCirculacao", capacidade
     FROM andares_estacionamento
     WHERE "estacionamentoId" = $1 ORDER BY id`,
    [id]
  );
  res.json(resultado.rows);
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
 *               andares:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [nome, largura, comprimento]
 *                   properties:
 *                     nome: { type: string, example: Térreo }
 *                     largura: { type: number, example: 25 }
 *                     comprimento: { type: number, example: 30 }
 *                     larguraVaga: { type: number, example: 2.5 }
 *                     comprimentoVaga: { type: number, example: 5 }
 *                     percentualCirculacao: { type: number, example: 35 }
 *     responses:
 *       201:
 *         description: Estacionamento cadastrado com sucesso
 */
app.post('/estacionamentos', requireParkingManager, async (req, res) => {
  const { nome, endereco, cidade, andares } = req.body || {};
  if (![nome, endereco, cidade].every(value =>
    typeof value === 'string' && value.trim()
  ) || !Array.isArray(andares) || andares.length < 1 || andares.length > 20) {
    return res.status(400).json({
      mensagem: 'nome, endereco, cidade e de 1 a 20 andares são obrigatórios'
    });
  }

  let andaresCalculados;
  try {
    andaresCalculados = andares.map(estimateFloor);
    if (new Set(andaresCalculados.map(andar => andar.nome.toLocaleLowerCase('pt-BR'))).size !==
        andaresCalculados.length) {
      return res.status(400).json({ mensagem: 'Os nomes dos andares devem ser únicos' });
    }
  } catch (erro) {
    return res.status(400).json({ mensagem: erro.message });
  }

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await cliente.query(
      `INSERT INTO estacionamentos (nome, endereco, cidade, "ownerUid")
       VALUES ($1, $2, $3, $4)
       RETURNING id, nome, endereco, cidade`,
      [nome.trim(), endereco.trim(), cidade.trim(), req.user.uid]
    );
    const estacionamento = resultado.rows[0];
    let totalVagas = 0;
    for (const andar of andaresCalculados) {
      await cliente.query(
        `INSERT INTO andares_estacionamento
          ("estacionamentoId", nome, largura, comprimento, "larguraVaga",
           "comprimentoVaga", "percentualCirculacao", capacidade)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          estacionamento.id,
          andar.nome,
          andar.largura,
          andar.comprimento,
          andar.larguraVaga,
          andar.comprimentoVaga,
          andar.percentualCirculacao,
          andar.capacidade
        ]
      );
      if (andar.vagas.length === 0) continue;

      const parametros = [];
      const valores = andar.vagas.map(vaga => {
        const inicio = parametros.length;
        parametros.push(estacionamento.id, vaga.setor, vaga.numero, 'LIVRE');
        return `($${inicio + 1}, $${inicio + 2}, $${inicio + 3}, $${inicio + 4})`;
      });
      await cliente.query(
        `INSERT INTO vagas ("estacionamentoId", setor, numero, status)
         VALUES ${valores.join(', ')}`,
        parametros
      );
      totalVagas += andar.capacidade;
    }
    await cliente.query('COMMIT');
    res.status(201).json({ ...estacionamento, andares: andaresCalculados.map(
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
app.delete('/estacionamentos/:id', requireParkingManager, requireParkingOwnership, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  const historico = await pool.query(
    'SELECT 1 FROM reservas_veiculos WHERE estacionamento_id = $1 LIMIT 1',
    [id]
  );
  if (historico.rowCount > 0) {
    return res.status(409).json({
      mensagem: 'O estacionamento possui histórico de veículos e não pode ser excluído'
    });
  }
  try {
    const respostaVagas = await fetch(
      `${VAGAS_SERVICE_URL}/vagas/estacionamento/${id}`,
      { headers: { Authorization: req.get('authorization') } }
    );
    if (!respostaVagas.ok) {
      throw new Error(`Vagas service retornou HTTP ${respostaVagas.status}`);
    }
    const vagas = await respostaVagas.json();
    if (vagas.length > 0) {
      return res.status(409).json({
        mensagem: 'Remova as vagas deste estacionamento antes de excluí-lo'
      });
    }
  } catch (erro) {
    console.error('Falha ao validar vagas antes de excluir estacionamento:', erro);
    return res.status(503).json({
      mensagem: 'Não foi possível validar as vagas deste estacionamento'
    });
  }

  let resultado;
  try {
    resultado = await pool.query(
      'DELETE FROM estacionamentos WHERE id = $1',
      [id]
    );
  } catch (erro) {
    if (erro.code === '23503') {
      return res.status(409).json({
        mensagem: 'O estacionamento possui vagas ou histórico de veículos'
      });
    }
    throw erro;
  }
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

async function initDatabase() {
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
  await pool.query(`
    CREATE TABLE IF NOT EXISTS andares_estacionamento (
      id SERIAL PRIMARY KEY,
      "estacionamentoId" INTEGER NOT NULL REFERENCES estacionamentos(id) ON DELETE CASCADE,
      nome TEXT NOT NULL,
      largura NUMERIC NOT NULL CHECK (largura > 0),
      comprimento NUMERIC NOT NULL CHECK (comprimento > 0),
      "larguraVaga" NUMERIC NOT NULL CHECK ("larguraVaga" > 0),
      "comprimentoVaga" NUMERIC NOT NULL CHECK ("comprimentoVaga" > 0),
      "percentualCirculacao" NUMERIC NOT NULL
        CHECK ("percentualCirculacao" BETWEEN 0 AND 70),
      capacidade INTEGER NOT NULL CHECK (capacidade >= 0),
      UNIQUE ("estacionamentoId", nome)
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
