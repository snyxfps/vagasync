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
