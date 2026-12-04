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
