const router = require('express').Router();
const ctrl = require('../controllers/publico.controller');
const docs = require('../controllers/documentos.controller');

// Sin autenticación: lo usan los formularios y avisos de la página pública.
// Si algún controlador no está (archivo desactualizado), esa ruta responde 404 en vez de tumbar todo el servidor.
const falta = (_req, res) => res.status(404).json({ error: 'No disponible.' });
const h = (fn, nombre) => {
  if (typeof fn === 'function') return fn;
  console.error(`⚠️ Falta la función "${nombre}" en publico.controller.js: actualiza ese archivo.`);
  return falta;
};

router.post('/solicitud', h(ctrl.crearSolicitudWeb, 'crearSolicitudWeb'));
router.get('/aviso', h(ctrl.obtenerAviso, 'obtenerAviso'));
router.post('/visita', h(ctrl.registrarVisita, 'registrarVisita'));
router.get('/comprobante/:grupo', h(docs.comprobantePublico, 'comprobantePublico'));

module.exports = router;
