const router = require('express').Router();
const { requireAdmin, requireParkingManager } = require('../../shared/auth');

const { exigirPapel, GESTAO, OPERACAO } = require('../../shared/acesso');

const pool = require('../database/pool');
const controller = require('../controllers/vagas.controller');
const { requireVagaManager, estacionamentoDaVaga, estacionamentoDoRegistro, estacionamentoDaRota } = require('../middlewares/acesso');

router.get('/vagas', requireAdmin, controller.listar);
router.get('/vagas/:id', exigirPapel(pool, estacionamentoDaVaga, OPERACAO), controller.buscar);
router.post('/vagas/:id/entrada', exigirPapel(pool, estacionamentoDaVaga, OPERACAO), controller.registrarEntrada);
router.get(
  '/vagas/estacionamento/:estacionamentoId/reservas',
  exigirPapel(pool, estacionamentoDaRota, GESTAO),
  controller.historico);
router.post('/reservas/:id/saida', exigirPapel(pool, estacionamentoDoRegistro, OPERACAO), controller.registrarSaida);
router.post('/vagas', requireParkingManager, requireVagaManager, controller.criar);
router.put('/vagas/:id', requireParkingManager, requireVagaManager, controller.atualizar);
router.delete('/vagas/:id', requireParkingManager, requireVagaManager, controller.excluir);
router.get(
  '/vagas/estacionamento/:estacionamentoId',
  exigirPapel(pool, estacionamentoDaRota, OPERACAO),
  controller.mapa);
router.put('/vagas/:id/status', requireParkingManager, requireVagaManager, controller.alterarStatus);
router.get('/vagas/estacionamento/:estacionamentoId/resumo', exigirPapel(pool, estacionamentoDaRota, OPERACAO), controller.resumo);
router.get('/vagas/estacionamento/:estacionamentoId/resumo-setores', exigirPapel(pool, estacionamentoDaRota, OPERACAO), controller.resumoSetores);

module.exports = router;
