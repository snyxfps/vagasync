const { buildFloorLayout } = require('../../shared/capacity');

const pool = require('../database/pool');
const repository = require('../repositories/estacionamentos.repository');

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

async function listarAndares(entrada) {
  const id = entrada.estacionamentoId;
  const [andares, vagas] = await Promise.all([
    repository.listarAndaresConsultarAndaresEstacionamento([id], pool),
    repository.listarAndaresConsultarVagas([id], pool)
  ]);
  return { status: 200, data: andares.rows.map(andar => ({ ...andar, mapa: mapaDoAndar(andar, vagas.rows) })) };

}

async function editarAndares(entrada) {
  const id = entrada.estacionamentoId;
  const andares = entrada.body?.andares;
  if (!Array.isArray(andares) || andares.length < 1 || andares.length > 20) {
    return { status: 400, data: { mensagem: 'Informe de 1 a 20 andares' } };
  }
  let novos;
  try {
    novos = andares.map(andar => ({ ...buildFloorLayout(andar), id: andar.id ?? null }));
  } catch (erro) {
    return { status: 400, data: { mensagem: erro.message } };
  }
  if (new Set(novos.map(a => a.nome.toLocaleLowerCase('pt-BR'))).size !== novos.length) {
    return { status: 400, data: { mensagem: 'Os nomes dos andares devem ser únicos' } };
  }

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const existe = await repository.editarAndaresConsultarEstacionamentos([id], cliente);
    if (existe.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return { status: 404, data: { mensagem: 'Estacionamento não encontrado' } };
    }
    const atuais = (await repository.editarAndaresConsultarAndaresEstacionamento([id], cliente)).rows;
    const atuaisPorId = new Map(atuais.map(a => [a.id, a]));
    if (novos.some(a => a.id !== null && !atuaisPorId.has(a.id))) {
      await cliente.query('ROLLBACK');
      return { status: 400, data: { mensagem: 'Andar informado não pertence a este estacionamento' } };
    }
    const vagas = (await repository.editarAndaresConsultarVagas([id], cliente)).rows;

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
      return { status: 409, data: {
        mensagem: 'Libere antes as vagas ocupadas que seriam apagadas: ' +
          ocupadas.map(v => `${v.numero} (${v.setor})`).join(', ')
      } };
    }
    if (remover.length > 0) {
      await repository.editarAndaresRemoverVagas([remover.map(v => v.id)], cliente);
    }

    const idsMantidos = new Set(novos.filter(a => a.id).map(a => a.id));
    const andaresRemovidos = atuais.filter(a => !idsMantidos.has(a.id)).map(a => a.id);
    if (andaresRemovidos.length > 0) {
      await repository.editarAndaresRemoverAndaresEstacionamento([andaresRemovidos], cliente);
    }
    // Nomes temporários evitam conflito de nome único ao trocar nomes entre andares.
    await repository.editarAndaresAtualizarAndaresEstacionamento([id], cliente);

    let totalVagas = 0;
    for (const andar of novos) {
      if (andar.id) {
        const nomeAtual = atuaisPorId.get(andar.id).nome;
        await repository.editarAndaresAtualizarAndaresEstacionamento2([andar.nome, andar.linhas, andar.colunas, andar.capacidade, andar.id], cliente);
        if (nomeAtual !== andar.nome) {
          await repository.editarAndaresAtualizarVagas([`~${andar.id}`, id, nomeAtual, remover.map(v => v.id)], cliente);
        }
      } else {
        const inserido = await repository.editarAndaresInserirAndaresEstacionamento([id, andar.nome, andar.linhas, andar.colunas, andar.capacidade], cliente);
        andar.id = inserido.rows[0].id;
      }
      totalVagas += andar.capacidade;
    }
    // Aplica os nomes definitivos aos setores renomeados.
    for (const andar of novos) {
      await repository.editarAndaresAtualizarVagas2([andar.nome, id, `~${andar.id}`], cliente);
    }

    // Insere as posições novas como vagas livres.
    const restantes = (await repository.editarAndaresConsultarVagas2([id], cliente)).rows;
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
      await repository.editarAndaresInserirVagas(parametros, cliente, valores);
    }
    await cliente.query('COMMIT');
    return { status: 200, data: {
      estacionamentoId: id,
      andares: novos.map(({ vagas: _vagas, ...andar }) => andar),
      totalVagas,
      vagasRemovidas: remover.length,
      vagasCriadas: valores.length
    } };
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }

}

module.exports = { mapaDoAndar, listarAndares, editarAndares };
