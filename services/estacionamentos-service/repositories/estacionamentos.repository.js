const pool = require('../database/pool');
const CONSULTA_ESTACIONAMENTOS = `
  SELECT * FROM (
    SELECT e.id, e.nome, e.endereco, e.cidade,
      CASE
        WHEN $1::boolean THEN 'ADMIN'
        WHEN e."ownerUid" = $2 AND $3 = 'EMPRESARIO' THEN 'PROPRIETARIO'
        WHEN $3 = 'OPERADOR' AND EXISTS (
          SELECT 1 FROM operadores_estacionamento o
          WHERE o.estacionamento_id = e.id AND o.uid = $2
        ) THEN 'OPERADOR'
      END AS papel,
      CASE WHEN $1::boolean THEN e."ownerUid" END AS "responsavelUid",
      CASE WHEN $1::boolean THEN u.email END AS "responsavelEmail"
    FROM estacionamentos e
    LEFT JOIN usuarios u ON u.uid = e."ownerUid"
  ) visiveis
  WHERE papel IS NOT NULL`;

function disponibilidadeConsultarEstacionamentos(parametros, conexao = pool) {
  return conexao.query('SELECT id, nome, endereco, cidade FROM estacionamentos WHERE id = $1', parametros);
}

function indicadoresConsultarVagas(parametros, conexao = pool) {
  return conexao.query(`SELECT
       (SELECT COUNT(*)::int FROM vagas WHERE "estacionamentoId" = $1) AS "totalVagas",
       (SELECT COUNT(*)::int FROM vagas
         WHERE "estacionamentoId" = $1 AND status <> 'LIVRE') AS ocupadas,
       (SELECT COUNT(*)::int FROM reservas_veiculos
         WHERE estacionamento_id = $1 AND approved_at >= date_trunc('day', NOW())) AS "entradasHoje",
       (SELECT COUNT(*)::int FROM reservas_veiculos
         WHERE estacionamento_id = $1 AND finished_at >= date_trunc('day', NOW())) AS "saidasHoje",
       (SELECT ROUND(AVG(duration_seconds))::int FROM reservas_veiculos
         WHERE estacionamento_id = $1 AND status = 'FINALIZADA'
           AND finished_at >= NOW() - INTERVAL '30 days') AS "permanenciaMediaSegundos",
       (SELECT COUNT(*)::int FROM operadores_estacionamento
         WHERE estacionamento_id = $1) AS operadores`, parametros);
}

function removerOperadorRemoverOperadoresEstacionamento(parametros, conexao = pool) {
  return conexao.query('DELETE FROM operadores_estacionamento WHERE estacionamento_id = $1 AND uid = $2', parametros);
}

function removerOperadorAtualizarUsuarios(parametros, conexao = pool) {
  return conexao.query(`UPDATE usuarios SET perfil = 'SEM_PERFIL'
       WHERE uid = $1 AND perfil = 'OPERADOR' AND NOT EXISTS (
         SELECT 1 FROM operadores_estacionamento WHERE uid = $1
       )`, parametros);
}

function criarOperadorInserirUsuarios(parametros, conexao = pool) {
  return conexao.query(`INSERT INTO usuarios (uid, email, perfil) VALUES ($1, $2, 'SEM_PERFIL')
       ON CONFLICT (uid) DO NOTHING`, parametros);
}

function criarOperadorConsultarUsuarios(parametros, conexao = pool) {
  return conexao.query('SELECT perfil FROM usuarios WHERE uid = $1 FOR UPDATE', parametros);
}

function criarOperadorAtualizarUsuarios(parametros, conexao = pool) {
  return conexao.query(`UPDATE usuarios SET perfil = 'OPERADOR', nome = $2, email = COALESCE($3, email)
       WHERE uid = $1`, parametros);
}

function criarOperadorInserirOperadoresEstacionamento(parametros, conexao = pool) {
  return conexao.query(`INSERT INTO operadores_estacionamento (estacionamento_id, uid)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`, parametros);
}

function listarOperadoresConsultarOperadoresEstacionamento(parametros, conexao = pool) {
  return conexao.query(`SELECT u.uid, u.email, u.nome, o.criado_em AS "vinculadoEm"
     FROM operadores_estacionamento o
     JOIN usuarios u ON u.uid = o.uid
     WHERE o.estacionamento_id = $1
     ORDER BY u.nome, u.email`, parametros);
}

function alterarPerfilConsultarUsuarios(parametros, conexao = pool) {
  return conexao.query('SELECT uid FROM usuarios WHERE uid = $1 FOR UPDATE', parametros);
}

function alterarPerfilConsultarEstacionamentos(parametros, conexao = pool) {
  return conexao.query('SELECT nome FROM estacionamentos WHERE "ownerUid" = $1 ORDER BY id', parametros);
}

