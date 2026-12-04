

const pool = require('../database/pool');
const repository = require('../repositories/vagas.repository');
async function usuarioAdministraEstacionamento(uid, estacionamentoId) {
  const resultado = await repository.acessoConsultarEstacionamentos([estacionamentoId, uid], pool);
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
      const vaga = await repository.acessoConsultarVagas([req.params.id], pool);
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

async function estacionamentoDaVaga(req, res) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ mensagem: 'ID inválido' });
    return;
  }
  const vaga = await repository.acessoConsultarVagas2([id], pool);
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
  const registro = await repository.acessoConsultarReservasVeiculos([id], pool);
  if (registro.rowCount === 0) {
    res.status(404).json({ mensagem: 'Registro não encontrado' });
    return;
  }
  return registro.rows[0].estacionamento_id;
}
const estacionamentoDaRota = req => Number(req.params.estacionamentoId);

module.exports = { usuarioAdministraEstacionamento, requireVagaManager, estacionamentoDaVaga, estacionamentoDoRegistro, estacionamentoDaRota };
