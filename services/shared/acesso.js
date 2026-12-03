// Papel do usuário em um estacionamento específico.
//
//   ADMIN        administrador geral: todos os estacionamentos;
//   PROPRIETARIO empresário responsável pelo estacionamento;
//   OPERADOR     operador vinculado ao estacionamento pelo proprietário;
//   null         sem acesso a esse estacionamento.

async function papelNoEstacionamento(pool, user, estacionamentoId) {
  if (user.admin) return 'ADMIN';
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1) return null;
  const resultado = await pool.query(
    `SELECT e."ownerUid" = $2 AS dono,
       EXISTS (
         SELECT 1 FROM operadores_estacionamento o
         WHERE o.estacionamento_id = e.id AND o.uid = $2
       ) AS operador
     FROM estacionamentos e WHERE e.id = $1`,
    [estacionamentoId, user.uid]
  );
  const linha = resultado.rows[0];
  if (!linha) return null;
  if (linha.dono && user.perfil === 'EMPRESARIO') return 'PROPRIETARIO';
  if (linha.operador && user.perfil === 'OPERADOR') return 'OPERADOR';
  return null;
}

const GESTAO = ['ADMIN', 'PROPRIETARIO'];
const OPERACAO = ['ADMIN', 'PROPRIETARIO', 'OPERADOR'];

// Cria um middleware que descobre o estacionamento da requisição
// (obterEstacionamentoId pode ser assíncrona e responder 404 sozinha) e
// exige um dos papéis permitidos. Guarda o papel em req.papel.
function exigirPapel(pool, obterEstacionamentoId, papeisPermitidos) {
  return async function verificarPapel(req, res, next) {
    try {
      const estacionamentoId = await obterEstacionamentoId(req, res);
      if (res.headersSent) return;
      if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1) {
        return res.status(400).json({ mensagem: 'ID de estacionamento inválido' });
      }
      const papel = await papelNoEstacionamento(pool, req.user, estacionamentoId);
      if (!papel || !papeisPermitidos.includes(papel)) {
        return res.status(403).json({
          mensagem: papel
            ? 'Seu perfil não permite esta ação neste estacionamento'
            : 'Você não tem acesso a este estacionamento'
        });
      }
      req.papel = papel;
      req.estacionamentoId = estacionamentoId;
      next();
    } catch (erro) {
      next(erro);
    }
  };
}

module.exports = { papelNoEstacionamento, exigirPapel, GESTAO, OPERACAO };
