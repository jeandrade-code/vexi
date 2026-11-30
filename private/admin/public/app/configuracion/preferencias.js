// ==================================================================
// CONFIGURACIÓN — preferencias, geografía y tema
// ==================================================================

async function renderConfigPreferencias() {
  setView(
    t("cfg.prefs.title"),
    t("cfg.prefs.lede"),
    `<div id="cfg-preferencias">
       <section class="cfg-tema" id="cfg-idioma" aria-labelledby="cfg-idioma-title">
         <div class="cfg-tema-head">
           <h2 id="cfg-idioma-title">${t("ui.idioma")}</h2>
           <p class="hint">${t("cfg.lang_desc")}</p>
         </div>
         <div class="cfg-tema-opciones" role="group" aria-labelledby="cfg-idioma-title">
           <button type="button" class="cfg-tema-opcion" data-cfg-idioma="es" aria-pressed="${currentLang === "es"}">${t("cfg.lang_es")}</button>
           <button type="button" class="cfg-tema-opcion" data-cfg-idioma="en" aria-pressed="${currentLang === "en"}">${t("cfg.lang_en")}</button>
         </div>
       </section>
       <section class="cfg-tema" id="cfg-inicio" aria-labelledby="cfg-inicio-title">
         <div class="cfg-tema-head">
           <h2 id="cfg-inicio-title">${t("cfg.inicio.title")}</h2>
           <p class="hint">${t("cfg.inicio.desc")}</p>
         </div>
         <div class="cfg-tema-opciones" role="group" aria-labelledby="cfg-inicio-title">
           ${["no", "panel", "fondo"].map((modo) => `
             <button type="button" class="cfg-tema-opcion cfg-inicio-opcion"
                     data-cfg-inicio="${modo}" aria-pressed="false"
                     aria-describedby="cfg-inicio-${modo}-hint">
               <span>${t(`cfg.inicio.${modo}`)}</span>
               <small class="cfg-inicio-hint" id="cfg-inicio-${modo}-hint">${t(`cfg.inicio.${modo}_hint`)}</small>
             </button>
           `).join("")}
         </div>
         <p class="hint cfg-inicio-estado" id="cfg-inicio-estado" role="status" aria-live="polite"></p>
       </section>
       <section class="cfg-tema" id="cfg-geografia" aria-labelledby="cfg-geo-title">
         <div class="cfg-tema-head">
           <h2 id="cfg-geo-title">${t("cfg.geo.title")}</h2>
           <p class="hint">${t("cfg.geo.desc")}</p>
         </div>
         <div class="cfg-geo-grid">
           <div class="cfg-geo-campo">
             <label for="geo-zona">${t("cfg.geo.zona")}</label>
             <input class="input" id="geo-zona" list="geo-zonas" autocomplete="off"
               aria-describedby="geo-zona-hint" spellcheck="false" />
             <datalist id="geo-zonas">
               <option value="auto"></option>
               <option value="America/Mexico_City"></option>
               <option value="America/New_York"></option>
               <option value="America/Los_Angeles"></option>
               <option value="America/Bogota"></option>
               <option value="America/Argentina/Buenos_Aires"></option>
               <option value="Europe/Madrid"></option>
               <option value="UTC"></option>
             </datalist>
             <p class="hint" id="geo-zona-hint">${t("cfg.geo.zona_hint")}</p>
             <button type="button" class="btn btn-ghost btn-xs" id="geo-zona-auto">${icon("globe")}${t("cfg.geo.zona_auto")}</button>
           </div>
           <div class="cfg-geo-campo">
             <label for="geo-lat">${t("cfg.geo.lat")}</label>
             <input class="input mono" id="geo-lat" inputmode="decimal" autocomplete="off" />
           </div>
           <div class="cfg-geo-campo">
             <label for="geo-lng">${t("cfg.geo.lng")}</label>
             <input class="input mono" id="geo-lng" inputmode="decimal" autocomplete="off" />
           </div>
           <div class="cfg-geo-campo">
             <label for="geo-nombre">${t("cfg.geo.nombre")}</label>
             <input class="input" id="geo-nombre" maxlength="120" autocomplete="off" />
           </div>
           <div class="cfg-geo-actions">
             <button type="button" class="btn btn-ghost btn-xs" id="geo-detectar">${icon("pin")}${t("cfg.geo.detectar")}</button>
             <button type="button" class="btn btn-ghost btn-xs" id="geo-hora-actualizar">${icon("refresh")}${t("cfg.geo.actualizar")}</button>
           </div>
         </div>
         <p class="cfg-geo-hora" id="geo-hora" role="status" aria-live="polite"><span class="sk sk-line is-40" aria-hidden="true"></span><span class="sk-sr">${esc(t("org.cargando"))}</span></p>
         <p class="cfg-geo-estado" id="geo-estado" role="alert" hidden></p>
       </section>
       <div id="cfg-tema-holder"></div>
       <div id="cfg-holder">${cargandoSkeleton()}${skeletonTarjetas(2)}</div>
     </div>`,
    _cfgBotonVolver(),
    _trailConfig(t("cfg.prefs.title"))
  );
  _cfgConectarVolver();
  renderConfigThemeSelector();
  cargarGeografia();

  document.querySelectorAll("[data-cfg-idioma]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const lang = btn.getAttribute("data-cfg-idioma");
      if (lang === currentLang) return;
      try {
        await setLang(lang);
        toast(t("cfg.saved", { nombre: nombreAsistente }));
        renderConfigPreferencias();
      } catch (e) {
        toast(tError(e.message), true);
      }
    });
  });

  try {
    const filas = await api("/configuracion").then((lista) => {
      const completas = Array.isArray(lista) ? lista.slice() : [];
      for (const [clave, fila] of Object.entries(CONFIG_PREFERENCIAS_FALTANTES)) {
        if (!completas.some((f) => f?.clave === clave)) completas.push({ clave, ...fila });
      }
      return completas;
    });
    _filasCfg = filas;
    renderConfigInicioAutomatico(filas);
    const preferidas = CONFIG_PREFERENCIAS
      .map((clave) => filas.find((f) => f.clave === clave))
      .filter(Boolean);
    const holder = document.getElementById("cfg-holder");
    if (!holder) return;
    if (!preferidas.length) {
      holder.innerHTML = emptyState(t("cfg.empty"));
      return;
    }
    holder.innerHTML = _cfgTabla(preferidas, t("cfg.prefs.title"));
    _conectarControlesConfig();
  } catch (error) {
    renderConfigInicioAutomatico([]);
    const holder = document.getElementById("cfg-holder");
    if (holder) holder.innerHTML = `<div class="service-error" role="alert">${icon("triangleAlert")}<div><strong>${t("cfg.error")}</strong><p>${esc(tError(error.message))}</p></div></div>`;
  }
}

