(async function () {
  const usuario = protegerPagina(['admin', 'cobranza']);
  if (!usuario) return;

  renderLayout('pagos', 'Pagos');
  const cont = document.getElementById('pagina-contenido');
  const esAdmin = usuario.rol === 'admin';
  const esCobranza = usuario.rol === 'cobranza'; // solo registra y consulta pagos: no elimina, no ve el listado general

  // Cobranza con "Ocultar montos": no ve ninguna cantidad y el sistema cobra solo lo que falta del mes.
  // Se pregunta al servidor (no a la sesión guardada) para que el cambio aplique sin volver a entrar.
  let sinMontos = false;
  if (esCobranza) {
    try { sinMontos = !!(await API.get('/api/auth/perfil')).usuario.ocultar_montos; } catch (e) { sinMontos = true; }
  }

  const params = new URLSearchParams(window.location.search);
  const clienteIdPk = params.get('cliente');

  // Botón "Regresar": vuelve a la página de donde se entró (Clientes, Solicitudes,
  // campana de adeudos…). Si se abrió directo (sin historial interno), va a Clientes.
  const BOTON_REGRESAR = `<div style="margin-bottom:12px;"><button class="btn btn-secundario btn-sm" data-regresar>← Regresar</button></div>`;
  cont.addEventListener('click', (e) => {
    if (!e.target.closest('[data-regresar]')) return;
    const vieneDeLaApp = document.referrer && new URL(document.referrer).origin === window.location.origin;
    if (vieneDeLaApp && window.history.length > 1) window.history.back();
    else window.location.href = esCobranza ? '/pagos.html' : '/clientes.html';
  });

  if (clienteIdPk) {
    await vistaClienteEspecifico(clienteIdPk);
  } else if (esCobranza) {
    await vistaBuscador();
  } else {
    await vistaGeneral();
  }

  // ==========================================================
  // VISTA (cobranza): buscar a un cliente para ver sus pagos / registrar uno
  // ==========================================================
  async function vistaBuscador() {
    cont.innerHTML = `
      <div class="tarjeta">
        <div class="tarjeta-cuerpo">
          <input type="text" id="cb-buscar" placeholder="Buscar cliente por nombre o folio…" style="width:100%; padding:10px 12px; border:1px solid var(--borde); border-radius:6px;" autocomplete="off" />
        </div>
      </div>
      <div class="tarjeta"><div class="tarjeta-cuerpo tabla-envoltura" id="cb-resultados"><div class="cargando">Cargando…</div></div></div>
    `;
    const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    async function buscar(q) {
      const caja = document.getElementById('cb-resultados');
      try {
        const lista = await API.get('/api/clientes' + (q ? '?q=' + encodeURIComponent(q) : ''));
        if (!lista.length) { caja.innerHTML = `<div class="estado-vacio">No se encontraron clientes.</div>`; return; }
        caja.innerHTML = `
          <table class="tabla">
            <thead><tr><th>Folio</th><th>Cliente</th><th>Plan</th><th>Pago</th><th>Adeudo</th><th></th></tr></thead>
            <tbody>
              ${lista.map(c => `
                <tr>
                  <td data-label="Folio"><span class="folio">${esc(c.cliente_id)}</span></td>
                  <td class="celda-tarjeta-titulo"><div class="celda-principal">${esc(c.nombre)}</div><div class="celda-meta">${esc(c.zona)}</div></td>
                  <td data-label="Plan">${esc(c.plan)}${sinMontos ? '' : ' · ' + mxn(c.precio)}</td>
                  <td data-label="Pago"><span class="semaforo ${c.semaforo}">${ETIQUETA_SEMAFORO[c.semaforo]}</span><div class="celda-meta">Día ${c.dia_pago}</div></td>
                  <td data-label="Adeudo">${c.meses_adeudados > 0 ? `<span class="pill baja">${c.meses_adeudados} mes${c.meses_adeudados > 1 ? 'es' : ''}</span>${sinMontos ? '' : `<div class="celda-meta">${mxn(c.saldo_pendiente)}</div>`}` : '<span class="texto-gris">Al día</span>'}</td>
                  <td class="celda-acciones-movil"><a class="btn btn-verde btn-sm" href="/pagos.html?cliente=${c.cliente_id_pk}">Pagos</a></td>
                </tr>`).join('')}
            </tbody>
          </table>`;
      } catch (err) { caja.innerHTML = `<div class="error-msg">${esc(err.message)}</div>`; }
    }
    let t;
    document.getElementById('cb-buscar').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => buscar(e.target.value.trim()), 300); });
    await buscar('');
  }

  // ==========================================================
  // VISTA: pagos recientes de todos los clientes
  // ==========================================================
  async function vistaGeneral() {
    cont.innerHTML = `
      <div class="tarjeta">
        <div class="tarjeta-cabecera">
          <h3>Pagos registrados recientemente</h3>
        </div>
        <div class="tarjeta-cuerpo tabla-envoltura" id="tabla-pagos">
          <div class="cargando">Cargando…</div>
        </div>
      </div>
      <p class="texto-gris">Tip: entra a un cliente desde <a href="/clientes.html">Clientes</a> para ver su historial mes a mes y registrar un pago.</p>
    `;

    try {
      const pagos = await API.get('/api/pagos');
      const tabla = document.getElementById('tabla-pagos');
      if (!pagos.length) {
        tabla.innerHTML = `<div class="estado-vacio">Aún no hay pagos registrados.</div>`;
        return;
      }
      tabla.innerHTML = `
        <table class="tabla">
          <thead><tr><th>Folio</th><th>Cliente</th><th>Periodo</th><th>Monto</th><th>Fecha de pago</th><th>Método</th><th>Excepción</th></tr></thead>
          <tbody>
            ${pagos.map(p => `
              <tr>
                <td data-label="Folio"><span class="folio">${p.folio}</span></td>
                <td class="celda-tarjeta-titulo">${p.cliente_nombre}</td>
                <td data-label="Periodo">${mesLegible(p.periodo)}</td>
                <td data-label="Monto">${mxn(p.monto)}</td>
                <td data-label="Fecha de pago">${fechaCorta(p.fecha_pago)}</td>
                <td data-label="Método">${p.metodo_pago}</td>
                <td data-label="Excepción">${p.es_excepcion ? `<span class="pill suspendido">${p.meses_cubiertos} meses en 1 pago</span>` : '—'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    } catch (err) {
      document.getElementById('tabla-pagos').innerHTML = `<div class="error-msg">${err.message}</div>`;
    }
  }

  // ==========================================================
  // VISTA: historial de un cliente + registrar pago
  // ==========================================================
  async function vistaClienteEspecifico(id) {
    cont.innerHTML = `<div class="cargando">Cargando cliente…</div>`;

    try {
      const cliente = await API.get(`/api/clientes/${id}`);
      const historial = await API.get(`/api/pagos/cliente/${id}`);
      const { desglose } = await API.get(`/api/pagos/cliente/${id}/desglose`);

      cont.innerHTML = `
        ${BOTON_REGRESAR}
        <div class="tarjeta">
          <div class="tarjeta-cuerpo flex-entre" style="flex-wrap:wrap; gap:14px;">
            <div>
              <div class="flex-gap" style="margin-bottom:6px;">
                <span class="folio">${cliente.cliente_id}</span>
                <h3 style="margin:0;">${cliente.nombre}</h3>
                ${cliente.meses_adeudados > 0 ? `<span class="pill baja">Debe ${cliente.meses_adeudados} mes${cliente.meses_adeudados > 1 ? 'es' : ''}${sinMontos ? '' : ' — ' + mxn(cliente.saldo_pendiente)}</span>` : `<span class="pill activo">Al día</span>`}
              </div>
              <div class="texto-gris">${cliente.zona_nombre} · Plan ${cliente.plan_nombre}${sinMontos ? '' : ' (' + mxn(cliente.precio) + ')'} · Día de pago ${cliente.dia_pago}</div>
              ${cliente.adeudo_manual_meses > 0 ? `<div class="texto-gris" style="font-size:12px; margin-top:4px;">📌 Incluye ${cliente.adeudo_manual_meses} mes(es) capturados a mano${cliente.adeudo_manual_detalle ? ': ' + cliente.adeudo_manual_detalle : ''}</div>` : ''}
              ${cliente.estado === 'suspendido' && cliente.fecha_suspension ? `<div class="texto-gris" style="font-size:12px; margin-top:4px;">🧊 Suspendido desde ${fechaCorta(cliente.fecha_suspension)} — el adeudo está congelado desde esa fecha (no le siguen sumando meses nuevos mientras siga suspendido).</div>` : ''}
            </div>
            <div class="flex-gap" style="flex-wrap:wrap;">
              ${sinMontos ? '' : '<button class="btn btn-secundario" id="btn-estado-cuenta">📄 Estado de cuenta</button>'}
              <button class="btn btn-verde" id="btn-registrar-pago">+ Registrar pago</button>
            </div>
          </div>
        </div>

        ${cliente.costo_instalacion_acordado ? (() => {
          const costoInst = Number(cliente.costo_instalacion_acordado);
          const pagadoInst = Number(cliente.instalacion_pagada || 0);
          const saldoInst = Math.max(costoInst - pagadoInst, 0);
          return `
            <div class="tarjeta">
              <div class="tarjeta-cabecera">
                <h3>🔧 Instalación</h3>
                ${esAdmin ? `<button class="btn btn-secundario btn-sm" id="btn-abono-instalacion">+ Registrar abono</button>` : ''}
              </div>
              <div class="tarjeta-cuerpo">
                <div class="grid-kpi" style="margin-bottom:0;">
                  <div class="kpi borde-azul"><div class="kpi-etiqueta">Costo acordado</div><div class="kpi-valor" style="font-size:19px;">${mxn(costoInst)}</div></div>
                  <div class="kpi borde-verde"><div class="kpi-etiqueta">Pagado</div><div class="kpi-valor" style="font-size:19px;">${mxn(pagadoInst)}</div></div>
                  <div class="kpi ${saldoInst > 0 ? 'borde-rojo' : 'borde-verde'}"><div class="kpi-etiqueta">Saldo pendiente</div><div class="kpi-valor" style="font-size:19px;">${saldoInst > 0 ? mxn(saldoInst) : '¡Liquidada! ✅'}</div></div>
                </div>
              </div>
            </div>
          `;
        })() : ''}

        <div class="tarjeta">
          <div class="tarjeta-cabecera">
            <h3>Desglose mensual</h3>
            <span class="texto-gris" style="font-size:12px;">Últimos 12 meses (o desde su alta, lo que sea más corto)</span>
          </div>
          <div class="tarjeta-cuerpo tabla-envoltura">
            <table class="tabla">
              <thead><tr><th>Mes</th>${sinMontos ? '' : '<th>Esperado</th><th>Pagado</th><th>Saldo</th>'}<th>Estado</th></tr></thead>
              <tbody>
                ${desglose.map(m => `
                  <tr>
                    <td class="celda-tarjeta-titulo">${mesLegible(m.periodo)}${m.esMesActual ? ' <span class="texto-gris" style="font-size:11px;">(mes actual)</span>' : ''}</td>
                    ${sinMontos ? '' : `
                    <td data-label="Esperado">${mxn(m.esperado)}</td>
                    <td data-label="Pagado">${mxn(m.pagado)}${m.abonos > 1 ? ` <span class="texto-gris" style="font-size:11px;">(${m.abonos} abonos)</span>` : ''}</td>
                    <td data-label="Saldo">${m.saldo > 0 ? mxn(m.saldo) : '—'}</td>`}
                    <td data-label="Estado">
                      ${m.estado === 'completo' ? '<span class="pill activo">Completo</span>' : ''}
                      ${m.estado === 'parcial' ? '<span class="pill suspendido">Parcial</span>' : ''}
                      ${m.estado === 'sin_pago' ? '<span class="pill baja">Sin pago</span>' : ''}
                      ${m.estado === 'pendiente' ? '<span class="pill">Pendiente (aún no vence)</span>' : ''}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="tarjeta">
          <div class="tarjeta-cabecera"><h3>Historial de abonos (todos los registros individuales)</h3></div>
          <div class="tarjeta-cuerpo tabla-envoltura">
            ${historial.length ? `
              <table class="tabla">
                <thead><tr><th>Periodo</th>${sinMontos ? '' : '<th>Monto</th>'}<th>Fecha de pago</th><th>Método</th><th>Excepción</th><th>Registró</th>${sinMontos ? '' : '<th></th>'}${esAdmin ? '<th></th>' : ''}</tr></thead>
                <tbody>
                  ${historial.map(p => `
                    <tr>
                      <td class="celda-tarjeta-titulo">${mesLegible(p.periodo)}</td>
                      ${sinMontos ? '' : `<td data-label="Monto">${mxn(p.monto)}</td>`}
                      <td data-label="Fecha de pago">${fechaCorta(p.fecha_pago)}</td>
                      <td data-label="Método">${p.metodo_pago}</td>
                      <td data-label="Excepción">${p.es_excepcion ? `<span class="pill suspendido">Pago de ${p.meses_cubiertos} meses</span>` : '—'}</td>
                      <td data-label="Registró">${p.registrado_por_nombre || '—'}</td>
                      ${sinMontos ? '' : `<td class="celda-acciones-movil" style="white-space:nowrap;">
                        <button class="btn btn-secundario btn-sm" data-comprobante="${p.id}" title="Descargar comprobante en PDF">📄 Comprobante</button>
                        ${enlaceWhatsAppPago(cliente, p) ? `<a class="btn btn-secundario btn-sm" href="${enlaceWhatsAppPago(cliente, p)}" target="_blank" rel="noopener" title="Abrir WhatsApp con el mensaje y la liga del comprobante">WhatsApp</a>` : ''}
                      </td>`}
                      ${esAdmin ? `<td class="celda-acciones-movil"><button class="btn btn-peligro btn-sm" data-borrar="${p.id}">Eliminar</button></td>` : ''}
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            ` : `<div class="estado-vacio">Este cliente aún no tiene pagos registrados.</div>`}
          </div>
        </div>

        <div id="modal-contenedor"></div>
      `;

      cont.querySelectorAll('[data-borrar]').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!confirm('¿Eliminar este pago? Esta acción no se puede deshacer.')) return;
          try {
            await API.del(`/api/pagos/${btn.dataset.borrar}`);
            vistaClienteEspecifico(id);
          } catch (err) { alert(err.message); }
        });
      });

      cont.querySelectorAll('[data-comprobante]').forEach(btn => {
        btn.addEventListener('click', () => previsualizarPDF(`/api/pagos/${btn.dataset.comprobante}/comprobante`, `comprobante_${cliente.cliente_id}_${btn.dataset.comprobante}.pdf`, 'Comprobante de pago', btn));
      });

      const btnEstado = document.getElementById('btn-estado-cuenta');
      if (btnEstado) btnEstado.addEventListener('click', () => previsualizarPDF(`/api/pagos/cliente/${id}/estado-cuenta`, `estado_cuenta_${cliente.cliente_id}.pdf`, 'Estado de cuenta', btnEstado));

      const btnRegistrar = document.getElementById('btn-registrar-pago');
      if (btnRegistrar) {
        btnRegistrar.addEventListener('click', () => abrirModalPago(cliente, id));
      }

      const btnAbonoInstalacion = document.getElementById('btn-abono-instalacion');
      if (btnAbonoInstalacion) {
        btnAbonoInstalacion.addEventListener('click', () => abrirModalAbonoInstalacion(cliente, id));
      }
    } catch (err) {
      cont.innerHTML = `${BOTON_REGRESAR}<div class="error-msg">${err.message}</div>`;
    }
  }

  function abrirModalAbonoInstalacion(cliente, clientePk) {
    const modalCont = document.getElementById('modal-contenedor');
    modalCont.innerHTML = `
      <div class="modal-fondo">
        <div class="modal">
          <div class="modal-cabecera">
            <h3>🔧 Registrar abono de instalación — ${cliente.nombre}</h3>
            <button class="cerrar-modal" id="cerrar-modal">&times;</button>
          </div>
          <div class="modal-cuerpo">
            <div id="error-abono-inst" class="error-msg oculto"></div>
            <div class="grid-formulario">
              <div class="campo">
                <label>Monto de este abono</label>
                <input type="number" id="ai-monto" min="0" step="0.01" required />
              </div>
              <div class="campo">
                <label>Fecha</label>
                <input type="date" id="ai-fecha" value="${new Date().toISOString().slice(0, 10)}" />
              </div>
              <div class="campo ancho-total">
                <label>Notas (opcional)</label>
                <input type="text" id="ai-notas" placeholder="Ej. Abono 2 de 3" />
              </div>
            </div>
          </div>
          <div class="modal-pie">
            <button class="btn btn-secundario" id="cancelar-abono-inst">Cancelar</button>
            <button class="btn btn-primario" id="guardar-abono-inst">Guardar abono</button>
          </div>
        </div>
      </div>
    `;

    const cerrar = () => { modalCont.innerHTML = ''; };
    document.getElementById('cerrar-modal').addEventListener('click', cerrar);
    document.getElementById('cancelar-abono-inst').addEventListener('click', cerrar);

    document.getElementById('guardar-abono-inst').addEventListener('click', async () => {
      const errorBox = document.getElementById('error-abono-inst');
      const monto = document.getElementById('ai-monto').value;
      if (!monto || Number(monto) <= 0) {
        errorBox.textContent = 'El monto es obligatorio.';
        errorBox.classList.remove('oculto');
        return;
      }
      try {
        const categorias = await API.get('/api/catalogos/ingresos-categorias');
        const categoriaInstalacion = categorias.find(c => c.nombre === 'Instalación');

        const formData = new FormData();
        formData.append('concepto', `Instalación — ${cliente.nombre}`);
        if (categoriaInstalacion) formData.append('categoria_id', categoriaInstalacion.id);
        formData.append('monto', monto);
        formData.append('fecha', document.getElementById('ai-fecha').value);
        formData.append('cliente_folio', cliente.cliente_id);
        formData.append('notas', document.getElementById('ai-notas').value.trim());

        await API.solicitarConArchivo('/api/finanzas/ingresos-extra', formData, 'POST');
        cerrar();
        vistaClienteEspecifico(clientePk);
      } catch (err) {
        errorBox.textContent = err.message;
        errorBox.classList.remove('oculto');
      }
    });
  }

  function abrirModalPago(cliente, clientePk) {
    const hoy = new Date();
    const periodoActual = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;

    const modalCont = document.getElementById('modal-contenedor');
    modalCont.innerHTML = `
      <div class="modal-fondo">
        <div class="modal">
          <div class="modal-cabecera">
            <h3>Registrar pago — ${cliente.nombre}</h3>
            <button class="cerrar-modal" id="cerrar-modal">&times;</button>
          </div>
          <div class="modal-cuerpo">
            <div id="error-pago" class="error-msg oculto"></div>
            <div class="grid-formulario">
              <div class="campo">
                <label>Mes que cubre este pago</label>
                <input type="month" id="p-periodo" value="${periodoActual}" required />
              </div>
              ${sinMontos ? `
              <div class="campo">
                <label>Monto recibido</label>
                <input type="number" id="p-monto" min="0.01" step="0.01" placeholder="¿Cuánto te dio el cliente?" required />
                <div class="texto-gris" style="font-size:11.5px; margin-top:4px;">Escribe exactamente lo que recibiste. Si pagó varios meses juntos, avísale al administrador.</div>
              </div>` : `
              <div class="campo">
                <label>Meses cubiertos en esta exhibición</label>
                <select id="p-meses">
                  <option value="1">1 mes (pago normal)</option>
                  <option value="2">2 meses (excepción)</option>
                  <option value="3">3 meses (excepción máxima)</option>
                </select>
              </div>
              <div class="campo">
                <label>Monto total pagado</label>
                <input type="number" id="p-monto" min="0" step="0.01" value="${cliente.precio}" required />
                <div class="texto-gris" style="font-size:11.5px; margin-top:4px;">
                  ¿Solo te dio una parte? Cambia este monto por lo que sí pagó — el sistema lo marcará como
                  "parcial" y podrás registrar el resto después, para el mismo mes, cuando te complete.
                </div>
              </div>`}
              <div class="campo">
                <label>Método de pago</label>
                <select id="p-metodo">
                  <option value="efectivo">Efectivo</option>
                  <option value="transferencia">Transferencia</option>
                  <option value="deposito">Depósito</option>
                  <option value="tarjeta">Tarjeta</option>
                </select>
              </div>
              <div class="campo">
                <label>Fecha de pago</label>
                <input type="date" id="p-fecha" value="${hoy.toISOString().slice(0, 10)}" />
              </div>
              <div class="campo ancho-total">
                <label>Notas (motivo de la excepción, etc.)</label>
                <textarea id="p-notas" rows="2" placeholder="Ej: cliente solicitó cubrir 2 meses por viaje de trabajo"></textarea>
              </div>
            </div>
            <div id="aviso-excepcion" class="oculto" style="margin-top:10px; padding:10px 12px; background:var(--sem-amarillo-bg); color:var(--sem-amarillo); border-radius:6px; font-size:13px;">
              Estás registrando un pago que cubre varios meses de una sola vez. El monto se dividirá entre los meses cubiertos automáticamente.
            </div>
          </div>
          <div class="modal-pie">
            <button class="btn btn-secundario" id="cancelar-pago">Cancelar</button>
            <button class="btn btn-primario" id="guardar-pago">Guardar pago</button>
          </div>
        </div>
      </div>
    `;

    const cerrar = () => { modalCont.innerHTML = ''; };
    document.getElementById('cerrar-modal').addEventListener('click', cerrar);
    document.getElementById('cancelar-pago').addEventListener('click', cerrar);

    const selectMeses = document.getElementById('p-meses');
    const inputMonto = document.getElementById('p-monto');
    if (selectMeses) selectMeses.addEventListener('change', () => {
      const meses = Number(selectMeses.value);
      document.getElementById('aviso-excepcion').classList.toggle('oculto', meses <= 1);
      inputMonto.value = (Number(cliente.precio) * meses).toFixed(2);
    });

    document.getElementById('guardar-pago').addEventListener('click', async () => {
      const errorBox = document.getElementById('error-pago');
      const periodo = document.getElementById('p-periodo').value; // formato YYYY-MM
      const payload = {
        cliente_id: clientePk,
        periodo,
        monto: Number(inputMonto.value),
        ...(sinMontos ? {} : { meses_cubiertos: Number(selectMeses.value) }),
        metodo_pago: document.getElementById('p-metodo').value,
        fecha_pago: document.getElementById('p-fecha').value,
        notas: document.getElementById('p-notas').value.trim()
      };

      if (!periodo || !payload.monto) {
        errorBox.textContent = 'El mes y el monto son obligatorios.';
        errorBox.classList.remove('oculto');
        return;
      }

      try {
        await API.post('/api/pagos', payload);
        cerrar();
        vistaClienteEspecifico(clientePk);
      } catch (err) {
        errorBox.textContent = err.message;
        errorBox.classList.remove('oculto');
      }
    });
  }

  // Vista previa del PDF en una ventana: ahí se decide si se descarga o no.
  async function previsualizarPDF(ruta, nombreArchivo, titulo, boton) {
    if (boton) boton.disabled = true;
    let urlBlob;
    try {
      const resp = await fetch(API.base() + ruta, { headers: { Authorization: `Bearer ${API.token()}` } });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || 'No se pudo generar el documento.');
      }
      urlBlob = URL.createObjectURL(await resp.blob());
    } catch (err) {
      alert(err.message);
      if (boton) boton.disabled = false;
      return;
    }
    if (boton) boton.disabled = false;

    const fondo = document.createElement('div');
    fondo.className = 'modal-fondo';
    fondo.innerHTML = `
      <div class="modal" style="max-width:860px; width:96%; max-height:96vh; display:flex; flex-direction:column;">
        <div class="modal-cabecera">
          <h3>${titulo}</h3>
          <button class="btn btn-secundario btn-sm" data-cerrar aria-label="Cerrar">✕</button>
        </div>
        <div style="flex:1; min-height:0; padding:0 16px;">
          <iframe src="${urlBlob}#toolbar=0&navpanes=0" title="${titulo}" style="width:100%; height:68vh; border:1px solid var(--borde, #d9dee3); border-radius:8px; background:#f3f6f8;"></iframe>
          <div class="texto-gris" style="font-size:12px; margin-top:6px;">Si no ves el documento aquí (en algunos celulares), usa “Abrir en pestaña”.</div>
        </div>
        <div class="flex-gap" style="justify-content:flex-end; flex-wrap:wrap; padding:14px 16px;">
          <button class="btn btn-secundario" data-cerrar>Cerrar</button>
          <a class="btn btn-secundario" href="${urlBlob}" target="_blank" rel="noopener">Abrir en pestaña</a>
          <button class="btn btn-secundario oculto" data-compartir>📲 Compartir</button>
          <a class="btn btn-verde" href="${urlBlob}" download="${nombreArchivo}" data-descargar>⬇️ Descargar PDF</a>
        </div>
      </div>`;
    document.body.appendChild(fondo);

    const cerrar = () => { document.removeEventListener('keydown', alTeclear); fondo.remove(); setTimeout(() => URL.revokeObjectURL(urlBlob), 500); };
    const alTeclear = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', alTeclear);
    // "Compartir" (celulares y algunos navegadores): abre el menú del equipo con el PDF adjunto, ahí se elige WhatsApp
    try {
      const archivo = new File([await (await fetch(urlBlob)).blob()], nombreArchivo, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
        const btnCompartir = fondo.querySelector('[data-compartir]');
        btnCompartir.classList.remove('oculto');
        btnCompartir.addEventListener('click', async () => {
          try { await navigator.share({ files: [archivo], title: titulo }); } catch (e) { /* canceló */ }
        });
      }
    } catch (e) { /* sin soporte: el botón queda oculto */ }
    fondo.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', cerrar));
    fondo.addEventListener('click', (e) => { if (e.target === fondo) cerrar(); });
  }

  // Mensaje de WhatsApp listo para avisarle al cliente que se le recibió su pago
  function enlaceWhatsAppPago(cliente, p) {
    const dig = String(cliente.telefono || '').replace(/\D/g, '');
    if (dig.length < 10) return null;
    const numero = dig.length === 10 ? `52${dig}` : dig;
    const nombre = String(cliente.nombre || '').trim().split(/\s+/)[0];
    const texto = `Hola ${nombre}, recibimos tu pago de ${mxn(p.monto)} por el mes de ${mesLegible(p.periodo)}. Aquí puedes ver o descargar tu comprobante:\n${location.origin}/api/publico/comprobante/${p.grupo_pago}\n¡Gracias por tu pago! — FiberTec`;
    return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
  }

  function mesLegible(periodo) {
    const d = fechaLocalDesdeTexto(periodo);
    return d.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
  }
})();
