const router = require('express').Router();
const { requireAdmin, requireParkingManager } = require('../../shared/auth');

const controller = require('../controllers/estacionamentos.controller');
const { requireParkingOwnership, exigirOperacao, exigirGestao } = require('../middlewares/acesso');

router.get('/estacionamentos', controller.listar);
router.get('/estacionamentos/:id', exigirOperacao, controller.buscar);
router.get('/estacionamentos/:id/andares', exigirOperacao, controller.listarAndares);
router.put('/estacionamentos/:id/andares', exigirGestao, controller.editarAndares);
router.post('/estacionamentos', requireAdmin, controller.criar);
router.put('/estacionamentos/:id', requireParkingManager, requireParkingOwnership, controller.atualizar);
router.delete('/estacionamentos/:id', requireAdmin, controller.excluir);
router.put('/estacionamentos/:id/responsavel', requireAdmin, controller.definirResponsavel);
router.get('/usuarios/me', controller.meuPerfil);
router.get('/usuarios', requireAdmin, controller.listarUsuarios);
router.put('/usuarios/:uid/perfil', requireAdmin, controller.alterarPerfil);
router.get('/estacionamentos/:id/operadores', exigirGestao, controller.listarOperadores);
router.post('/estacionamentos/:id/operadores', exigirGestao, controller.criarOperador);
router.delete('/estacionamentos/:id/operadores/:uid', exigirGestao, controller.removerOperador);
router.get('/estacionamentos/:id/indicadores', exigirGestao, controller.indicadores);
router.get('/estacionamentos/:id/disponibilidade', exigirOperacao, controller.disponibilidade);

module.exports = router;
