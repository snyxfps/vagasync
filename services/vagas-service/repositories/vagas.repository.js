const pool = require('../database/pool');

function resumoSetoresConsultarVagas(parametros, conexao = pool) {
  return conexao.query(`SELECT setor, COUNT(*)::integer AS total,
       COUNT(*) FILTER (WHERE status = 'LIVRE')::integer AS livres,
       COUNT(*) FILTER (WHERE status <> 'LIVRE')::integer AS ocupadas
     FROM vagas WHERE "estacionamentoId" = $1
     GROUP BY setor ORDER BY setor`, parametros);
}

function resumoConsultarVagas(parametros, conexao = pool) {
  return conexao.query(`SELECT COUNT(*)::integer AS total,
       COUNT(*) FILTER (WHERE status = 'LIVRE')::integer AS livres,
       COUNT(*) FILTER (WHERE status <> 'LIVRE')::integer AS ocupadas
     FROM vagas WHERE "estacionamentoId" = $1`, parametros);
}

function alterarStatusConsultarReservasVeiculos(parametros, conexao = pool) {
  return conexao.query(`SELECT 1 FROM reservas_veiculos
     WHERE vaga_id = $1 AND status IN ('PENDENTE', 'APROVADA')`, parametros);
}

function alterarStatusAtualizarVagas(parametros, conexao = pool) {
  return conexao.query(`UPDATE vagas SET status = $1,
       "ocupadaPor" = CASE WHEN $1 = 'LIVRE' THEN NULL ELSE "ocupadaPor" END
     WHERE id = $2
     RETURNING id, "estacionamentoId", setor, numero, status`, parametros);
}

function mapaConsultarVagas(parametros, conexao = pool) {
  return conexao.query(`SELECT vagas.id, vagas."estacionamentoId", vagas.setor,
         vagas.numero, vagas.status, vagas.linha, vagas.coluna,
         registro.id AS "registroId", registro.placa,
         registro.approved_at AS "entradaEm",
         COALESCE(u.nome, u.email) AS "registradoPor"
       FROM vagas
       LEFT JOIN LATERAL (
         SELECT id, usuario_uid, placa, approved_at
         FROM reservas_veiculos r
         WHERE r.vaga_id = vagas.id AND r.status = 'APROVADA'
         LIMIT 1
       ) registro ON true
       LEFT JOIN usuarios u ON u.uid = registro.usuario_uid
       WHERE vagas."estacionamentoId" = $1
       ORDER BY vagas.setor, vagas.linha NULLS LAST, vagas.coluna, vagas.numero`, parametros);
}

function excluirConsultarReservasVeiculos(parametros, conexao = pool) {
  return conexao.query('SELECT 1 FROM reservas_veiculos WHERE vaga_id = $1 LIMIT 1', parametros);
}

function excluirRemoverVagas(parametros, conexao = pool) {
  return conexao.query('DELETE FROM vagas WHERE id = $1', parametros);
}

function atualizarConsultarReservasVeiculos(parametros, conexao = pool) {
  return conexao.query(`SELECT 1 FROM reservas_veiculos
     WHERE vaga_id = $1 AND status IN ('PENDENTE', 'APROVADA')`, parametros);
}

function atualizarAtualizarVagas(parametros, conexao = pool) {
  return conexao.query(`UPDATE vagas
     SET "estacionamentoId" = $1, setor = $2, numero = $3, status = $4,
       "ocupadaPor" = CASE WHEN $4 = 'LIVRE' THEN NULL ELSE "ocupadaPor" END
     WHERE id = $5
     RETURNING id, "estacionamentoId", setor, numero, status`, parametros);
}

function criarInserirVagas(parametros, conexao = pool) {
  return conexao.query(`INSERT INTO vagas ("estacionamentoId", setor, numero, status)
       VALUES ($1, $2, $3, $4)
       RETURNING id, "estacionamentoId", setor, numero, status`, parametros);
}

function registrarSaidaAtualizarReservasVeiculos(parametros, conexao = pool) {
  return conexao.query(`UPDATE reservas_veiculos
       SET status = 'FINALIZADA', finished_at = NOW(),
         duration_seconds = FLOOR(EXTRACT(EPOCH FROM (NOW() - approved_at)))::integer,
         decision_by = $2
       WHERE id = $1 AND status = 'APROVADA'
       RETURNING id, vaga_id, placa, approved_at, finished_at, duration_seconds`, parametros);
}

