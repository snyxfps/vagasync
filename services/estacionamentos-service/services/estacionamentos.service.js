const { buildFloorLayout } = require('../../shared/capacity');

const pool = require('../database/pool');
const repository = require('../repositories/estacionamentos.repository');
const { consultarDisponibilidade } = require('../clients/vagas.client');

const { validarResponsavel } = require('./usuarios.service');

function comAdministravel(linha) {
  return { ...linha, administravel: linha.papel === 'ADMIN' || linha.papel === 'PROPRIETARIO' };
}

async function listar(entrada) {
  const resultado = await repository.listarConsulta1([Boolean(entrada.user.admin), entrada.user.uid, entrada.user.perfil], pool);
  return { status: 200, data: resultado.rows.map(comAdministravel) };

}

async function buscar(entrada) {
  const resultado = await repository.buscarConsulta1([Boolean(entrada.user.admin), entrada.user.uid, entrada.user.perfil, entrada.estacionamentoId], pool);

  if (resultado.rowCount === 0) {
    return { status: 404, data: { mensagem: 'Estacionamento não encontrado' } };
  }

  return { status: 200, data: comAdministravel(resultado.rows[0]) };

}

async function criar(entrada) {
  const { nome, endereco, cidade, andares, responsavelUid = null } = entrada.body || {};
  if (![nome, endereco, cidade].every(value =>
    typeof value === 'string' && value.trim()
  ) || !Array.isArray(andares) || andares.length < 1 || andares.length > 20) {
    return { status: 400, data: {
      mensagem: 'nome, endereco, cidade e de 1 a 20 andares são obrigatórios'
    } };
  }

  let andaresMapeados;
  try {
    andaresMapeados = andares.map(buildFloorLayout);
    if (new Set(andaresMapeados.map(andar => andar.nome.toLocaleLowerCase('pt-BR'))).size !==
        andaresMapeados.length) {
      return { status: 400, data: { mensagem: 'Os nomes dos andares devem ser únicos' } };
    }
  } catch (erro) {
    return { status: 400, data: { mensagem: erro.message } };
  }

  const erroResponsavel = await validarResponsavel(responsavelUid);
  if (erroResponsavel) {
    return { status: erroResponsavel.status, data: { mensagem: erroResponsavel.mensagem } };
  }

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await repository.criarInserirEstacionamentos([nome.trim(), endereco.trim(), cidade.trim(), responsavelUid], cliente);
    const estacionamento = resultado.rows[0];
    let totalVagas = 0;
    for (const andar of andaresMapeados) {
      await repository.criarInserirAndaresEstacionamento([estacionamento.id, andar.nome, andar.linhas, andar.colunas, andar.capacidade], cliente);

      const parametros = [];
      const valores = andar.vagas.map(vaga => {
        const inicio = parametros.length;
        parametros.push(
          estacionamento.id, vaga.setor, vaga.numero, 'LIVRE', vaga.linha, vaga.coluna
        );
        return `($${inicio + 1}, $${inicio + 2}, $${inicio + 3}, $${inicio + 4}, ` +
          `$${inicio + 5}, $${inicio + 6})`;
      });
      await repository.criarInserirVagas(parametros, cliente, valores);
      totalVagas += andar.capacidade;
    }
    await cliente.query('COMMIT');
    return { status: 201, data: { ...estacionamento, andares: andaresMapeados.map(
      ({ vagas, ...andar }) => andar
    ), totalVagas } };
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }

}

async function atualizar(entrada) {
  const id = Number(entrada.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return { status: 400, data: { mensagem: 'ID inválido' } };
  }
  const { nome, endereco, cidade } = entrada.body || {};
  if (![nome, endereco, cidade].every(value =>
    typeof value === 'string' && value.trim()
  )) {
    return { status: 400, data: {
      mensagem: 'nome, endereco e cidade são obrigatórios'
    } };
  }

  const resultado = await repository.atualizarAtualizarEstacionamentos([nome.trim(), endereco.trim(), cidade.trim(), id], pool);
  if (resultado.rowCount === 0) {
    return { status: 404, data: { mensagem: 'Estacionamento não encontrado' } };
  }
  return { status: 200, data: resultado.rows[0] };

}

async function excluir(entrada) {
  const id = Number(entrada.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return { status: 400, data: { mensagem: 'ID inválido' } };
  }
  // Sem histórico de veículos, o estacionamento é removido junto com as vagas
  // e os andares (o mapa pode ter centenas de vagas). Com histórico, não.
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const estacionamento = await repository.excluirConsultarEstacionamentos([id], cliente);
    if (estacionamento.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return { status: 404, data: { mensagem: 'Estacionamento não encontrado' } };
    }
    const historico = await repository.excluirConsultarReservasVeiculos([id], cliente);
    if (historico.rowCount > 0) {
      await cliente.query('ROLLBACK');
      return { status: 409, data: {
        mensagem: 'O estacionamento possui histórico de veículos e não pode ser excluído'
      } };
    }
    await repository.excluirRemoverVagas([id], cliente);
    await repository.excluirRemoverEstacionamentos([id], cliente);
    await cliente.query('COMMIT');
  } catch (erro) {
    await cliente.query('ROLLBACK');
    if (erro.code === '23503') {
      return { status: 409, data: {
        mensagem: 'O estacionamento possui histórico de veículos e não pode ser excluído'
      } };
    }
    throw erro;
  } finally {
    cliente.release();
  }
  return { status: 204, data: undefined };

}

async function definirResponsavel(entrada) {
  const id = Number(entrada.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return { status: 400, data: { mensagem: 'ID inválido' } };
  }
  if (!entrada.body || !('responsavelUid' in entrada.body)) {
    return { status: 400, data: { mensagem: 'responsavelUid é obrigatório (use null para remover)' } };
  }
  const { responsavelUid } = entrada.body;
  const erroResponsavel = await validarResponsavel(responsavelUid);
  if (erroResponsavel) {
    return { status: erroResponsavel.status, data: { mensagem: erroResponsavel.mensagem } };
  }

  const resultado = await repository.definirResponsavelAtualizarEstacionamentos([responsavelUid, id], pool);
  if (resultado.rowCount === 0) {
    return { status: 404, data: { mensagem: 'Estacionamento não encontrado' } };
  }
  return { status: 200, data: resultado.rows[0] };

}

async function indicadores(entrada) {
  const id = entrada.estacionamentoId;
  const resultado = await repository.indicadoresConsultarVagas([id], pool);
  const indicadores = resultado.rows[0];
  indicadores.ocupacaoPercentual = indicadores.totalVagas > 0
    ? Math.round((indicadores.ocupadas / indicadores.totalVagas) * 100)
    : 0;
  return { status: 200, data: { estacionamentoId: id, ...indicadores } };

}

async function disponibilidade(entrada) {
  const id = entrada.estacionamentoId;
  const resultado = await repository.disponibilidadeConsultarEstacionamentos([id], pool);
  if (resultado.rowCount === 0) {
    return { status: 404, data: { mensagem: 'Estacionamento não encontrado' } };
  }

  try {
    const disponibilidade = await consultarDisponibilidade(id, entrada.authorization);
    return { status: 200, data: {
      estacionamento: resultado.rows[0],
      disponibilidade
    } };
  } catch (erro) {
    console.error('Falha ao consultar disponibilidade de vagas:', erro);
    return { status: 503, data: {
      mensagem: 'Serviço de vagas temporariamente indisponível'
    } };
  }

}

module.exports = { comAdministravel, listar, buscar, criar, atualizar, excluir, definirResponsavel, indicadores, disponibilidade };
