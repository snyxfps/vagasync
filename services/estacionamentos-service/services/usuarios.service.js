const { verificarToken } = require('../../shared/auth');

const pool = require('../database/pool');
const repository = require('../repositories/estacionamentos.repository');

async function validarResponsavel(uid, cliente = pool) {
  if (uid === null || uid === undefined) return null;
  if (typeof uid !== 'string' || !uid.trim()) {
    return { status: 400, mensagem: 'responsavelUid inválido' };
  }
  const usuario = await repository.validacaoConsultarUsuarios([uid], cliente);
  if (usuario.rowCount === 0) {
    return { status: 404, mensagem: 'Usuário responsável não encontrado' };
  }
  if (usuario.rows[0].perfil !== 'EMPRESARIO') {
    return { status: 400, mensagem: 'O responsável precisa ter o perfil de empresário' };
  }
  return null;
}

async function meuPerfil(entrada) {
  return { status: 200, data: {
    uid: entrada.user.uid,
    email: entrada.user.email || null,
    perfil: entrada.user.perfil,
    admin: entrada.user.admin === true
  } };

}

async function listarUsuarios(entrada) {
  const resultado = await repository.listarUsuariosConsultarEstacionamentos([], pool);
  return { status: 200, data: resultado.rows };

}

async function alterarPerfil(entrada) {
  const { perfil } = entrada.body || {};
  // O admin define proprietários; operadores são criados pelo proprietário.
  if (!['SEM_PERFIL', 'EMPRESARIO'].includes(perfil)) {
    return { status: 400, data: { mensagem: 'perfil deve ser SEM_PERFIL ou EMPRESARIO' } };
  }

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const usuario = await repository.alterarPerfilConsultarUsuarios([entrada.params.uid], cliente);
    if (usuario.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return { status: 404, data: { mensagem: 'Usuário não encontrado' } };
    }
    if (perfil !== 'EMPRESARIO') {
      const estacionamentos = await repository.alterarPerfilConsultarEstacionamentos([entrada.params.uid], cliente);
      if (estacionamentos.rowCount > 0) {
        await cliente.query('ROLLBACK');
        return { status: 409, data: {
          mensagem: 'Este empresário ainda é responsável por: ' +
            estacionamentos.rows.map(e => e.nome).join(', ') +
            '. Defina outro responsável antes de alterar o perfil.'
        } };
      }
    }
    // Quem deixa de ser operador perde os vínculos com os estacionamentos.
    await repository.alterarPerfilRemoverOperadoresEstacionamento([entrada.params.uid], cliente);
    const resultado = await repository.alterarPerfilAtualizarUsuarios([perfil, entrada.params.uid], cliente);
    await cliente.query('COMMIT');
    return { status: 200, data: resultado.rows[0] };
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }

}

async function listarOperadores(entrada) {
  const resultado = await repository.listarOperadoresConsultarOperadoresEstacionamento([entrada.estacionamentoId], pool);
  return { status: 200, data: resultado.rows };

}

async function criarOperador(entrada) {
  const nome = typeof entrada.body?.nome === 'string' ? entrada.body.nome.trim() : '';
  if (!nome || nome.length > 80) {
    return { status: 400, data: { mensagem: 'Informe o nome do operador (até 80 caracteres)' } };
  }
  const conta = await verificarToken(entrada.body?.token);
  if (!conta?.uid) {
    return { status: 400, data: { mensagem: 'Token da conta do operador inválido ou expirado' } };
  }
  if (conta.admin) {
    return { status: 409, data: { mensagem: 'Esta conta é de um administrador' } };
  }

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await repository.criarOperadorInserirUsuarios([conta.uid, conta.email || null], cliente);
    const usuario = await repository.criarOperadorConsultarUsuarios([conta.uid], cliente);
    if (usuario.rows[0].perfil === 'EMPRESARIO') {
      await cliente.query('ROLLBACK');
      return { status: 409, data: { mensagem: 'Esta conta é de um proprietário e não pode ser operador' } };
    }
    await repository.criarOperadorAtualizarUsuarios([conta.uid, nome, conta.email || null], cliente);
    await repository.criarOperadorInserirOperadoresEstacionamento([entrada.estacionamentoId, conta.uid], cliente);
    await cliente.query('COMMIT');
    return { status: 201, data: { uid: conta.uid, email: conta.email || null, nome } };
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }

}

async function removerOperador(entrada) {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const removido = await repository.removerOperadorRemoverOperadoresEstacionamento([entrada.estacionamentoId, entrada.params.uid], cliente);
    if (removido.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return { status: 404, data: { mensagem: 'Operador não vinculado a este estacionamento' } };
    }
    // Sem nenhum outro estacionamento, a conta volta a ficar sem acesso.
    await repository.removerOperadorAtualizarUsuarios([entrada.params.uid], cliente);
    await cliente.query('COMMIT');
    return { status: 204, data: undefined };
  } catch (erro) {
    await cliente.query('ROLLBACK');
    throw erro;
  } finally {
    cliente.release();
  }

}

module.exports = { validarResponsavel, meuPerfil, listarUsuarios, alterarPerfil, listarOperadores, criarOperador, removerOperador };
