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
  requireParkingManager,
  verificarToken
} = require('../shared/auth');
const { buildFloorLayout } = require('../shared/capacity');
const { runSeedOnce } = require('../shared/seeds');
const {
  ensureUsersTable,
  createProfileLoader
} = require('../shared/perfis');
const { exigirPapel, GESTAO, OPERACAO } = require('../shared/acesso');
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
// Cada usuário vê só os estacionamentos em que tem papel: o admin vê todos,
// o proprietário os seus e o operador aqueles em que foi vinculado.
// O responsável (proprietário) só é exposto para o administrador.
const CONSULTA_ESTACIONAMENTOS = `
  SELECT * FROM (
    SELECT e.id, e.nome, e.endereco, e.cidade,
      CASE
        WHEN $1::boolean THEN 'ADMIN'
        WHEN e."ownerUid" = $2 AND $3 = 'EMPRESARIO' THEN 'PROPRIETARIO'
        WHEN $3 = 'OPERADOR' AND EXISTS (
          SELECT 1 FROM operadores_estacionamento o
          WHERE o.estacionamento_id = e.id AND o.uid = $2
        ) THEN 'OPERADOR'
      END AS papel,
      CASE WHEN $1::boolean THEN e."ownerUid" END AS "responsavelUid",
      CASE WHEN $1::boolean THEN u.email END AS "responsavelEmail"
    FROM estacionamentos e
    LEFT JOIN usuarios u ON u.uid = e."ownerUid"
  ) visiveis
  WHERE papel IS NOT NULL`;

function comAdministravel(linha) {
  return { ...linha, administravel: linha.papel === 'ADMIN' || linha.papel === 'PROPRIETARIO' };
}

app.get('/estacionamentos', async (req, res) => {
  const resultado = await pool.query(
    `${CONSULTA_ESTACIONAMENTOS} ORDER BY id`,
    [Boolean(req.user.admin), req.user.uid, req.user.perfil]
  );
  res.json(resultado.rows.map(comAdministravel));
});

const porIdDaRota = req => Number(req.params.id);
const exigirOperacao = exigirPapel(pool, porIdDaRota, OPERACAO);
const exigirGestao = exigirPapel(pool, porIdDaRota, GESTAO);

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
app.get('/estacionamentos/:id', exigirOperacao, async (req, res) => {
  const resultado = await pool.query(
    `${CONSULTA_ESTACIONAMENTOS} AND id = $4`,
    [Boolean(req.user.admin), req.user.uid, req.user.perfil, req.estacionamentoId]
  );

  if (resultado.rowCount === 0) {
    return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
  }

  res.json(comAdministravel(resultado.rows[0]));
});

// Monta o mapa (true = vaga) de um andar a partir das posições das vagas.
function mapaDoAndar(andar, vagas) {
  if (!andar.linhas || !andar.colunas) return null;
  const mapa = Array.from({ length: andar.linhas }, () => Array(andar.colunas).fill(false));
  vagas
    .filter(vaga => vaga.setor === andar.nome && vaga.linha && vaga.coluna)
    .forEach(vaga => {
      if (vaga.linha <= andar.linhas && vaga.coluna <= andar.colunas) {
        mapa[vaga.linha - 1][vaga.coluna - 1] = true;
      }
    });
  return mapa;
}

/**
 * @swagger
 * /estacionamentos/{id}/andares:
 *   get:
 *     summary: Lista os andares e o mapa atual de vagas (operador, proprietário ou admin)
 *     description: >
 *       Cada andar traz a grade (linhas = vagas na vertical, colunas = vagas na
 *       horizontal), o total de vagas e o "mapa": uma lista por fileira, com
 *       true onde existe vaga e false onde não existe. Andares do modelo antigo,
 *       sem grade, vêm com mapa null.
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
 *         description: Andares do estacionamento
 *         content:
 *           application/json:
 *             example:
 *               - id: 1
 *                 nome: Térreo
 *                 linhas: 2
 *                 colunas: 3
 *                 capacidade: 5
 *                 mapa: [[true, true, false], [true, true, true]]
 *       403:
 *         description: Sem acesso a este estacionamento
 */
