const router = require('express').Router();
const ctrl = require('../controllers/deudores.controller');
const { requireAuth, requireRole } = require('../middleware/auth');

router.use(requireAuth);
router.use(requireRole('admin'));

router.get('/', ctrl.deudores);
router.get('/excel', ctrl.deudoresExcel);

module.exports = router;
