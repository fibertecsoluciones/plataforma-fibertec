const db = require('../config/db');
const XLSX = require('xlsx');

// ==========================================================
// DEUDORES POR MES
//
// Lista los clientes que no tienen pagado completo un mes en particular (por ejemplo, octubre).
// Usa la MISMA regla que el desglose mes a mes de cada cliente:
//  · Cuentan clientes ACTIVOS y SUSPENDIDOS (los dados de baja no).
//  · Un cliente solo puede deber meses desde su fecha de inicio de conteo (o de alta). Quien está en
//    mes gratis no debe ese mes.
//  · Debe el mes si lo pagado en ese mes (sumando todos sus abonos) es menor al precio de su plan.
//  · El mes en curso solo cuenta como deuda si ya pasó su fecha límite (día de pago + tolerancia).
// No incluye los adeudos "manuales" capturados a mano (esos no están ligados a un mes).
// ==========================================================

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const etiquetaMes = (clave) => { const [a, m] = clave.split('-'); return `${MESES[Number(m) - 1]} de ${a}`; };
const redondear = (n) => Math.round(Number(n || 0) * 100) / 100;

function pedirError(mensaje, status = 400) { const e = new Error(mensaje); e.status = status; return e; }

async function consultar(query) {
  const mes = String(query.mes || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw pedirError('Elige un mes válido.');
  const zonaId = query.zona_id ? Number(query.zona_id) : null;
  if (query.zona_id && (!Number.isInteger(zonaId) || zonaId <= 0)) throw pedirError('La zona no es válida.');

  const ref = await db.query(
    `SELECT date_trunc('month', (now() AT TIME ZONE 'America/Mexico_City'))::date AS mes_actual,
            (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy`
  );
  const fechaMes = `${mes}-01`;
  const claveActual = new Date(ref.rows[0].mes_actual).toISOString().slice(0, 7);
  const [aA, mA] = claveActual.split('-').map(Number);
  const [aM, mM] = mes.split('-').map(Number);
  const distancia = (aA * 12 + mA) - (aM * 12 + mM);
  if (distancia < 0) throw pedirError('Ese mes todavía no llega.');
  if (distancia > 23) throw pedirError('Solo se pueden consultar los últimos 24 meses.');

  const filas = await db.query(
    `WITH ref AS (
       SELECT $1::date AS mes,
              date_trunc('month', (now() AT TIME ZONE 'America/Mexico_City'))::date AS mes_actual,
              (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy
     ),
     pagado AS (
       SELECT cliente_id, SUM(monto)::numeric(12,2) AS pagado
       FROM pagos WHERE date_trunc('month', periodo)::date = $1::date GROUP BY cliente_id
     )
     SELECT c.id, c.cliente_id AS codigo, c.nombre, c.telefono, c.telefono_alt, c.estado AS estado_cliente,
            z.id AS zona_id, z.nombre AS zona, p.nombre AS plan, p.precio,
            COALESCE(pg.pagado, 0) AS pagado,
            (SELECT COUNT(*) FROM pagos x WHERE x.cliente_id = c.id AND date_trunc('month', x.periodo)::date = $1::date)::int AS abonos
     FROM clientes c
     JOIN zonas z ON z.id = c.zona_id
     JOIN planes p ON p.id = c.plan_id
     CROSS JOIN ref r
     LEFT JOIN pagado pg ON pg.cliente_id = c.id
     WHERE c.estado IN ('activo', 'suspendido')
       AND date_trunc('month', COALESCE(c.fecha_inicio_conteo, c.fecha_alta))::date <= r.mes
       AND COALESCE(pg.pagado, 0) < p.precio
       AND ($2::int IS NULL OR c.zona_id = $2::int)
       AND NOT (
         r.mes = r.mes_actual
         AND r.hoy < ((r.mes + (LEAST(c.dia_pago, EXTRACT(day FROM (r.mes + interval '1 month - 1 day'))::int) - 1) * interval '1 day'
                       + c.dias_tolerancia * interval '1 day')::date)
       )
     ORDER BY z.nombre, c.nombre`,
    [fechaMes, zonaId]
  );

  const clientes = filas.rows.map(f => {
    const precio = Number(f.precio), pagado = Number(f.pagado);
    return {
      id: f.id, codigo: f.codigo, nombre: f.nombre, telefono: f.telefono, telefono_alt: f.telefono_alt,
      estado_cliente: f.estado_cliente, zona_id: f.zona_id, zona: f.zona, plan: f.plan,
      esperado: redondear(precio), pagado: redondear(pagado), falta: redondear(precio - pagado),
      estado: pagado > 0 ? 'parcial' : 'sin_pago', abonos: f.abonos
    };
  });

  return {
    mes, etiqueta: etiquetaMes(mes),
    es_mes_actual: mes === claveActual,
    resumen: {
      clientes: clientes.length,
      sin_pago: clientes.filter(c => c.estado === 'sin_pago').length,
      parcial: clientes.filter(c => c.estado === 'parcial').length,
      falta_total: redondear(clientes.reduce((a, c) => a + c.falta, 0))
    },
    clientes
  };
}

async function deudores(req, res) {
  try {
    res.json(await consultar(req.query));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('Error en deudores:', err);
    res.status(500).json({ error: 'No se pudo consultar los deudores.' });
  }
}

async function deudoresExcel(req, res) {
  try {
    const d = await consultar(req.query);
    const filas = [['ID', 'Cliente', 'Zona', 'Teléfono', 'Teléfono 2', 'Plan', 'Estado del cliente', 'Debe el mes', 'Precio del plan', 'Pagado', 'Falta']];
    d.clientes.forEach(c => filas.push([
      c.codigo || '', c.nombre, c.zona, c.telefono || '', c.telefono_alt || '', c.plan,
      c.estado_cliente === 'suspendido' ? 'Suspendido' : 'Activo',
      c.estado === 'parcial' ? 'Pago parcial' : 'Sin pago', c.esperado, c.pagado, c.falta
    ]));
    filas.push([]);
    filas.push(['TOTAL', `${d.resumen.clientes} cliente(s)`, '', '', '', '', '', '', '', '', d.resumen.falta_total]);
    const hoja = XLSX.utils.aoa_to_sheet(filas);
    hoja['!cols'] = [{ wch: 10 }, { wch: 34 }, { wch: 20 }, { wch: 16 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 12 }];
    for (let r = 1; r < filas.length; r++) for (const c of [8, 9, 10]) {
      const celda = hoja[XLSX.utils.encode_cell({ r, c })];
      if (celda && celda.t === 'n') celda.z = '"$"#,##0.00';
    }
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, `Deben ${d.mes}`);
    const buffer = XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="deudores_${d.mes}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('Error en deudoresExcel:', err);
    res.status(500).json({ error: 'No se pudo generar el Excel.' });
  }
}

module.exports = { deudores, deudoresExcel };