app.get('/estacionamentos/:id/andares', exigirOperacao, async (req, res) => {
  const id = req.estacionamentoId;
  const [andares, vagas] = await Promise.all([
    pool.query(
      `SELECT id, nome, linhas, colunas, capacidade
       FROM andares_estacionamento
       WHERE "estacionamentoId" = $1 ORDER BY id`,
      [id]
    ),
    pool.query(
      'SELECT setor, linha, coluna FROM vagas WHERE "estacionamentoId" = $1',
      [id]
    )
  ]);
  res.json(andares.rows.map(andar => ({ ...andar, mapa: mapaDoAndar(andar, vagas.rows) })));
});

/**
 * @swagger
 * /estacionamentos/{id}/andares:
 *   put:
 *     summary: Redesenha os andares e o mapa de vagas (proprietário ou admin)
 *     description: >
 *       Recebe a lista completa de andares (com "id" para os que já existem).
 *       Posições novas viram vagas livres; posições apagadas removem a vaga,
 *       mantendo o histórico. Vagas ocupadas não podem ser apagadas (409).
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
 *             required: [andares]
 *             properties:
 *               andares:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     id: { type: integer, description: Andar existente (omitir para um novo) }
 *                     nome: { type: string }
 *                     linhas: { type: integer }
 *                     colunas: { type: integer }
 *                     mapa: { type: array, items: { type: array, items: { type: boolean } } }
 *     responses:
 *       200:
 *         description: Mapa atualizado
 *       409:
 *         description: Há vagas ocupadas nas posições apagadas
 */