function alterarPerfilRemoverOperadoresEstacionamento(parametros, conexao = pool) {
  return conexao.query('DELETE FROM operadores_estacionamento WHERE uid = $1', parametros);
}

function alterarPerfilAtualizarUsuarios(parametros, conexao = pool) {
  return conexao.query(`UPDATE usuarios SET perfil = $1 WHERE uid = $2
       RETURNING uid, email, perfil, admin`, parametros);
}

function listarUsuariosConsultarEstacionamentos(parametros, conexao = pool) {
  return conexao.query(`SELECT u.uid, u.email, u.nome, u.perfil, u.admin, u.criado_em AS "criadoEm",
       COALESCE((
         SELECT json_agg(json_build_object('id', e.id, 'nome', e.nome) ORDER BY e.id)
         FROM estacionamentos e WHERE e."ownerUid" = u.uid
       ), '[]') AS estacionamentos,
       COALESCE((
         SELECT json_agg(json_build_object('id', e.id, 'nome', e.nome) ORDER BY e.id)
         FROM operadores_estacionamento o
         JOIN estacionamentos e ON e.id = o.estacionamento_id
         WHERE o.uid = u.uid
       ), '[]') AS "operaEm"
     FROM usuarios u
     ORDER BY u.admin DESC,
       CASE u.perfil WHEN 'EMPRESARIO' THEN 0 WHEN 'OPERADOR' THEN 1 ELSE 2 END,
       u.email`, parametros);
}

function definirResponsavelAtualizarEstacionamentos(parametros, conexao = pool) {
  return conexao.query(`UPDATE estacionamentos SET "ownerUid" = $1 WHERE id = $2
     RETURNING id, nome, "ownerUid" AS "responsavelUid"`, parametros);
}

function excluirConsultarEstacionamentos(parametros, conexao = pool) {
  return conexao.query('SELECT id FROM estacionamentos WHERE id = $1 FOR UPDATE', parametros);
}

function excluirConsultarReservasVeiculos(parametros, conexao = pool) {
  return conexao.query('SELECT 1 FROM reservas_veiculos WHERE estacionamento_id = $1 LIMIT 1', parametros);
}

function excluirRemoverVagas(parametros, conexao = pool) {
  return conexao.query('DELETE FROM vagas WHERE "estacionamentoId" = $1', parametros);
}

function excluirRemoverEstacionamentos(parametros, conexao = pool) {
  return conexao.query('DELETE FROM estacionamentos WHERE id = $1', parametros);
}

function atualizarAtualizarEstacionamentos(parametros, conexao = pool) {
  return conexao.query(`UPDATE estacionamentos
     SET nome = $1, endereco = $2, cidade = $3
     WHERE id = $4
     RETURNING id, nome, endereco, cidade`, parametros);
}

function criarInserirEstacionamentos(parametros, conexao = pool) {
  return conexao.query(`INSERT INTO estacionamentos (nome, endereco, cidade, "ownerUid")
       VALUES ($1, $2, $3, $4)
       RETURNING id, nome, endereco, cidade, "ownerUid" AS "responsavelUid"`, parametros);
}

function criarInserirAndaresEstacionamento(parametros, conexao = pool) {
  return conexao.query(`INSERT INTO andares_estacionamento
          ("estacionamentoId", nome, linhas, colunas, capacidade)
         VALUES ($1, $2, $3, $4, $5)`, parametros);
}

function criarInserirVagas(parametros, conexao = pool, valores) {
  return conexao.query(`INSERT INTO vagas ("estacionamentoId", setor, numero, status, linha, coluna)
         VALUES ${valores.join(', ')}`, parametros);
}

function editarAndaresConsultarEstacionamentos(parametros, conexao = pool) {
  return conexao.query('SELECT id FROM estacionamentos WHERE id = $1 FOR UPDATE', parametros);
}

function editarAndaresConsultarAndaresEstacionamento(parametros, conexao = pool) {
  return conexao.query('SELECT id, nome FROM andares_estacionamento WHERE "estacionamentoId" = $1', parametros);
}

function editarAndaresConsultarVagas(parametros, conexao = pool) {
  return conexao.query(`SELECT id, setor, numero, linha, coluna, status
       FROM vagas WHERE "estacionamentoId" = $1 FOR UPDATE`, parametros);
}

function editarAndaresRemoverVagas(parametros, conexao = pool) {
  return conexao.query('DELETE FROM vagas WHERE id = ANY($1::int[])', parametros);
}

function editarAndaresRemoverAndaresEstacionamento(parametros, conexao = pool) {
  return conexao.query('DELETE FROM andares_estacionamento WHERE id = ANY($1::int[])', parametros);
}

