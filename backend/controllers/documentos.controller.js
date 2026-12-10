const path = require('path');
const PDFDocument = require('pdfkit');
const db = require('../config/db');
// Copias propias de estas reglas (iguales a las de pagos.controller.js) para que este archivo
// funcione solo, sin depender de qué versión de pagos.controller.js esté en el servidor.
async function puedeVerCliente(req, res, clienteId) {
  if (!req.usuario || req.usuario.rol !== 'cobranza' || !req.usuario.zona_id) return true;
  const idNum = Number(clienteId);
  const r = Number.isInteger(idNum)
    ? await db.query('SELECT zona_id FROM clientes WHERE id = $1', [idNum])
    : { rows: [] };
  if (!r.rows[0] || Number(r.rows[0].zona_id) !== Number(req.usuario.zona_id)) {
    res.status(404).json({ error: 'Cliente no encontrado.' });
    return false;
  }
  return true;
}

// Cobranza con "Ocultar montos": no ve ninguna cantidad.
const ocultaMontos = (req) => !!req.usuario && req.usuario.rol === 'cobranza' && req.usuario.ocultar_montos === true;

async function calcularDesglose(clienteId) {
  const clienteRes = await db.query(
    `SELECT c.fecha_alta, c.fecha_inicio_conteo, c.dia_pago, c.dias_tolerancia, p.precio
     FROM clientes c JOIN planes p ON p.id = c.plan_id WHERE c.id = $1`,
    [clienteId]
  );
  const cliente = clienteRes.rows[0];
  if (!cliente) return null;

  const precio = Number(cliente.precio);
  const diaPago = Number(cliente.dia_pago);
  const diasTolerancia = Number(cliente.dias_tolerancia);
  const hoy = new Date();
  const actual = new Date(hoy.getFullYear(), hoy.getMonth(), 1);

  // Ventana: desde la fecha de inicio de conteo (o los últimos 12 meses, lo que sea más corto)
  const limite12Meses = new Date(hoy.getFullYear(), hoy.getMonth() - 11, 1);
  const fechaBase = new Date(cliente.fecha_inicio_conteo || cliente.fecha_alta);
  const inicio = fechaBase > limite12Meses ? new Date(fechaBase.getFullYear(), fechaBase.getMonth(), 1) : limite12Meses;

  const pagosRes = await db.query(
    `SELECT periodo, SUM(monto)::numeric(10,2) AS pagado, COUNT(*)::int AS abonos
     FROM pagos WHERE cliente_id = $1 AND periodo >= $2
     GROUP BY periodo`,
    [clienteId, inicio.toISOString().slice(0, 10)]
  );
  const mapaPagos = new Map(pagosRes.rows.map(r => [new Date(r.periodo).toISOString().slice(0, 10), r]));

  // Misma regla que usa el semáforo: el día de vencimiento de un mes se ajusta si ese
  // mes no tiene ese día (ej. día 31 en un mes de 30), y hay que sumarle la tolerancia.
  function fechaLimiteDelMes(periodoDate) {
    const ultimoDia = new Date(periodoDate.getFullYear(), periodoDate.getMonth() + 1, 0).getDate();
    const dia = Math.min(diaPago, ultimoDia);
    const vencimiento = new Date(periodoDate.getFullYear(), periodoDate.getMonth(), dia);
    vencimiento.setDate(vencimiento.getDate() + diasTolerancia);
    return vencimiento;
  }

  const desglose = [];
  const cursor = new Date(inicio);
  while (cursor <= actual) {
    const clave = cursor.toISOString().slice(0, 10);
    const registro = mapaPagos.get(clave);
    const pagado = registro ? Number(registro.pagado) : 0;
    const esMesActual = cursor.getTime() === actual.getTime();

    let estado = 'sin_pago';
    if (pagado >= precio) {
      estado = 'completo';
    } else if (pagado > 0) {
      estado = 'parcial';
    } else if (esMesActual) {
      // El mes en curso solo cuenta como "vencido sin pago" si ya pasó su fecha límite
      // (día de pago + tolerancia). Si todavía no llega esa fecha, no se debe marcar como deuda.
      const limite = fechaLimiteDelMes(cursor);
      estado = hoy > limite ? 'sin_pago' : 'pendiente';
    }

    desglose.push({
      periodo: clave,
      esperado: precio,
      pagado,
      saldo: estado === 'pendiente' ? 0 : Math.max(precio - pagado, 0),
      abonos: registro ? registro.abonos : 0,
      estado,
      esMesActual
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }

  return desglose;
}


const LOGO = path.join(__dirname, '..', 'frontend', 'sitio', 'img', 'logo.png');
const NEGOCIO = {
  nombre: 'FiberTec',
  lema: 'Conectando contigo',
  web: 'www.fibertec.com.mx',
  whatsapp: '921 150 9583'
};
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const COLOR = { tinta: '#1b2733', gris: '#5f6b76', linea: '#d9dee3', fondo: '#f3f6f8', verde: '#1a8f5f', rojo: '#c0392b', ambar: '#b7791f' };

const mxn = (n) => Number(n || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const mesTxt = (ym) => { const [a, m] = ym.split('-'); return `${MESES[Number(m) - 1][0].toUpperCase()}${MESES[Number(m) - 1].slice(1)} ${a}`; };
const fechaTxt = (ymd) => { const [a, m, d] = ymd.split('-'); return `${Number(d)} de ${MESES[Number(m) - 1]} de ${a}`; };
const folioTxt = (id) => `FT-${String(id).padStart(6, '0')}`;
const metodoTxt = (m) => ({ efectivo: 'Efectivo', transferencia: 'Transferencia', deposito: 'Depósito', tarjeta: 'Tarjeta' }[String(m || '').toLowerCase()] || (m ? String(m)[0].toUpperCase() + String(m).slice(1) : '—'));

function bloquearSinMontos(req, res) {
  if (ocultaMontos(req)) {
    res.status(403).json({ error: 'Tu usuario no puede ver montos, por eso no puede generar este documento.' });
    return true;
  }
  return false;
}

function nuevoPDF(res, nombreArchivo, titulo, inline) {
  const doc = new PDFDocument({ size: 'A4', margin: 46, info: { Title: titulo, Author: NEGOCIO.nombre } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${nombreArchivo}"`);
  res.setHeader('Cache-Control', 'no-store');
  doc.pipe(res);
  return doc;
}

function encabezado(doc, titulo, subtitulo) {
  const x = doc.page.margins.left;
  const ancho = doc.page.width - x - doc.page.margins.right;
  try { doc.image(LOGO, x, 40, { height: 44 }); } catch (e) { doc.font('Helvetica-Bold').fontSize(20).fillColor(COLOR.tinta).text(NEGOCIO.nombre, x, 48); }
  doc.font('Helvetica-Bold').fontSize(15).fillColor(COLOR.tinta).text(titulo, x, 44, { width: ancho, align: 'right' });
  if (subtitulo) doc.font('Helvetica').fontSize(10.5).fillColor(COLOR.gris).text(subtitulo, x, 64, { width: ancho, align: 'right' });
  doc.moveTo(x, 98).lineTo(x + ancho, 98).lineWidth(1.5).strokeColor(COLOR.verde).stroke();
  doc.x = x; doc.y = 114;
  return { x, ancho };
}

function pares(doc, x, ancho, filas) {
  // dos columnas etiqueta / valor
  const colW = ancho / 2;
  let y = doc.y;
  for (let i = 0; i < filas.length; i += 2) {
    let alto = 0;
    [filas[i], filas[i + 1]].forEach((f, k) => {
      if (!f) return;
      const px = x + k * colW;
      doc.font('Helvetica').fontSize(8.5).fillColor(COLOR.gris).text(f[0], px, y, { width: colW - 12 });
      const yv = doc.y;
      doc.font('Helvetica-Bold').fontSize(11).fillColor(COLOR.tinta).text(f[1] || '—', px, yv, { width: colW - 12 });
      alto = Math.max(alto, doc.y - y);
    });
    y += alto + 9;
  }
  doc.x = x; doc.y = y;
}

function pie(doc, x, ancho, lineas) {
  const y = doc.page.height - 78;
  doc.moveTo(x, y).lineTo(x + ancho, y).lineWidth(0.6).strokeColor(COLOR.linea).stroke();
  doc.font('Helvetica').fontSize(8).fillColor(COLOR.gris);
  doc.text(lineas.join('\n'), x, y + 8, { width: ancho, align: 'center', lineGap: 2 });
}

// ---------------------------------------------------------------------------
// Comprobante de un pago (todas las filas del mismo grupo_pago = una sola exhibición)
// ---------------------------------------------------------------------------
async function comprobantePago(req, res) {
  try {
    if (bloquearSinMontos(req, res)) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(404).json({ error: 'Pago no encontrado.' });

    const base = await db.query('SELECT cliente_id, grupo_pago FROM pagos WHERE id = $1', [id]);
    if (!base.rows[0]) return res.status(404).json({ error: 'Pago no encontrado.' });
    if (!(await puedeVerCliente(req, res, base.rows[0].cliente_id))) return;
    await emitirComprobante(res, base.rows[0], false);
  } catch (err) {
    console.error('Error en comprobantePago:', err);
    if (!res.headersSent) res.status(500).json({ error: 'No se pudo generar el comprobante.' });
  }
}

// Comprobante por liga pública: se abre con el identificador único (UUID) del pago, imposible de adivinar.
// Es lo que se manda por WhatsApp para que el cliente lo vea o lo descargue sin necesitar sesión.
async function comprobantePublico(req, res) {
  try {
    const grupo = String(req.params.grupo || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(grupo)) {
      return res.status(404).json({ error: 'Comprobante no encontrado.' });
    }
    const base = await db.query('SELECT cliente_id, grupo_pago FROM pagos WHERE grupo_pago = $1 LIMIT 1', [grupo]);
    if (!base.rows[0]) return res.status(404).json({ error: 'Comprobante no encontrado.' });
    await emitirComprobante(res, base.rows[0], true);
  } catch (err) {
    console.error('Error en comprobantePublico:', err);
    if (!res.headersSent) res.status(500).json({ error: 'No se pudo generar el comprobante.' });
  }
}

async function emitirComprobante(res, base, inline) {
    const filas = (await db.query(
      `SELECT p.id, to_char(p.periodo, 'YYYY-MM') AS periodo, p.monto, to_char(p.fecha_pago, 'YYYY-MM-DD') AS fecha_pago,
              p.metodo_pago, p.es_excepcion, u.nombre AS registrado_por,
              (SELECT COALESCE(SUM(x.monto), 0) FROM pagos x WHERE x.cliente_id = p.cliente_id AND x.periodo = p.periodo AND x.id <= p.id)::numeric(10,2) AS acumulado_mes
       FROM pagos p LEFT JOIN usuarios u ON u.id = p.registrado_por
       WHERE p.grupo_pago = $1 AND p.cliente_id = $2
       ORDER BY p.periodo, p.id`,
      [base.grupo_pago, base.cliente_id]
    )).rows;

    const c = (await db.query(
      `SELECT c.cliente_id AS codigo, c.nombre, c.telefono, c.direccion, z.nombre AS zona, pl.nombre AS plan, pl.precio
       FROM clientes c JOIN zonas z ON z.id = c.zona_id JOIN planes pl ON pl.id = c.plan_id WHERE c.id = $1`,
      [base.cliente_id]
    )).rows[0];

    const folio = folioTxt(Math.min(...filas.map(f => f.id)));
    const total = filas.reduce((s, f) => s + Number(f.monto), 0);
    const precio = Number(c.precio);
    const f0 = filas[0];

    const doc = nuevoPDF(res, `comprobante_${folio}.pdf`, `Comprobante de pago ${folio}`, inline);
    const { x, ancho } = encabezado(doc, 'COMPROBANTE DE PAGO', `Folio ${folio}`);

    pares(doc, x, ancho, [
      ['Recibimos de', c.nombre],
      ['ID de cliente', c.codigo],
      ['Fecha de pago', fechaTxt(f0.fecha_pago)],
      ['Forma de pago', metodoTxt(f0.metodo_pago)],
      ['Plan contratado', `${c.plan} (${mxn(precio)} al mes)`],
      ['Zona', c.zona]
    ]);

    // Tabla de periodos
    doc.moveDown(0.4);
    const cols = [x, x + 175, x + 285, x + 385];
    let y = doc.y;
    doc.rect(x, y, ancho, 22).fill(COLOR.fondo);
    doc.font('Helvetica-Bold').fontSize(9).fillColor(COLOR.gris);
    doc.text('Mes que cubre', cols[0] + 8, y + 7);
    doc.text('Monto abonado', cols[1], y + 7, { width: 100, align: 'right' });
    doc.text('Pagado del mes', cols[2], y + 7, { width: 90, align: 'right' });
    doc.text('Estado del mes', cols[3] + 8, y + 7);
    y += 22;
    filas.forEach((f) => {
      const completo = Number(f.acumulado_mes) >= precio;
      const falta = Math.max(precio - Number(f.acumulado_mes), 0);
      doc.font('Helvetica').fontSize(10.5).fillColor(COLOR.tinta);
      doc.text(mesTxt(f.periodo), cols[0] + 8, y + 8);
      doc.text(mxn(f.monto), cols[1], y + 8, { width: 100, align: 'right' });
      doc.text(mxn(f.acumulado_mes), cols[2], y + 8, { width: 90, align: 'right' });
      doc.font('Helvetica-Bold').fillColor(completo ? COLOR.verde : COLOR.ambar)
        .text(completo ? 'Mes pagado completo' : `Abono, falta ${mxn(falta)}`, cols[3] + 8, y + 8, { width: ancho - (cols[3] - x) - 8 });
      y += 28;
      doc.moveTo(x, y).lineTo(x + ancho, y).lineWidth(0.5).strokeColor(COLOR.linea).stroke();
    });

    // Total
    y += 16;
    doc.rect(x, y, ancho, 50).fill(COLOR.fondo);
    doc.font('Helvetica').fontSize(10).fillColor(COLOR.gris).text('TOTAL RECIBIDO', x + 16, y + 10);
    doc.font('Helvetica-Bold').fontSize(22).fillColor(COLOR.tinta).text(mxn(total), x + 16, y + 21, { width: ancho - 32, align: 'right' });
    doc.font('Helvetica').fontSize(10).fillColor(COLOR.gris).text(f0.es_excepcion || filas.length > 1 ? `Pago de ${filas.length} meses en una sola exhibición` : 'Pago de mensualidad de internet', x + 16, y + 32);
    doc.y = y + 66; doc.x = x;

    if (f0.registrado_por && !inline) doc.font('Helvetica').fontSize(9).fillColor(COLOR.gris).text(`Registrado por: ${f0.registrado_por}`, x, doc.y);

    pie(doc, x, ancho, [
      'Este comprobante ampara el pago del servicio de internet y no es una factura (CFDI).',
      `${NEGOCIO.nombre} · ${NEGOCIO.lema} · WhatsApp ${NEGOCIO.whatsapp} · ${NEGOCIO.web}`
    ]);
    doc.end();
}

// ---------------------------------------------------------------------------
// Estado de cuenta de un cliente (mismos números que el desglose mensual)
// ---------------------------------------------------------------------------
async function estadoCuenta(req, res) {
  try {
    if (bloquearSinMontos(req, res)) return;
    const { clienteId } = req.params;
    if (!(await puedeVerCliente(req, res, clienteId))) return;

    const c = (await db.query(
      `SELECT c.id, c.cliente_id AS codigo, c.nombre, c.estado, c.dia_pago, c.dias_tolerancia, c.adeudo_manual_meses, c.adeudo_manual_detalle,
              z.nombre AS zona, pl.nombre AS plan, pl.precio, to_char(CURRENT_DATE, 'YYYY-MM-DD') AS hoy
       FROM clientes c JOIN zonas z ON z.id = c.zona_id JOIN planes pl ON pl.id = c.plan_id WHERE c.id = $1`,
      [Number(clienteId)]
    )).rows[0];
    if (!c) return res.status(404).json({ error: 'Cliente no encontrado.' });

    const desglose = await calcularDesglose(c.id); // del más antiguo al más reciente
    const pagos = (await db.query(
      `SELECT to_char(periodo, 'YYYY-MM') AS periodo, monto, to_char(fecha_pago, 'YYYY-MM-DD') AS fecha_pago, metodo_pago
       FROM pagos WHERE cliente_id = $1 AND periodo >= date_trunc('month', CURRENT_DATE) - interval '11 months'
       ORDER BY fecha_pago DESC, id DESC`, [c.id]
    )).rows;

    const precio = Number(c.precio);
    const saldoMeses = desglose.reduce((s, m) => s + m.saldo, 0);
    const manual = Number(c.adeudo_manual_meses || 0) * precio;
    const saldoTotal = saldoMeses + manual;
    const mesesDebe = desglose.filter(m => m.estado === 'sin_pago' || m.estado === 'parcial').length + Number(c.adeudo_manual_meses || 0);
    const totalPagado = desglose.reduce((s, m) => s + m.pagado, 0);

    const doc = nuevoPDF(res, `estado_cuenta_${c.codigo || c.id}.pdf`, `Estado de cuenta ${c.nombre}`);
    const { x, ancho } = encabezado(doc, 'ESTADO DE CUENTA', `Al ${fechaTxt(c.hoy)}`);

    pares(doc, x, ancho, [
      ['Cliente', c.nombre],
      ['ID de cliente', c.codigo],
      ['Plan', `${c.plan} (${mxn(precio)} al mes)`],
      ['Zona', c.zona],
      ['Día de pago', `Día ${c.dia_pago} de cada mes (${c.dias_tolerancia} días de tolerancia)`],
      ['Estado del servicio', ({ activo: 'Activo', suspendido: 'Suspendido', baja: 'Baja' })[c.estado] || c.estado]
    ]);

    // Resumen
    const yR = doc.y + 2;
    doc.rect(x, yR, ancho, 58).fill(saldoTotal > 0 ? '#fdf0ee' : '#eaf7f1');
    doc.font('Helvetica').fontSize(9).fillColor(COLOR.gris);
    doc.text(saldoTotal > 0 ? 'SALDO PENDIENTE' : 'ESTADO', x + 16, yR + 10);
    doc.font('Helvetica-Bold').fontSize(22).fillColor(saldoTotal > 0 ? COLOR.rojo : COLOR.verde)
      .text(saldoTotal > 0 ? mxn(saldoTotal) : 'Al corriente', x + 16, yR + 24);
    doc.font('Helvetica').fontSize(10).fillColor(COLOR.tinta)
      .text(saldoTotal > 0 ? `${mesesDebe} mes${mesesDebe === 1 ? '' : 'es'} con adeudo` : 'No tiene meses pendientes', x + 16, yR + 12, { width: ancho - 32, align: 'right' })
      .text(`Pagado en el periodo: ${mxn(totalPagado)}`, x + 16, yR + 30, { width: ancho - 32, align: 'right' });
    doc.y = yR + 74; doc.x = x;

    // Desglose mensual
    doc.font('Helvetica-Bold').fontSize(11).fillColor(COLOR.tinta).text('Detalle por mes', x, doc.y);
    doc.moveDown(0.4);
    const cols = [x, x + 150, x + 240, x + 330, x + 410];
    const cabecera = (yy) => {
      doc.rect(x, yy, ancho, 20).fill(COLOR.fondo);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(COLOR.gris);
      doc.text('Mes', cols[0] + 8, yy + 6);
      doc.text('Esperado', cols[1], yy + 6, { width: 80, align: 'right' });
      doc.text('Pagado', cols[2], yy + 6, { width: 80, align: 'right' });
      doc.text('Saldo', cols[3], yy + 6, { width: 70, align: 'right' });
      doc.text('Estado', cols[4] + 12, yy + 6);
    };
    let y = doc.y;
    cabecera(y); y += 20;
    const etiqueta = { completo: ['Pagado', COLOR.verde], parcial: ['Pago parcial', COLOR.ambar], sin_pago: ['Sin pago', COLOR.rojo], pendiente: ['Aún no vence', COLOR.gris] };
    for (const m of desglose) {
      if (y > doc.page.height - 110) { doc.addPage(); y = 50; cabecera(y); y += 20; }
      const [txt, col] = etiqueta[m.estado] || ['—', COLOR.gris];
      doc.font('Helvetica').fontSize(10).fillColor(COLOR.tinta);
      doc.text(mesTxt(m.periodo.slice(0, 7)), cols[0] + 8, y + 6);
      doc.text(mxn(m.esperado), cols[1], y + 6, { width: 80, align: 'right' });
      doc.text(mxn(m.pagado), cols[2], y + 6, { width: 80, align: 'right' });
      doc.text(m.saldo > 0 ? mxn(m.saldo) : '—', cols[3], y + 6, { width: 70, align: 'right' });
      doc.font('Helvetica-Bold').fillColor(col).text(txt, cols[4] + 12, y + 6);
      y += 24;
      doc.moveTo(x, y).lineTo(x + ancho, y).lineWidth(0.5).strokeColor(COLOR.linea).stroke();
    }
    if (Number(c.adeudo_manual_meses) > 0) {
      doc.font('Helvetica').fontSize(9).fillColor(COLOR.gris).text(
        `Además tiene ${c.adeudo_manual_meses} mes(es) de adeudo anterior (${mxn(manual)})${c.adeudo_manual_detalle ? `: ${c.adeudo_manual_detalle}` : ''}.`,
        x, y + 8, { width: ancho });
      y = doc.y;
    }

    // Pagos recientes
    if (pagos.length) {
      y += 18;
      if (y > doc.page.height - 190) { doc.addPage(); y = 50; }
      doc.font('Helvetica-Bold').fontSize(11).fillColor(COLOR.tinta).text('Pagos registrados', x, y);
      y = doc.y + 6;
      for (const p of pagos.slice(0, 14)) {
        if (y > doc.page.height - 110) { doc.addPage(); y = 50; }
        doc.font('Helvetica').fontSize(9.5).fillColor(COLOR.tinta);
        doc.text(fechaTxt(p.fecha_pago), x + 8, y, { width: 170 });
        doc.text(`Mes de ${mesTxt(p.periodo)}`, x + 185, y, { width: 150 });
        doc.text(metodoTxt(p.metodo_pago), x + 335, y, { width: 70 });
        doc.font('Helvetica-Bold').text(mxn(p.monto), x + 400, y, { width: ancho - 400, align: 'right' });
        y += 17;
      }
    }

    pie(doc, x, ancho, [
      'Informativo. Los montos corresponden a los pagos registrados en el sistema a la fecha indicada.',
      `¿Dudas con tu cuenta? ${NEGOCIO.nombre} · WhatsApp ${NEGOCIO.whatsapp} · ${NEGOCIO.web}`
    ]);
    doc.end();
  } catch (err) {
    console.error('Error en estadoCuenta:', err);
    if (!res.headersSent) res.status(500).json({ error: 'No se pudo generar el estado de cuenta.' });
  }
}

module.exports = { comprobantePago, comprobantePublico, estadoCuenta };
