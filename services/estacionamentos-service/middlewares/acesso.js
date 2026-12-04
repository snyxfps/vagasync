const { exigirPapel, GESTAO, OPERACAO } = require('../../shared/acesso');

const pool = require('../database/pool');
const repository = require('../repositories/estacionamentos.repository');
async function requireParkingOwnership(req, res, next) {
  if (req.user.admin) return next();
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ mensagem: 'ID inválido' });
  }
  try {
    const estacionamento = await repository.acessoConsultarEstacionamentos([id, req.user.uid], pool);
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
const porIdDaRota = req => Number(req.params.id);
const exigirOperacao = exigirPapel(pool, porIdDaRota, OPERACAO);
const exigirGestao = exigirPapel(pool, porIdDaRota, GESTAO);

module.exports = { requireParkingOwnership, porIdDaRota, exigirOperacao, exigirGestao };
