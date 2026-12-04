const service = require('../services/vagas.service');
const { adaptar } = require('../../shared/controller');

exports.listar = adaptar(service.listar);
exports.buscar = adaptar(service.buscar);
exports.registrarEntrada = adaptar(service.registrarEntrada);
exports.historico = adaptar(service.historico);
exports.registrarSaida = adaptar(service.registrarSaida);
exports.criar = adaptar(service.criar);
exports.atualizar = adaptar(service.atualizar);
exports.excluir = adaptar(service.excluir);
exports.mapa = adaptar(service.mapa);
exports.alterarStatus = adaptar(service.alterarStatus);
exports.resumo = adaptar(service.resumo);
exports.resumoSetores = adaptar(service.resumoSetores);