/* Tres estados: no arrancar, abrir el panel o quedar en la bandeja.
   El botón refleja la preferencia guardada; el texto de estado refleja lo
   que hay realmente en HKCU\Run (puede haber cambiado fuera del panel). */
async function renderConfigInicioAutomatico(filas) {
  const holder = document.getElementById("cfg-inicio");
  if (!holder) return;
  const botones = holder.querySelectorAll("[data-cfg-inicio]");
  const estadoEl = document.getElementById("cfg-inicio-estado");
  const guardado = String(filas.find((f) => f?.clave === "DESKTOP_START_MODE")?.valor || "no");
  const marcar = (modo) => botones.forEach((b) => {
    b.setAttribute("aria-pressed", String(b.getAttribute("data-cfg-inicio") === modo));
  });
  marcar(guardado);

  const mostrar = (estado) => {
    if (!estadoEl) return;
    if (!estado?.soportado) {
      estadoEl.textContent = t("cfg.inicio.no_windows");
      return;
    }
    const texto = estado.modo === "no" ? t("cfg.inicio.inactivo") : t("cfg.inicio.activo");
    estadoEl.textContent = t("cfg.inicio.estado", { estado: texto }) +
      (estado.guardado && estado.guardado !== estado.modo ? " " + t("cfg.inicio.desfasado") : "");
  };

  try {
    mostrar(await api("/configuracion/inicio-windows"));
  } catch { /* si falla la consulta, los botones siguen funcionando */ }

  botones.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const modo = btn.getAttribute("data-cfg-inicio");
      if (btn.getAttribute("aria-pressed") === "true") return;
      const anterior = holder.querySelector('[data-cfg-inicio][aria-pressed="true"]')?.getAttribute("data-cfg-inicio") || guardado;
      marcar(modo);
      try {
        const respuesta = await api("/configuracion/DESKTOP_START_MODE", {
          method: "PUT",
          body: JSON.stringify({ valor: modo }),
        });
        if (respuesta?.advertencia) {
          toast(respuesta.advertencia, true);
        } else {
          toast(t("cfg.inicio.guardado", { estado: t(`cfg.inicio.${modo}`) }));
        }
        if (respuesta?.inicioWindows) mostrar(respuesta.inicioWindows);
      } catch (error) {
        marcar(anterior);
        toast(tError(error.message), true);
      }
    });
  });
}

