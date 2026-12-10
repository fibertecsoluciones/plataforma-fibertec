const router = require('express').Router();
const ctrl = require('../controllers/publico.controller');

// Sin autenticación: lo usan los formularios de la página pública
router.post('/solicitud', ctrl.crearSolicitudWeb);
router.get('/aviso', ctrl.obtenerAviso);
router.post('/visita', ctrl.registrarVisita);
router.get('/comprobante/:grupo', require('../controllers/documentos.controller').comprobantePublico);

module.exports = router;