function editarAndaresAtualizarAndaresEstacionamento(parametros, conexao = pool) {
  return conexao.query(`UPDATE andares_estacionamento SET nome = '~' || id
       WHERE "estacionamentoId" = $1`, parametros);
}

function editarAndaresAtualizarAndaresEstacionamento2(parametros, conexao = pool) {
  return conexao.query(`UPDATE andares_estacionamento
           SET nome = $1, linhas = $2, colunas = $3, capacidade = $4
           WHERE id = $5`, parametros);
}

function editarAndaresAtualizarVagas(parametros, conexao = pool) {
  return conexao.query('UPDATE vagas SET setor = $1 WHERE "estacionamentoId" = $2 AND setor = $3 AND id <> ALL($4::int[])', parametros);
}

function editarAndaresInserirAndaresEstacionamento(parametros, conexao = pool) {
  return conexao.query(`INSERT INTO andares_estacionamento
            ("estacionamentoId", nome, linhas, colunas, capacidade)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`, parametros);
}

function editarAndaresAtualizarVagas2(parametros, conexao = pool) {
  return conexao.query('UPDATE vagas SET setor = $1 WHERE "estacionamentoId" = $2 AND setor = $3', parametros);
}

function editarAndaresConsultarVagas2(parametros, conexao = pool) {
  return conexao.query('SELECT setor, linha, coluna FROM vagas WHERE "estacionamentoId" = $1', parametros);
}

function editarAndaresInserirVagas(parametros, conexao = pool, valores) {
  return conexao.query(`INSERT INTO vagas ("estacionamentoId", setor, numero, status, linha, coluna)
         VALUES ${valores.join(', ')}`, parametros);
}

function listarAndaresConsultarAndaresEstacionamento(parametros, conexao = pool) {
  return conexao.query(`SELECT id, nome, linhas, colunas, capacidade
       FROM andares_estacionamento
       WHERE "estacionamentoId" = $1 ORDER BY id`, parametros);
}

function listarAndaresConsultarVagas(parametros, conexao = pool) {
  return conexao.query('SELECT setor, linha, coluna FROM vagas WHERE "estacionamentoId" = $1', parametros);
}

function buscarConsulta1(parametros, conexao = pool) {
  return conexao.query(`${CONSULTA_ESTACIONAMENTOS} AND id = $4`, parametros);
}

function listarConsulta1(parametros, conexao = pool) {
  return conexao.query(`${CONSULTA_ESTACIONAMENTOS} ORDER BY id`, parametros);
}

function validacaoConsultarUsuarios(parametros, conexao = pool) {
  return conexao.query('SELECT perfil FROM usuarios WHERE uid = $1', parametros);
}

function acessoConsultarEstacionamentos(parametros, conexao = pool) {
  return conexao.query('SELECT 1 FROM estacionamentos WHERE id = $1 AND "ownerUid" = $2', parametros);
}

module.exports = { acessoConsultarEstacionamentos, validacaoConsultarUsuarios, listarConsulta1, buscarConsulta1, listarAndaresConsultarVagas, listarAndaresConsultarAndaresEstacionamento, editarAndaresInserirVagas, editarAndaresConsultarVagas2, editarAndaresAtualizarVagas2, editarAndaresInserirAndaresEstacionamento, editarAndaresAtualizarVagas, editarAndaresAtualizarAndaresEstacionamento2, editarAndaresAtualizarAndaresEstacionamento, editarAndaresRemoverAndaresEstacionamento, editarAndaresRemoverVagas, editarAndaresConsultarVagas, editarAndaresConsultarAndaresEstacionamento, editarAndaresConsultarEstacionamentos, criarInserirVagas, criarInserirAndaresEstacionamento, criarInserirEstacionamentos, atualizarAtualizarEstacionamentos, excluirRemoverEstacionamentos, excluirRemoverVagas, excluirConsultarReservasVeiculos, excluirConsultarEstacionamentos, definirResponsavelAtualizarEstacionamentos, listarUsuariosConsultarEstacionamentos, alterarPerfilAtualizarUsuarios, alterarPerfilRemoverOperadoresEstacionamento, alterarPerfilConsultarEstacionamentos, alterarPerfilConsultarUsuarios, listarOperadoresConsultarOperadoresEstacionamento, criarOperadorInserirOperadoresEstacionamento, criarOperadorAtualizarUsuarios, criarOperadorConsultarUsuarios, criarOperadorInserirUsuarios, removerOperadorAtualizarUsuarios, removerOperadorRemoverOperadoresEstacionamento, indicadoresConsultarVagas, disponibilidadeConsultarEstacionamentos };