function registrarSaidaAtualizarVagas(parametros, conexao = pool) {
  return conexao.query(`UPDATE vagas SET status = 'LIVRE'
       WHERE id = $1 AND status = 'OCUPADA'`, parametros);
}

function historicoConsultarReservasVeiculos(parametros, conexao = pool) {
  return conexao.query(`SELECT r.id, r.vaga_id AS "vagaId", r.numero_vaga AS "numero",
         r.setor, r.placa, r.status, r.origem,
         r.approved_at AS "entradaEm", r.finished_at AS "saidaEm",
         r.duration_seconds AS "duracaoSegundos",
         COALESCE(u.nome, u.email) AS "registradoPor"
       FROM reservas_veiculos r
       LEFT JOIN usuarios u ON u.uid = r.usuario_uid
       WHERE r.estacionamento_id = $1 AND r.status IN ('APROVADA', 'FINALIZADA')
       ORDER BY CASE r.status WHEN 'APROVADA' THEN 0 ELSE 1 END,
         COALESCE(r.finished_at, r.approved_at) DESC
       LIMIT 50`, parametros);
}

function registrarEntradaConsultarVagas(parametros, conexao = pool) {
  return conexao.query('SELECT status FROM vagas WHERE id = $1 FOR UPDATE', parametros);
}

function registrarEntradaInserirReservasVeiculos(parametros, conexao = pool) {
  return conexao.query(`INSERT INTO reservas_veiculos
        (estacionamento_id, vaga_id, numero_vaga, setor, usuario_uid,
         status, approved_at, decision_by, origem)
       SELECT "estacionamentoId", id, numero, setor, $1,
         'APROVADA', NOW(), $1, 'BALCAO'
       FROM vagas WHERE id = $2
       RETURNING id, vaga_id, numero_vaga, setor, status, approved_at`, parametros);
}

function registrarEntradaAtualizarVagas(parametros, conexao = pool) {
  return conexao.query(`UPDATE vagas SET status = 'OCUPADA' WHERE id = $1`, parametros);
}

function buscarConsultarVagas(parametros, conexao = pool) {
  return conexao.query(`SELECT id, "estacionamentoId", setor, numero, status, linha, coluna
     FROM vagas WHERE id = $1`, parametros);
}

function listarConsultarVagas(parametros, conexao = pool) {
  return conexao.query(`SELECT id, "estacionamentoId", setor, numero, status, linha, coluna
     FROM vagas ORDER BY id`, parametros);
}

function acessoConsultarEstacionamentos(parametros, conexao = pool) {
  return conexao.query('SELECT 1 FROM estacionamentos WHERE id = $1 AND "ownerUid" = $2', parametros);
}

function acessoConsultarVagas(parametros, conexao = pool) {
  return conexao.query('SELECT "estacionamentoId" FROM vagas WHERE id = $1', parametros);
}

function acessoConsultarVagas2(parametros, conexao = pool) {
  return conexao.query('SELECT "estacionamentoId" FROM vagas WHERE id = $1', parametros);
}

function acessoConsultarReservasVeiculos(parametros, conexao = pool) {
  return conexao.query('SELECT estacionamento_id FROM reservas_veiculos WHERE id = $1', parametros);
}

module.exports = { acessoConsultarReservasVeiculos, acessoConsultarVagas2, acessoConsultarVagas, acessoConsultarEstacionamentos, listarConsultarVagas, buscarConsultarVagas, registrarEntradaAtualizarVagas, registrarEntradaInserirReservasVeiculos, registrarEntradaConsultarVagas, historicoConsultarReservasVeiculos, registrarSaidaAtualizarVagas, registrarSaidaAtualizarReservasVeiculos, criarInserirVagas, atualizarAtualizarVagas, atualizarConsultarReservasVeiculos, excluirRemoverVagas, excluirConsultarReservasVeiculos, mapaConsultarVagas, alterarStatusAtualizarVagas, alterarStatusConsultarReservasVeiculos, resumoConsultarVagas, resumoSetoresConsultarVagas };