async function cargarGeografia() {
  const zona = document.getElementById("geo-zona");
  const lat = document.getElementById("geo-lat");
  const lng = document.getElementById("geo-lng");
  const nombre = document.getElementById("geo-nombre");
  const hora = document.getElementById("geo-hora");
  const estado = document.getElementById("geo-estado");
  if (!zona || !lat || !lng || !nombre || !hora || !estado) return;

  const avisar = (mensaje, esError) => {
    estado.textContent = mensaje || "";
    estado.hidden = !mensaje;
    estado.setAttribute("aria-invalid", esError ? "true" : "false");
  };

  const actualizarHora = async () => {
    try {
      const r = await api("/geografia/hora");
      hora.textContent = `${t("cfg.geo.hora")}: ${r.texto} · ${r.zona}`;
    } catch (e) {
      avisar(tError(e.message), true);
    }
  };

  const guardar = async (cambios) => {
    try {
      const r = await api("/geografia/detectar", { method: "POST", body: JSON.stringify(cambios) });
      avisar(t("cfg.geo.guardado"), false);
      [zona, lat, lng, nombre].forEach((el) => el.removeAttribute("aria-invalid"));
      await actualizarHora();
      return r.config;
    } catch (e) {
      avisar(tError(e.message), true);
      return null;
    }
  };

  try {
    const config = await api("/geografia/config");
    zona.value = config.zona || "auto";
    lat.value = config.latitud || "";
    lng.value = config.longitud || "";
    nombre.value = config.nombre || "";
    await actualizarHora();
  } catch (e) {
    avisar(tError(e.message), true);
    return;
  }

  document.getElementById("geo-zona-auto")?.addEventListener("click", async () => {
    zona.value = "auto";
    await guardar({ zona: "auto" });
  });
  document.getElementById("geo-hora-actualizar")?.addEventListener("click", actualizarHora);

  zona.addEventListener("change", async () => {
    const valor = zona.value.trim() || "auto";
    try {
      await api("/geografia/hora?zona=" + encodeURIComponent(valor));
    } catch (e) {
      zona.setAttribute("aria-invalid", "true");
      avisar(t("cfg.geo.error_zona"), true);
      return;
    }
    await guardar({ zona: valor });
  });

  const guardarCoordenadas = async () => {
    const a = Number(lat.value);
    const b = Number(lng.value);
    const valido = lat.value !== "" && lng.value !== "" &&
      Number.isFinite(a) && a >= -90 && a <= 90 &&
      Number.isFinite(b) && b >= -180 && b <= 180;
    if (!valido) {
      lat.setAttribute("aria-invalid", "true");
      lng.setAttribute("aria-invalid", "true");
      avisar(t("cfg.geo.error_coords"), true);
      return;
    }
    await guardar({ latitud: a, longitud: b });
  };
  lat.addEventListener("change", guardarCoordenadas);
  lng.addEventListener("change", guardarCoordenadas);
  nombre.addEventListener("change", async () => guardar({ nombre: nombre.value }));

  document.getElementById("geo-detectar")?.addEventListener("click", () => {
    avisar("", false);
    if (!navigator.geolocation) {
      avisar(t("cfg.geo.permiso"), true);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        lat.value = String(Number(pos.coords.latitude.toFixed(6)));
        lng.value = String(Number(pos.coords.longitude.toFixed(6)));
        if (!nombre.value.trim()) nombre.value = t("cfg.geo.detectada");
        const config = await guardar({
          latitud: lat.value,
          longitud: lng.value,
          nombre: nombre.value,
        });
        if (config) avisar(t("cfg.geo.guardado"), false);
      },
      () => avisar(t("cfg.geo.permiso"), true),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  });
}

/* SelectorLight/Dark/Auto. Es el único lugar donde se puede volver a
   "auto" después de usar el botón compacto de la barra lateral. */
function renderConfigThemeSelector() {
  const holder = document.getElementById("cfg-tema-holder");
  if (!holder || typeof THEME_OPTIONS === "undefined") return;
  const actual = typeof temaGuardado === "function" ? temaGuardado() : "auto";
  holder.innerHTML = `
    <section class="cfg-tema" id="cfg-apariencia" aria-labelledby="cfg-tema-title">
      <div class="cfg-tema-head">
        <h2 id="cfg-tema-title">${t("ui.apariencia")}</h2>
        <p class="hint">${t("cfg.theme_desc")}</p>
      </div>
      <div class="cfg-tema-opciones" role="group" aria-labelledby="cfg-tema-title">
        ${THEME_OPTIONS.map((op) => `
          <button type="button" class="cfg-tema-opcion" data-cfg-tema="${op.id}"
                  aria-pressed="${op.id === actual}">
            ${icon(op.icon)}<span>${t(op.label)}</span>
          </button>
        `).join("")}
      </div>
    </section>
  `;
  holder.querySelectorAll("[data-cfg-tema]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setTema(btn.getAttribute("data-cfg-tema"));
    });
  });
}
