

const pool = require('../database/pool');
const repository = require('../repositories/vagas.repository');
const statusValido = status => status === 'LIVRE' || status === 'OCUPADA';

async function listar(entrada) {
  const resultado = await repository.listarConsultarVagas([], pool);
  return { status: 200, data: resultado.rows };

}

async function buscar(entrada) {
  const resultado = await repository.buscarConsultarVagas([Number(entrada.params.id)], pool);
  return { status: 200, data: resultado.rows[0] };

}

async function registrarEntrada(entrada) {
  const id = Number(entrada.params.id);
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const vaga = await repository.registrarEntradaConsultarVagas([id], cliente);
    if (vaga.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return { status: 404, data: { mensagem: 'Vaga não encontrada' } };
    }
    if (vaga.rows[0].status !== 'LIVRE') {
      await cliente.query('ROLLBACK');
      return { status: 409, data: { mensagem: 'Vaga não está livre' } };
    }
    const resultado = await repository.registrarEntradaInserirReservasVeiculos([entrada.user.uid, id], cliente);
    await repository.registrarEntradaAtualizarVagas([id], cliente);
    await cliente.query('COMMIT');
    return { status: 201, data: resultado.rows[0] };
  } catch (erro) {
    await cliente.query('ROLLBACK');
    if (erro.code === '23505') {
      return { status: 409, data: { mensagem: 'Vaga não está livre' } };
    }
    throw erro;
  } finally {
    cliente.release();
  }

}

async function historico(entrada) {
    const resultado = await repository.historicoConsultarReservasVeiculos([entrada.estacionamentoId], pool);
    return { status: 200, data: resultado.rows };
  
}

async function registrarSaida(entrada) {
  const id = Number(entrada.params.id);
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await repository.registrarSaidaAtualizarReservasVeiculos([id, entrada.user.uid], cliente);
    if (resultado.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return { status: 409, data: {
        mensagem: 'Este veículo não está mais no estacionamento'
      } };
    }
    await repository.registrarSaidaAtualizarVagas([resultado.rows[0].vaga_id], cliente);
    await cliente.query('COMMIT');
    return { status: 200, data: resultado.rows[0] };
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }

}

async function criar(entrada) {
  const { estacionamentoId, setor, numero, status } = entrada.body || {};
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1 ||
      typeof setor !== 'string' || !setor.trim() ||
      typeof numero !== 'string' || !numero.trim() ||
      !statusValido(status)) {
    return { status: 400, data: {
      mensagem: 'estacionamentoId, setor, numero e status válidos são obrigatórios'
    } };
  }

  let resultado;
  try {
    resultado = await repository.criarInserirVagas([estacionamentoId, setor.trim(), numero.trim(), status], pool);
  } catch (erro) {
    // Chave estrangeira: o estacionamento informado não existe.
    if (erro.code === '23503') {
      return { status: 404, data: { mensagem: 'Estacionamento não encontrado' } };
    }
    throw erro;
  }
  return { status: 201, data: resultado.rows[0] };

}

async function atualizar(entrada) {
  const id = Number(entrada.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return { status: 400, data: { mensagem: 'ID inválido' } };
  }
  const { estacionamentoId, setor, numero, status } = entrada.body || {};
  if (!Number.isSafeInteger(estacionamentoId) || estacionamentoId < 1 ||
      typeof setor !== 'string' || !setor.trim() ||
      typeof numero !== 'string' || !numero.trim() ||
      !statusValido(status)) {
    return { status: 400, data: {
      mensagem: 'estacionamentoId, setor, numero e status válidos são obrigatórios'
    } };
  }

  const reservaAtiva = await repository.atualizarConsultarReservasVeiculos([id], pool);
  if (reservaAtiva.rowCount > 0) {
    return { status: 409, data: {
      mensagem: 'Não é possível editar uma vaga com solicitação ou sessão ativa'
    } };
  }

  const resultado = await repository.atualizarAtualizarVagas([estacionamentoId, setor.trim(), numero.trim(), status, id], pool);
  if (resultado.rowCount === 0) {
    return { status: 404, data: { mensagem: 'Vaga não encontrada' } };
  }
  return { status: 200, data: resultado.rows[0] };

}

async function excluir(entrada) {
  const id = Number(entrada.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return { status: 400, data: { mensagem: 'ID inválido' } };
  }
  const historico = await repository.excluirConsultarReservasVeiculos([id], pool);
  if (historico.rowCount > 0) {
    return { status: 409, data: {
      mensagem: 'A vaga possui histórico de veículos e não pode ser excluída'
    } };
  }
  let resultado;
  try {
    resultado = await repository.excluirRemoverVagas([id], pool);
  } catch (erro) {
    if (erro.code === '23503') {
      return { status: 409, data: {
        mensagem: 'A vaga possui histórico de veículos e não pode ser excluída'
      } };
    }
    throw erro;
  }
  if (resultado.rowCount === 0) {
    return { status: 404, data: { mensagem: 'Vaga não encontrada' } };
  }
  return { status: 204, data: undefined };

}

async function mapa(entrada) {
    // Mapa: cada vaga com a posição e, se ocupada, o veículo que está nela.
    const resultado = await repository.mapaConsultarVagas([entrada.estacionamentoId], pool);
    return { status: 200, data: resultado.rows };
  
}

async function alterarStatus(entrada) {
  const id = Number(entrada.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return { status: 400, data: { mensagem: 'ID inválido' } };
  }
  const { status } = entrada.body || {};
  if (!statusValido(status)) {
    return { status: 400, data: {
      mensagem: 'Status deve ser LIVRE ou OCUPADA'
    } };
  }
  const reservaAtiva = await repository.alterarStatusConsultarReservasVeiculos([id], pool);
  if (reservaAtiva.rowCount > 0) {
    return { status: 409, data: {
      mensagem: 'A vaga tem uma solicitação ou sessão ativa; gerencie-a pelo controle de veículos'
    } };
  }
  const resultado = await repository.alterarStatusAtualizarVagas([status, id], pool);
  if (resultado.rowCount === 0) {
    return { status: 404, data: { mensagem: 'Vaga não encontrada' } };
  }
  return { status: 200, data: resultado.rows[0] };

}

async function resumo(entrada) {
  const estacionamentoId = entrada.estacionamentoId;
  const resultado = await repository.resumoConsultarVagas([estacionamentoId], pool);
  return { status: 200, data: { estacionamentoId, ...resultado.rows[0] } };

}

async function resumoSetores(entrada) {
  const estacionamentoId = entrada.estacionamentoId;
  const resultado = await repository.resumoSetoresConsultarVagas([estacionamentoId], pool);
  return { status: 200, data: { estacionamentoId, setores: resultado.rows } };

}

module.exports = { listar, buscar, registrarEntrada, historico, registrarSaida, criar, atualizar, excluir, mapa, alterarStatus, resumo, resumoSetores };
