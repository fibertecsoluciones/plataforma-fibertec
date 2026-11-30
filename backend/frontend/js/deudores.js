(async function () {
  const usuario = protegerPagina(['admin']);
  if (!usuario) return;

  renderLayout('deudores', 'Deudores por mes');
  const cont = document.getElementById('pagina-contenido');

  const MESES_TXT = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const etiqueta = (clave) => { const [a, m] = clave.split('-'); return `${MESES_TXT[Number(m) - 1]} de ${a}`; };

  // Lista de meses: el actual y los 11 anteriores (más reciente primero)
  const hoy = new Date();
  const opcionesMes = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1);
    opcionesMes.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  let mes = opcionesMes[1];      // por defecto: el mes pasado
  let zonaId = '';
  let estado = 'todos';          // 'todos' | 'sin_pago' | 'parcial'
  let buscar = '';
  let datos = null;

  let zonas = [];
  try { zonas = (await API.get('/api/catalogos/zonas')).filter(z => z.activo !== false); } catch (e) { /* sin zonas: solo "todas" */ }

  const controles = `
    <select id="d-mes" aria-label="Mes">${opcionesMes.map((m, i) => `<option value="${m}" ${m === mes ? 'selected' : ''}>${etiqueta(m)}${i === 0 ? ' (mes en curso)' : ''}</option>`).join('')}</select>
    <select id="d-zona" aria-label="Zona"><option value="">Todas las zonas</option>${zonas.map(z => `<option value="${z.id}">${esc(z.nombre)}</option>`).join('')}</select>
    <button class="btn btn-secundario" id="d-excel">⬇️ Descargar Excel</button>`;
  const cabeceraAcciones = document.getElementById('ft-ph-acciones');
  const cabeceraSub = document.getElementById('ft-ph-sub');
  cont.innerHTML = `${cabeceraAcciones ? '' : `<div class="tarjeta"><div class="tarjeta-cuerpo flex-gap">${controles}</div></div>`}
    <div id="d-cuerpo"><div class="cargando">Cargando…</div></div>`;
  if (cabeceraAcciones) cabeceraAcciones.innerHTML = controles;
  if (cabeceraSub) cabeceraSub.textContent = 'Clientes que no tienen pagado completo el mes que elijas';

  document.getElementById('d-mes').addEventListener('change', (e) => { mes = e.target.value; cargar(); });
  document.getElementById('d-zona').addEventListener('change', (e) => { zonaId = e.target.value; cargar(); });
  document.getElementById('d-excel').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true;
    try { await API.descargarArchivo(`/api/deudores/excel?mes=${mes}${zonaId ? `&zona_id=${zonaId}` : ''}`, `deudores_${mes}.xlsx`); }
    catch (err) { alert(err.message); }
    btn.disabled = false;
  });

  async function cargar() {
    const cuerpo = document.getElementById('d-cuerpo');
    try {
      datos = await API.get(`/api/deudores?mes=${mes}${zonaId ? `&zona_id=${zonaId}` : ''}`);
      render();
    } catch (err) {
      cuerpo.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`;
    }
  }

  // Teléfono de México para WhatsApp: 10 dígitos -> se antepone 52
  function enlaceWhatsApp(c) {
    const dig = String(c.telefono || '').replace(/\D/g, '');
    if (dig.length < 10) return null;
    const numero = dig.length === 10 ? `52${dig}` : dig;
    const primerNombre = String(c.nombre || '').trim().split(/\s+/)[0];
    const texto = `Hola ${primerNombre}, te saludamos de FiberTec. Te recordamos que tienes pendiente el pago de tu internet del mes de ${etiqueta(datos.mes)} por ${mxn(c.falta)}. Si ya pagaste, ignora este mensaje. ¡Gracias!`;
    return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
  }

  function render() {
    const r = datos.resumen;
    const kpi = (clase, titulo, valor, sub) => `<div class="kpi ${clase}"><div class="kpi-etiqueta">${titulo}</div><div class="kpi-valor">${valor}</div><div class="texto-gris" style="font-size:11.5px; margin-top:2px;">${sub}</div></div>`;
    document.getElementById('d-cuerpo').innerHTML = `
      <div class="grid-kpi" style="grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr));">
        ${kpi(r.clientes ? 'borde-rojo' : 'borde-verde', `Clientes que deben ${esc(datos.etiqueta)}`, r.clientes, r.clientes ? 'con el mes sin pagar completo' : '¡Nadie debe este mes!')}
        ${kpi('borde-naranja', 'Monto pendiente', mxn(r.falta_total), 'suma de lo que falta de ese mes')}
        ${kpi('borde-rojo', 'Sin ningún pago', r.sin_pago, 'no han abonado nada')}
        ${kpi('borde-azul', 'Pago parcial', r.parcial, 'abonaron, pero no completaron')}
      </div>

      <div class="tarjeta">
        <div class="tarjeta-cuerpo flex-gap" style="flex-wrap:wrap;">
          <input type="search" id="d-buscar" placeholder="Buscar por nombre, ID o teléfono" value="${esc(buscar)}" style="max-width:300px;" aria-label="Buscar" />
          ${[['todos', 'Todos'], ['sin_pago', 'Sin pago'], ['parcial', 'Pago parcial']].map(([id, txt]) => `<button class="btn btn-sm ${estado === id ? 'btn-primario' : 'btn-secundario'}" data-estado="${id}">${txt}</button>`).join('')}
        </div>
        <div class="tabla-envoltura" id="d-tabla" style="padding:0 16px 8px;"></div>
      </div>

      <div class="tarjeta"><div class="tarjeta-cuerpo texto-gris" style="font-size:12.5px; line-height:1.6;">
        <b style="color:var(--tinta);">Cómo se calcula</b><br>
        Aparece quien <b>no tiene pagado completo</b> el mes elegido (suma de todos sus abonos de ese mes contra el precio de su plan). Cuentan clientes <b>activos y suspendidos</b>; los dados de baja no.
        Quien está en <b>mes gratis</b> no debe ese mes. El <b>mes en curso</b> solo se marca como deuda cuando ya pasó la fecha límite del cliente (día de pago + tolerancia).
        No incluye los <b>adeudos manuales</b> capturados a mano, porque no están ligados a un mes.
      </div></div>`;

    document.getElementById('d-buscar').addEventListener('input', (e) => { buscar = e.target.value; renderTabla(); });
    document.querySelectorAll('[data-estado]').forEach(b => b.addEventListener('click', () => {
      estado = b.dataset.estado;
      document.querySelectorAll('[data-estado]').forEach(x => { x.classList.toggle('btn-primario', x.dataset.estado === estado); x.classList.toggle('btn-secundario', x.dataset.estado !== estado); });
      renderTabla();
    }));
    renderTabla();
  }

  function renderTabla() {
    const q = buscar.trim().toLowerCase();
    const lista = datos.clientes.filter(c =>
      (estado === 'todos' || c.estado === estado) &&
      (!q || `${c.nombre} ${c.codigo || ''} ${c.telefono || ''}`.toLowerCase().includes(q)));
    const caja = document.getElementById('d-tabla');
    if (!lista.length) {
      caja.innerHTML = `<div class="estado-vacio">${datos.clientes.length ? 'Ningún cliente coincide con el filtro.' : `Todos los clientes tienen pagado ${esc(datos.etiqueta)}.`}</div>`;
      return;
    }
    caja.innerHTML = `<table class="tabla"><thead><tr>
      <th>Cliente</th><th>Zona</th><th>Teléfono</th><th>Plan</th><th>Pagó</th><th>Falta</th><th>Estado</th><th></th></tr></thead><tbody>
      ${lista.map(c => {
        const wa = enlaceWhatsApp(c);
        return `<tr>
          <td data-label="Cliente"><b>${esc(c.nombre)}</b><div class="celda-meta">${esc(c.codigo || '')}${c.estado_cliente === 'suspendido' ? ' · <span class="pill suspendido">Suspendido</span>' : ''}</div></td>
          <td data-label="Zona">${esc(c.zona)}</td>
          <td data-label="Teléfono">${esc(c.telefono || '—')}</td>
          <td data-label="Plan">${esc(c.plan)}<div class="celda-meta">${mxn(c.esperado)}</div></td>
          <td data-label="Pagó">${c.pagado > 0 ? mxn(c.pagado) : '<span class="texto-gris">—</span>'}</td>
          <td data-label="Falta"><b style="color:var(--sem-rojo);">${mxn(c.falta)}</b></td>
          <td data-label="Estado">${c.estado === 'parcial' ? '<span class="pill pago-parcial">Pago parcial</span>' : '<span class="pill baja">Sin pago</span>'}</td>
          <td data-label="" style="white-space:nowrap;">
            ${wa ? `<a class="btn btn-sm btn-secundario" href="${wa}" target="_blank" rel="noopener" title="Enviar recordatorio por WhatsApp">WhatsApp</a>` : ''}
            <a class="btn btn-sm btn-secundario" href="/pagos.html?cliente=${c.id}" title="Ver pagos del cliente">Pagos</a>
          </td></tr>`;
      }).join('')}
      </tbody></table>
      <div class="texto-gris" style="font-size:12px; padding:10px 0;">${lista.length} cliente${lista.length === 1 ? '' : 's'}</div>`;
  }

  cargar();
})();