app.put('/estacionamentos/:id/andares', exigirGestao, async (req, res) => {
  const id = req.estacionamentoId;
  const andares = req.body?.andares;
  if (!Array.isArray(andares) || andares.length < 1 || andares.length > 20) {
    return res.status(400).json({ mensagem: 'Informe de 1 a 20 andares' });
  }
  let novos;
  try {
    novos = andares.map(andar => ({ ...buildFloorLayout(andar), id: andar.id ?? null }));
  } catch (erro) {
    return res.status(400).json({ mensagem: erro.message });
  }
  if (new Set(novos.map(a => a.nome.toLocaleLowerCase('pt-BR'))).size !== novos.length) {
    return res.status(400).json({ mensagem: 'Os nomes dos andares devem ser únicos' });
  }

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const existe = await cliente.query(
      'SELECT id FROM estacionamentos WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (existe.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return res.status(404).json({ mensagem: 'Estacionamento não encontrado' });
    }
    const atuais = (await cliente.query(
      'SELECT id, nome FROM andares_estacionamento WHERE "estacionamentoId" = $1',
      [id]
    )).rows;
    const atuaisPorId = new Map(atuais.map(a => [a.id, a]));
    if (novos.some(a => a.id !== null && !atuaisPorId.has(a.id))) {
      await cliente.query('ROLLBACK');
      return res.status(400).json({ mensagem: 'Andar informado não pertence a este estacionamento' });
    }
    const vagas = (await cliente.query(
      `SELECT id, setor, numero, linha, coluna, status
       FROM vagas WHERE "estacionamentoId" = $1 FOR UPDATE`,
      [id]
    )).rows;

    // Vaga que continua: mesmo andar (pelo nome atual) e posição ainda marcada.
    const manter = new Set();
    for (const andar of novos) {
      const nomeAtual = andar.id ? atuaisPorId.get(andar.id).nome : null;
      const posicoes = new Set(andar.vagas.map(v => `${v.linha}-${v.coluna}`));
      vagas
        .filter(v => nomeAtual && v.setor === nomeAtual &&
          (!v.linha || posicoes.has(`${v.linha}-${v.coluna}`)))
        .forEach(v => manter.add(v.id));
    }
    const remover = vagas.filter(v => !manter.has(v.id));
    const ocupadas = remover.filter(v => v.status !== 'LIVRE');
    if (ocupadas.length > 0) {
      await cliente.query('ROLLBACK');
      return res.status(409).json({
        mensagem: 'Libere antes as vagas ocupadas que seriam apagadas: ' +
          ocupadas.map(v => `${v.numero} (${v.setor})`).join(', ')
      });
    }
    if (remover.length > 0) {
      await cliente.query('DELETE FROM vagas WHERE id = ANY($1::int[])', [remover.map(v => v.id)]);
    }

    const idsMantidos = new Set(novos.filter(a => a.id).map(a => a.id));
    const andaresRemovidos = atuais.filter(a => !idsMantidos.has(a.id)).map(a => a.id);
    if (andaresRemovidos.length > 0) {
      await cliente.query(
        'DELETE FROM andares_estacionamento WHERE id = ANY($1::int[])',
        [andaresRemovidos]
      );
    }
    // Nomes temporários evitam conflito de nome único ao trocar nomes entre andares.
    await cliente.query(
      `UPDATE andares_estacionamento SET nome = '~' || id
       WHERE "estacionamentoId" = $1`,
      [id]
    );

    let totalVagas = 0;
    for (const andar of novos) {
      if (andar.id) {
        const nomeAtual = atuaisPorId.get(andar.id).nome;
        await cliente.query(
          `UPDATE andares_estacionamento
           SET nome = $1, linhas = $2, colunas = $3, capacidade = $4
           WHERE id = $5`,
          [andar.nome, andar.linhas, andar.colunas, andar.capacidade, andar.id]
        );
        if (nomeAtual !== andar.nome) {
          await cliente.query(
            'UPDATE vagas SET setor = $1 WHERE "estacionamentoId" = $2 AND setor = $3 AND id <> ALL($4::int[])',
            [`~${andar.id}`, id, nomeAtual, remover.map(v => v.id)]
          );
        }
      } else {
        const inserido = await cliente.query(
          `INSERT INTO andares_estacionamento
            ("estacionamentoId", nome, linhas, colunas, capacidade)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [id, andar.nome, andar.linhas, andar.colunas, andar.capacidade]
        );
        andar.id = inserido.rows[0].id;
      }
      totalVagas += andar.capacidade;
    }
    // Aplica os nomes definitivos aos setores renomeados.
    for (const andar of novos) {
      await cliente.query(
        'UPDATE vagas SET setor = $1 WHERE "estacionamentoId" = $2 AND setor = $3',
        [andar.nome, id, `~${andar.id}`]
      );
    }

    // Insere as posições novas como vagas livres.
    const restantes = (await cliente.query(
      'SELECT setor, linha, coluna FROM vagas WHERE "estacionamentoId" = $1',
      [id]
    )).rows;
    const ocupadasPorPosicao = new Set(restantes.map(v => `${v.setor}|${v.linha}-${v.coluna}`));
    const parametros = [];
    const valores = [];
    for (const andar of novos) {
      for (const vaga of andar.vagas) {
        if (ocupadasPorPosicao.has(`${andar.nome}|${vaga.linha}-${vaga.coluna}`)) continue;
        const inicio = parametros.length;
        parametros.push(id, andar.nome, vaga.numero, 'LIVRE', vaga.linha, vaga.coluna);
        valores.push(`($${inicio + 1}, $${inicio + 2}, $${inicio + 3}, $${inicio + 4}, $${inicio + 5}, $${inicio + 6})`);
      }
    }
    if (valores.length > 0) {
      await cliente.query(
        `INSERT INTO vagas ("estacionamentoId", setor, numero, status, linha, coluna)
         VALUES ${valores.join(', ')}`,
        parametros
      );
    }
    await cliente.query('COMMIT');
    res.json({
      estacionamentoId: id,
      andares: novos.map(({ vagas: _vagas, ...andar }) => andar),
      totalVagas,
      vagasRemovidas: remover.length,
      vagasCriadas: valores.length
    });
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }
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
    `SELECT u.uid, u.email, u.nome, u.perfil, u.admin, u.criado_em AS "criadoEm",
       COALESCE((
         SELECT json_agg(json_build_object('id', e.id, 'nome', e.nome) ORDER BY e.id)
         FROM estacionamentos e WHERE e."ownerUid" = u.uid
       ), '[]') AS estacionamentos,
       COALESCE((
         SELECT json_agg(json_build_object('id', e.id, 'nome', e.nome) ORDER BY e.id)
         FROM operadores_estacionamento o
         JOIN estacionamentos e ON e.id = o.estacionamento_id
         WHERE o.uid = u.uid
       ), '[]') AS "operaEm"
     FROM usuarios u
     ORDER BY u.admin DESC,
       CASE u.perfil WHEN 'EMPRESARIO' THEN 0 WHEN 'OPERADOR' THEN 1 ELSE 2 END,
       u.email`
  );
  res.json(resultado.rows);
});

/**
 * @swagger
 * /usuarios/{uid}/perfil:
 *   put:
 *     summary: Torna o usuário proprietário (EMPRESARIO) ou remove o acesso (SEM_PERFIL) (admin)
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
 *               perfil: { type: string, enum: [SEM_PERFIL, EMPRESARIO] }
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
  // O admin define proprietários; operadores são criados pelo proprietário.
  if (!['SEM_PERFIL', 'EMPRESARIO'].includes(perfil)) {
    return res.status(400).json({ mensagem: 'perfil deve ser SEM_PERFIL ou EMPRESARIO' });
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
    if (perfil !== 'EMPRESARIO') {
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
    // Quem deixa de ser operador perde os vínculos com os estacionamentos.
    await cliente.query(
      'DELETE FROM operadores_estacionamento WHERE uid = $1',
      [req.params.uid]
    );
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
/**
 * @swagger
 * /estacionamentos/{id}/operadores:
 *   get:
 *     summary: Lista os operadores do estacionamento (proprietário ou admin)
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Operadores
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Lista de operadores
 */
app.get('/estacionamentos/:id/operadores', exigirGestao, async (req, res) => {
  const resultado = await pool.query(
    `SELECT u.uid, u.email, u.nome, o.criado_em AS "vinculadoEm"
     FROM operadores_estacionamento o
     JOIN usuarios u ON u.uid = o.uid
     WHERE o.estacionamento_id = $1
     ORDER BY u.nome, u.email`,
    [req.estacionamentoId]
  );
  res.json(resultado.rows);
});

/**
 * @swagger
 * /estacionamentos/{id}/operadores:
 *   post:
 *     summary: Vincula um operador ao estacionamento (proprietário ou admin)
 *     description: >
 *       O frontend cria a conta do operador no Firebase e envia o ID token
 *       dessa conta. A API valida o token, então só é possível vincular uma
 *       conta cujo login o proprietário conhece.
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Operadores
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
 *             required: [token, nome]
 *             properties:
 *               token: { type: string, description: ID token da conta do operador }
 *               nome: { type: string, example: João da Silva }
 *     responses:
 *       201:
 *         description: Operador vinculado
 *       400:
 *         description: Token ou nome inválido
 *       409:
 *         description: A conta é de um proprietário ou administrador
 */
app.post('/estacionamentos/:id/operadores', exigirGestao, async (req, res) => {
  const nome = typeof req.body?.nome === 'string' ? req.body.nome.trim() : '';
  if (!nome || nome.length > 80) {
    return res.status(400).json({ mensagem: 'Informe o nome do operador (até 80 caracteres)' });
  }
  const conta = await verificarToken(req.body?.token);
  if (!conta?.uid) {
    return res.status(400).json({ mensagem: 'Token da conta do operador inválido ou expirado' });
  }
  if (conta.admin) {
    return res.status(409).json({ mensagem: 'Esta conta é de um administrador' });
  }

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query(
      `INSERT INTO usuarios (uid, email, perfil) VALUES ($1, $2, 'SEM_PERFIL')
       ON CONFLICT (uid) DO NOTHING`,
      [conta.uid, conta.email || null]
    );
    const usuario = await cliente.query(
      'SELECT perfil FROM usuarios WHERE uid = $1 FOR UPDATE',
      [conta.uid]
    );
    if (usuario.rows[0].perfil === 'EMPRESARIO') {
      await cliente.query('ROLLBACK');
      return res.status(409).json({ mensagem: 'Esta conta é de um proprietário e não pode ser operador' });
    }
    await cliente.query(
      `UPDATE usuarios SET perfil = 'OPERADOR', nome = $2, email = COALESCE($3, email)
       WHERE uid = $1`,
      [conta.uid, nome, conta.email || null]
    );
    await cliente.query(
      `INSERT INTO operadores_estacionamento (estacionamento_id, uid)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [req.estacionamentoId, conta.uid]
    );
    await cliente.query('COMMIT');
    res.status(201).json({ uid: conta.uid, email: conta.email || null, nome });
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }
});

/**
 * @swagger
 * /estacionamentos/{id}/operadores/{uid}:
 *   delete:
 *     summary: Remove o operador do estacionamento (proprietário ou admin)
 *     security:
 *       - bearerAuth: []
 *     tags:
 *       - Operadores
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: path
 *         name: uid
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       204:
 *         description: Operador removido
 *       404:
 *         description: O operador não está vinculado a este estacionamento
 */
app.delete('/estacionamentos/:id/operadores/:uid', exigirGestao, async (req, res) => {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const removido = await cliente.query(
      'DELETE FROM operadores_estacionamento WHERE estacionamento_id = $1 AND uid = $2',
      [req.estacionamentoId, req.params.uid]
    );
    if (removido.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return res.status(404).json({ mensagem: 'Operador não vinculado a este estacionamento' });
    }
    // Sem nenhum outro estacionamento, a conta volta a ficar sem acesso.
    await cliente.query(
      `UPDATE usuarios SET perfil = 'SEM_PERFIL'
       WHERE uid = $1 AND perfil = 'OPERADOR' AND NOT EXISTS (
         SELECT 1 FROM operadores_estacionamento WHERE uid = $1
       )`,
      [req.params.uid]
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

/**
 * @swagger
 * /estacionamentos/{id}/indicadores:
 *   get:
 *     summary: Indicadores do estacionamento (proprietário ou admin)
 *     description: Ocupação atual, movimento do dia e tempo médio de permanência.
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
 *         description: Indicadores calculados
 */
app.get('/estacionamentos/:id/indicadores', exigirGestao, async (req, res) => {
  const id = req.estacionamentoId;
  const resultado = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM vagas WHERE "estacionamentoId" = $1) AS "totalVagas",
       (SELECT COUNT(*)::int FROM vagas
         WHERE "estacionamentoId" = $1 AND status <> 'LIVRE') AS ocupadas,
       (SELECT COUNT(*)::int FROM reservas_veiculos
         WHERE estacionamento_id = $1 AND approved_at >= date_trunc('day', NOW())) AS "entradasHoje",
       (SELECT COUNT(*)::int FROM reservas_veiculos
         WHERE estacionamento_id = $1 AND finished_at >= date_trunc('day', NOW())) AS "saidasHoje",
       (SELECT ROUND(AVG(duration_seconds))::int FROM reservas_veiculos
         WHERE estacionamento_id = $1 AND status = 'FINALIZADA'
           AND finished_at >= NOW() - INTERVAL '30 days') AS "permanenciaMediaSegundos",
       (SELECT COUNT(*)::int FROM operadores_estacionamento
         WHERE estacionamento_id = $1) AS operadores`,
    [id]
  );
  const indicadores = resultado.rows[0];
  indicadores.ocupacaoPercentual = indicadores.totalVagas > 0
    ? Math.round((indicadores.ocupadas / indicadores.totalVagas) * 100)
    : 0;
  res.json({ estacionamentoId: id, ...indicadores });
});

app.get('/estacionamentos/:id/disponibilidade', exigirOperacao, async (req, res) => {
  const id = req.estacionamentoId;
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
  // Operadores: contas criadas pelo proprietário para operar o estacionamento.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS operadores_estacionamento (
      estacionamento_id INTEGER NOT NULL REFERENCES estacionamentos(id) ON DELETE CASCADE,
      uid TEXT NOT NULL REFERENCES usuarios(uid) ON DELETE CASCADE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (estacionamento_id, uid)
    )
  `);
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
