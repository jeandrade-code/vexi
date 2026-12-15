// Confirmaciones del módulo: siempre dentro del panel, nunca window.confirm.
async function wwConfirmar(mensaje, opciones = {}) {
  const peligro = opciones.peligro !== false;
  return confirmarAccion({
    titulo: opciones.titulo || (peligro ? t("confirm.titulo_peligro") : t("confirm.titulo")),
    mensaje,
    detalle: peligro ? t("confirm.irreversible") : undefined,
    confirmar: opciones.aceptar || t("confirm.aceptar"),
    peligro,
    icono: opciones.icono || (peligro ? "triangleAlert" : "info"),
  });
}

function vistaWakewords() {
  setView(t("ww.title"), t("ww.lede"), `
    <!-- PANEL DE INSTALACIÓN -->
    <section id="panel-instalar-trainer" class="panel-card ww-installer" hidden aria-labelledby="ww-installer-title">
      <div class="ww-installer-icon" aria-hidden="true">${icon("wakeword")}</div>
      <h2 class="ww-installer-title" id="ww-installer-title">${esc(t("ww.not_installed_title"))}</h2>
      <p class="ww-installer-description">${esc(t("ww.not_installed_desc"))}</p>
      <button type="button" id="btn-install-trainer" class="btn btn-primary">${esc(t("ww.install_btn"))}</button>

      <div id="install-progress-container" class="ww-progress-panel" hidden>
        <div class="ww-progress-head">
          <span id="install-status-text" aria-live="polite">${esc(t("ww.install_status_installing"))}</span>
          <span id="install-percent" class="num">0%</span>
        </div>
        <div class="ww-progress-track" role="progressbar" aria-labelledby="install-status-text" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div id="install-bar" class="ww-progress-bar"></div>
        </div>
        <div class="ww-progress-footer">
          <div id="install-eta" class="ww-progress-eta">${esc(t("ww.install_eta_calc"))}</div>
          <div class="ww-button-row">
            <button type="button" id="btn-pause-install" class="btn btn-outline btn-sm">${esc(t("ww.install_pause"))}</button>
            <button type="button" id="btn-resume-install" class="btn btn-primary btn-sm" hidden>${esc(t("ww.install_resume"))}</button>
            <button type="button" id="btn-cancel-install" class="btn btn-danger btn-sm">${esc(t("ww.install_cancel"))}</button>
          </div>
        </div>
      </div>

      <div id="install-log-container" class="ww-log-panel" hidden>
        <div id="install-log" class="ww-log" role="log" aria-live="polite" aria-labelledby="install-status-text"></div>
      </div>
    </section>

    <!-- PANEL PRINCIPAL: siempre visible; la instalación del entrenador
         es opcional y sólo se pide cuando se quiere entrenar una voz propia. -->
    <div id="panel-entrenamiento-wakeword">

    <section class="panel-card ww-section">
      <div class="panel-card-head ww-section-head">
        <div>
          <h2 class="panel-card-title ww-section-title">${icon("wakeword")} ${esc(t("ww.train_title"))}</h2>
          <div class="panel-card-sub">${esc(t("ww.train_sub"))}</div>
        </div>
        <button type="button" id="btn-open-settings" class="btn btn-outline">
          ${icon("gear")} <span id="lbl-ajustes">${esc(t("ww.settings_toggle"))}</span>
        </button>
      </div>

      <div class="ww-train-controls">
        <label class="visually-hidden" for="inp-wakeword">${esc(t("ww.train_input_label"))}</label>
        <input type="text" id="inp-wakeword" class="input ww-wakeword-input" placeholder="${esc(t("ww.train_input_placeholder"))}">
        <button type="button" id="btn-train-wakeword" class="btn btn-primary">
          ${icon("play")} ${esc(t("ww.train_btn"))}
        </button>
      </div>

      <div id="train-progress" class="ww-progress-panel" hidden>
        <div class="ww-progress-head">
          <span id="train-status" aria-live="polite">${esc(t("ww.train_starting"))}</span>
          <span id="train-percent" class="num">0%</span>
        </div>
        <div class="ww-progress-track" role="progressbar" aria-labelledby="train-status" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div id="train-bar" class="ww-progress-bar"></div>
        </div>
        <div class="ww-progress-meta">
          <span id="train-detalle-actual" class="mono">—</span>
          <span id="train-eta" class="mono">—</span>
        </div>
        <pre id="train-detail" class="ww-train-log" role="region" aria-labelledby="train-status" tabindex="0"></pre>
        <div class="ww-button-row">
          <button type="button" id="btn-cancel-wakeword" class="btn btn-danger btn-sm" hidden>
            ${icon("ban")} ${esc(t("ww.train_cancel_btn"))}
          </button>
        </div>
      </div>
    </section>

    <section class="panel-card ww-section">
      <div class="panel-card-head ww-section-head">
        <h2 class="panel-card-title ww-section-title">${icon("server")} ${esc(t("ww.models_title"))}</h2>
        <div class="ww-button-row">
          <button type="button" id="btn-default-vexi" class="btn btn-outline btn-sm">${esc(t("ww.default_reset_btn"))}</button>
          <button type="button" id="btn-cleanup-trainer" class="btn btn-outline btn-sm">${esc(t("ww.cleanup_btn"))}</button>
        </div>
      </div>
      <button type="button" id="ww-drop-zone" class="ww-drop-zone" aria-describedby="ww-drop-zone-hint">
        <span class="ww-drop-zone-title">${esc(t("ww.import_title"))}</span>
        <span class="ww-drop-zone-hint" id="ww-drop-zone-hint">${esc(t("ww.import_hint"))}</span>
      </button>
      <input type="file" id="ww-file-input" accept=".onnx" hidden>
      <div id="wakeword-list" class="ww-model-list" aria-live="polite"></div>
    </section>

    <!-- MODAL DE AJUSTES -->
    <dialog id="settings-modal" class="ui-dialog ww-settings-dialog" closedby="any" aria-labelledby="ww-settings-title">
      <div class="ui-dialog-card">
        <div class="ui-dialog-head">
          <div class="ui-dialog-copy">
            <h2 class="ui-dialog-title" id="ww-settings-title">${icon("gear")} ${esc(t("ww.settings_title_modal"))}</h2>
          </div>
          <button type="button" id="btn-close-settings" class="btn-icon" aria-label="${esc(t("ui.cerrar"))}">${icon("close")}</button>
        </div>
        <form id="ww-settings-form" class="ww-settings-form" aria-labelledby="ww-settings-title">
          <div class="ui-dialog-body ww-settings-body">
            <div class="field">
              <label for="txt-negative-phrases">${esc(t("ww.settings_negatives"))}</label>
              <div class="hint ww-settings-hint" id="ww-negative-hint">${esc(t("ww.settings_negatives_hint"))}</div>
              <textarea id="txt-negative-phrases" name="negatives" class="input mono ww-negative-phrases" aria-describedby="ww-negative-hint" autofocus></textarea>
            </div>

            <div class="ww-settings-grid">
              <div class="field">
                <label for="opt-samples">${esc(t("ww.settings_samples"))}</label>
                <input type="range" id="opt-samples" name="samples" min="100" max="5000" step="100" value="500">
                <output id="lbl-samples" for="opt-samples" class="ww-range-value mono">500</output>
              </div>
              <div class="field">
                <label for="opt-steps">${esc(t("ww.settings_steps"))}</label>
                <input type="range" id="opt-steps" name="steps" min="1000" max="30000" step="1000" value="10000">
                <output id="lbl-steps" for="opt-steps" class="ww-range-value mono">10,000</output>
              </div>
              <div class="field">
                <label for="opt-penalty">${esc(t("ww.settings_penalty"))}</label>
                <input type="range" id="opt-penalty" name="penalty" min="500" max="3000" step="100" value="1500">
                <output id="lbl-penalty" for="opt-penalty" class="ww-range-value mono">1500</output>
              </div>
              <div class="field">
                <label for="opt-dataset">${esc(t("ww.settings_dataset"))}</label>
                <select id="opt-dataset" name="dataset" class="input">
                  <option value="local">${esc(t("ww.settings_dataset_local"))}</option>
                  <option value="light">${esc(t("ww.settings_dataset_light"))}</option>
                  <option value="full">${esc(t("ww.settings_dataset_full"))}</option>
                </select>
              </div>
            </div>

            <section class="ww-datasets" aria-labelledby="ww-datasets-title">
              <h3 class="ww-datasets-title" id="ww-datasets-title">${esc(t("ww.settings_datasets_management"))}</h3>
              <div class="ww-dataset-row">
                <div class="ww-dataset-copy">
                  <strong>${esc(t("ww.settings_dataset_light_title"))}</strong>
                  <div id="status-light" class="ww-dataset-status" aria-live="polite">${esc(t("ww.settings_dataset_status_verifying"))}</div>
                </div>
                <div class="ww-button-row">
                  <button type="button" id="btn-dl-light" class="btn btn-outline btn-sm" data-dataset-action="download" data-dataset-type="light" hidden>${esc(t("ww.settings_dataset_download"))}</button>
                  <button type="button" id="btn-pause-light" class="btn btn-outline btn-sm" data-dataset-action="pause" data-dataset-type="light" hidden>${esc(t("ww.settings_dataset_pause"))}</button>
                  <button type="button" id="btn-cancel-light" class="btn btn-danger btn-sm" data-dataset-action="cancel" data-dataset-type="light" hidden>${esc(t("ww.settings_dataset_cancel"))}</button>
                  <button type="button" id="btn-del-light" class="btn btn-danger btn-sm" data-dataset-action="delete" data-dataset-type="light" hidden>${esc(t("ww.settings_dataset_delete"))}</button>
                </div>
              </div>
              <div class="ww-dataset-row">
                <div class="ww-dataset-copy">
                  <strong>${esc(t("ww.settings_dataset_full_title"))}</strong>
                  <div id="status-full" class="ww-dataset-status" aria-live="polite">${esc(t("ww.settings_dataset_status_verifying"))}</div>
                </div>
                <div class="ww-button-row">
                  <button type="button" id="btn-dl-full" class="btn btn-outline btn-sm" data-dataset-action="download" data-dataset-type="full" hidden>${esc(t("ww.settings_dataset_download"))}</button>
                  <button type="button" id="btn-pause-full" class="btn btn-outline btn-sm" data-dataset-action="pause" data-dataset-type="full" hidden>${esc(t("ww.settings_dataset_pause"))}</button>
                  <button type="button" id="btn-cancel-full" class="btn btn-danger btn-sm" data-dataset-action="cancel" data-dataset-type="full" hidden>${esc(t("ww.settings_dataset_cancel"))}</button>
                  <button type="button" id="btn-del-full" class="btn btn-danger btn-sm" data-dataset-action="delete" data-dataset-type="full" hidden>${esc(t("ww.settings_dataset_delete"))}</button>
                </div>
              </div>
            </section>
          </div>
          <div class="ui-dialog-actions">
            <button type="submit" id="btn-save-settings" class="btn btn-primary">${esc(t("ww.settings_save"))}</button>
          </div>
        </form>
      </div>
    </dialog>
    </div>
  `);

  if (window._jarvisTrainingPolling) {
    clearInterval(window._jarvisTrainingPolling);
    window._jarvisTrainingPolling = null;
  }
  window._jarvisWakewordEnProceso = null;

  function detenerPollingEntrenamiento() {
    if (window._jarvisTrainingPolling) {
      clearInterval(window._jarvisTrainingPolling);
      window._jarvisTrainingPolling = null;
    }
    window._jarvisWakewordEnProceso = null;
  }

  const mostrarModalError = (nombre, logs) => {
    const logsTexto = logs.join('\n');
    let modalErr = document.getElementById('vexi-error-modal');
    if (!modalErr) {
      modalErr = document.createElement('dialog');
      modalErr.id = 'vexi-error-modal';
      modalErr.className = 'ui-dialog ui-dialog-wide ww-error-dialog';
      modalErr.setAttribute('closedby', 'any');
      modalErr.setAttribute('aria-labelledby', 'vexi-error-title');
      modalErr.setAttribute('aria-describedby', 'vexi-error-description');
      modalErr.innerHTML = `
        <div class="ui-dialog-card">
          <div class="ui-dialog-head">
            <div class="ui-dialog-copy">
              <h2 class="ui-dialog-title" id="vexi-error-title"></h2>
              <p class="ui-dialog-description" id="vexi-error-description">${esc(t("ww.error_modal_desc"))}</p>
            </div>
            <button type="button" id="vexi-error-close" class="btn-icon" aria-label="${esc(t("ww.error_modal_close"))}">${icon("close")}</button>
          </div>
          <div class="ui-dialog-body ww-error-body">
            <pre class="ww-error-log" role="region" aria-labelledby="vexi-error-title" tabindex="0">${esc(logsTexto)}</pre>
          </div>
          <div class="ui-dialog-actions">
            <button type="button" id="vexi-error-copy" class="btn btn-outline">${esc(t("ww.error_modal_copy"))}</button>
            <button type="button" id="vexi-error-close2" class="btn btn-primary">${esc(t("ww.error_modal_close"))}</button>
          </div>
        </div>`;
      document.body.appendChild(modalErr);
      const cerrar = () => modalErr.close('dismiss');
      modalErr.querySelector('#vexi-error-close')?.addEventListener('click', cerrar);
      modalErr.querySelector('#vexi-error-close2')?.addEventListener('click', cerrar);
      modalErr.querySelector('#vexi-error-copy')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(logsTexto);
          toast(t("ww.error_modal_copied"));
        } catch (e) {
          const textarea = document.createElement('textarea');
          textarea.value = logsTexto;
          textarea.className = 'visually-hidden';
          document.body.appendChild(textarea);
          textarea.select();
          document.execCommand('copy');
          document.body.removeChild(textarea);
          toast(t("ww.error_modal_copied"));
        }
      });
      activarCierreExteriorDialogo(modalErr);
    } else {
      modalErr.querySelector('#vexi-error-title').textContent = t("ww.error_modal_title", { nombre });
      modalErr.querySelector('.ww-error-log').textContent = logsTexto;
    }
    const title = modalErr.querySelector('#vexi-error-title');
    const log = modalErr.querySelector('.ww-error-log');
    if (title) title.textContent = t("ww.error_modal_title", { nombre });
    if (log) log.textContent = logsTexto;
    if (!modalErr.open) modalErr.showModal();
  };

  if (window._jarvisTrainerPolling) {
    clearInterval(window._jarvisTrainerPolling);
    window._jarvisTrainerPolling = null;
  }

  const actualizarUIInstalacion = (data) => {
    const progressContainer = document.getElementById('install-progress-container');
    const bar = document.getElementById('install-bar');
    const percentEl = document.getElementById('install-percent');
    const etaEl = document.getElementById('install-eta');
    const statusText = document.getElementById('install-status-text');
    const logEl = document.getElementById('install-log');
    const logContainer = document.getElementById('install-log-container');
    const progressTrack = progressContainer?.querySelector('[role="progressbar"]');
    const btnPause = document.getElementById('btn-pause-install');
    const btnResume = document.getElementById('btn-resume-install');
    const btnCancel = document.getElementById('btn-cancel-install');

    if (!progressContainer || !bar) return;
    window._jarvisTrainerInstalado = data.status === 'success';

    if (data.status === 'idle' || data.status === 'cancelled') {
      progressContainer.hidden = true;
      if (logContainer) logContainer.hidden = true;
      const panel = document.getElementById('panel-instalar-trainer');
      if (panel) panel.hidden = true;
      return;
    }

    progressContainer.hidden = false;
    if (logContainer) logContainer.hidden = false;
    if (logEl) {
      logEl.textContent = (data.logs || []).join('\n');
      logEl.scrollTop = logEl.scrollHeight;
    }
    const percent = Math.max(0, Math.min(100, Number(data.percent) || 0));
    bar.style.width = `${percent}%`;
    if (progressTrack) progressTrack.setAttribute('aria-valuenow', String(percent));
    if (percentEl) percentEl.textContent = `${percent}%`;
    if (btnCancel) btnCancel.hidden = false;

    bar.classList.remove('is-paused', 'is-success', 'is-error');
    if (data.status === 'installing') {
      statusText.textContent = t("ww.install_status_installing");
      btnPause.hidden = false;
      btnResume.hidden = true;
      if (data.eta > 0) {
        const min = Math.floor(data.eta / 60);
        const sec = data.eta % 60;
        etaEl.textContent = t("ww.install_eta_remaining", { m: min, s: sec });
      } else {
        etaEl.textContent = t("ww.install_eta_calc");
      }
    } else if (data.status === 'paused') {
      statusText.textContent = t("ww.install_status_paused");
      btnPause.hidden = true;
      btnResume.hidden = false;
      etaEl.textContent = t("ww.install_paused_label");
      bar.classList.add('is-paused');
    } else if (data.status === 'success') {
      statusText.textContent = t("ww.install_status_success");
      btnPause.hidden = true;
      btnResume.hidden = true;
      if (btnCancel) btnCancel.hidden = true;
      etaEl.textContent = t("ww.install_completed");
      bar.style.width = '100%';
      bar.classList.add('is-success');
      if (progressTrack) progressTrack.setAttribute('aria-valuenow', '100');
      if (!window._jarvisCheckTrainerTimeout) {
        window._jarvisCheckTrainerTimeout = setTimeout(() => {
          window._jarvisCheckTrainerTimeout = null;
          checkTrainerStatus();
        }, 2000);
      }
    } else if (data.status === 'error') {
      statusText.textContent = t("ww.install_status_error");
      btnPause.hidden = true;
      btnResume.hidden = true;
      if (btnCancel) btnCancel.hidden = true;
      etaEl.textContent = t("ww.install_error");
      bar.classList.add('is-error');
      const btnInstall = document.getElementById('btn-install-trainer');
      if (btnInstall) {
        btnInstall.disabled = false;
        btnInstall.textContent = t("ww.install_reintentar");
      }
    }
  };

  const iniciarPollingInstalacion = () => {
    if (window._jarvisTrainerPolling) clearInterval(window._jarvisTrainerPolling);
    window._jarvisTrainerPolling = setInterval(async () => {
      if (!document.getElementById('install-bar')) {
        clearInterval(window._jarvisTrainerPolling);
        window._jarvisTrainerPolling = null;
        return;
      }
      try {
        const res = await fetch('/api/wakewords/trainer-install/status');
        const data = await res.json();
        actualizarUIInstalacion(data);
        if (data.status === 'success' || data.status === 'error') {
          clearInterval(window._jarvisTrainerPolling);
          window._jarvisTrainerPolling = null;
        }
      } catch (e) {
        console.error(t("ww.console.install_error", { err: e.message }));
      }
    }, 2000);
  };

  const pedirInstalacionTrainer = () => {
    const panelInstalar = document.getElementById('panel-instalar-trainer');
    if (!panelInstalar) return;
    panelInstalar.hidden = false;
    const btnInstall = document.getElementById('btn-install-trainer');
    const progress = panelInstalar.querySelector('#install-progress-container');
    if (btnInstall && progress?.hidden) {
      btnInstall.disabled = false;
      btnInstall.hidden = false;
      btnInstall.textContent = t("ww.install_btn");
    }
    panelInstalar.scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast(t("ww.trainer_required"), true);
  };

  const checkTrainerStatus = async () => {
    const panelInstalar = document.getElementById('panel-instalar-trainer');
    const panelEntrenamiento = document.getElementById('panel-entrenamiento-wakeword');
    // La lista de modelos nunca depende del entrenador.
    if (panelEntrenamiento) panelEntrenamiento.hidden = false;
    try {
      const statusRes = await fetch('/api/wakewords/trainer-install/status');
      const statusData = await statusRes.json();

      if (statusData.status === 'installing' || statusData.status === 'paused') {
        window._jarvisTrainerInstalado = false;
        if (panelInstalar) panelInstalar.hidden = false;
        const btnInstall = document.getElementById('btn-install-trainer');
        if (btnInstall) btnInstall.hidden = true;
        actualizarUIInstalacion(statusData);
        iniciarPollingInstalacion();
        return;
      }

      if (statusData.status === 'success') {
        window._jarvisTrainerInstalado = true;
        if (panelInstalar) panelInstalar.hidden = true;
        return;
      }

      const res = await fetch('/api/wakewords/trainer-status');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      window._jarvisTrainerInstalado = !!data.instalado;
      // No instalar no bloquea nada: el panel de instalación queda oculto
      // hasta que el usuario intenta entrenar una wakeword propia.
      if (panelInstalar) panelInstalar.hidden = true;
      const btnInstall = document.getElementById('btn-install-trainer');
      if (btnInstall) {
        btnInstall.disabled = false;
        btnInstall.hidden = false;
        btnInstall.textContent = t("ww.install_btn");
      }
    } catch (e) {
      console.error(t("ww.console.trainer_error", { err: e.message }));
      if (panelInstalar) panelInstalar.hidden = true;
      window._jarvisTrainerInstalado = false;
      toast(t("ww.verify_error"), true);
    }
  };

  checkTrainerStatus();

  const btnInstall = document.getElementById('btn-install-trainer');
  if (btnInstall) {
    btnInstall.addEventListener('click', async () => {
      btnInstall.disabled = true;
      btnInstall.hidden = true;
      try {
        const response = await fetch('/api/wakewords/trainer-install', { method: 'POST' });
        if (!response.ok) {
          const err = await response.json();
          throw new Error(err.error || t("ww.install_error_title"));
        }
        iniciarPollingInstalacion();
      } catch (err) {
        toast(tError(err.message), true);
        btnInstall.disabled = false;
        btnInstall.hidden = false;
      }
    });
  }

  document.getElementById('btn-pause-install')?.addEventListener('click', async () => {
    try { await fetch('/api/wakewords/trainer-install/pause', { method: 'POST' }); }
    catch (e) { toast(t("ww.pause_error"), true); }
  });

  document.getElementById('btn-resume-install')?.addEventListener('click', async () => {
    try { await fetch('/api/wakewords/trainer-install/resume', { method: 'POST' }); }
    catch (e) { toast(t("ww.resume_error"), true); }
  });

  document.getElementById('btn-cancel-install')?.addEventListener('click', async () => {
    if (!(await wwConfirmar(t("ww.cancel_install_confirm"), {
      titulo: t("ww.install_cancel"),
      peligro: false,
      icono: "pause",
    }))) return;
    try {
      const res = await fetch('/api/wakewords/trainer-install/cancel', { method: 'POST' });
      if (!res.ok) throw new Error(await res.text());
      if (window._jarvisTrainerPolling) {
        clearInterval(window._jarvisTrainerPolling);
        window._jarvisTrainerPolling = null;
      }
      const panel = document.getElementById('panel-instalar-trainer');
      if (panel) panel.hidden = true;
      toast(t("ww.install_cancelled"));
    } catch (e) {
      toast(t("ww.cancel_error", { err: tError(e.message) }), true);
    }
  });

  const iniciarPolling = (nombre) => {
    detenerPollingEntrenamiento();
    window._jarvisWakewordEnProceso = nombre;

    const trainProgress = document.getElementById('train-progress');
    if (!trainProgress) return;
    trainProgress.hidden = false;
    const btnCancel = document.getElementById('btn-cancel-wakeword');
    if (btnCancel) btnCancel.hidden = false;

    let ultimoPorcentaje = -1;
    let ultimoEstado = '';
    let ultimoLogStr = '';
    let errorMostrado = false;

    window._jarvisTrainingPolling = setInterval(async () => {
      if (!document.getElementById('train-progress')) {
        detenerPollingEntrenamiento();
        return;
      }
      try {
        const res = await fetch(`/api/wakewords/train/status/${encodeURIComponent(nombre)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (data.porcentaje !== ultimoPorcentaje) {
          const bar = document.getElementById('train-bar');
          const percent = document.getElementById('train-percent');
          const track = trainProgress.querySelector('[role="progressbar"]');
          const value = Math.max(0, Math.min(100, Number(data.porcentaje) || 0));
          if (bar) bar.style.width = `${value}%`;
          if (percent) percent.textContent = `${value}%`;
          if (track) track.setAttribute('aria-valuenow', String(value));
          ultimoPorcentaje = data.porcentaje;
        }

        const detalleEl = document.getElementById('train-detalle-actual');
        const etaEl = document.getElementById('train-eta');
        if (detalleEl) detalleEl.textContent = data.detalle_actual || '—';
        if (etaEl) etaEl.textContent = data.eta || '—';

        const nuevoLogStr = (data.logs || []).join('\n');
        if (data.estado !== ultimoEstado || nuevoLogStr !== ultimoLogStr) {
          const statusEl = document.getElementById('train-status');
          if (statusEl) {
            statusEl.innerHTML = data.estado === "listo"
              ? `${icon("circleCheck")} ${esc(t("ww.train_status_completed"))}`
              : data.estado === "error"
              ? `${icon("ban")} ${esc(t("ww.train_status_error"))}`
              : esc(t("ww.train_status_training"));
          }

          const logEl = document.getElementById('train-detail');
          if (logEl) {
            const estaAlFondo = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 30;
            logEl.textContent = nuevoLogStr;
            if (estaAlFondo) logEl.scrollTop = logEl.scrollHeight;
          }

          ultimoEstado = data.estado;
          ultimoLogStr = nuevoLogStr;
        }

        if (data.estado === "listo") {
          detenerPollingEntrenamiento();
          const btnCancel = document.getElementById('btn-cancel-wakeword');
          if (btnCancel) btnCancel.hidden = true;
          const bar = document.getElementById('train-bar');
          if (bar) bar.classList.add('is-success');
          setTimeout(() => cargarLista(), 500);
        } else if (data.estado === "error") {
          detenerPollingEntrenamiento();
          const btnCancel = document.getElementById('btn-cancel-wakeword');
          if (btnCancel) btnCancel.hidden = true;
          const bar = document.getElementById('train-bar');
          if (bar) bar.classList.add('is-error');

          if (!errorMostrado) {
            errorMostrado = true;
            mostrarModalError(nombre, data.logs || []);
            try {
              sessionStorage.setItem(`vexi_error_${nombre}`, JSON.stringify({
                logs: data.logs || [],
                timestamp: Date.now()
              }));
            } catch (e) {}
          }
        }
      } catch (e) {
        console.error(t("ww.console.polling_error", { err: e.message }));
      }
    }, 2000);
  };

  document.getElementById('btn-cancel-wakeword')?.addEventListener('click', async () => {
    const nombre = window._jarvisWakewordEnProceso;
    if (!nombre) return;
    if (!(await wwConfirmar(t("ww.train_cancel_confirm", { nombre }), {
      titulo: t("ww.train_cancel_btn"),
      peligro: false,
      icono: "pause",
    }))) return;
    try {
      const res = await fetch(`/api/wakewords/train/cancel/${encodeURIComponent(nombre)}`, { method: 'POST' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
    } catch (e) {
      toast(t("ww.cancel_error", { err: tError(e.message) }), true);
      return;
    }
    detenerPollingEntrenamiento();
    const cancelButton = document.getElementById('btn-cancel-wakeword');
    if (cancelButton) cancelButton.hidden = true;
    const bar = document.getElementById('train-bar');
    if (bar) bar.classList.add('is-error');
    const status = document.getElementById('train-status');
    if (status) status.innerHTML = `${icon("ban")} ${esc(t("ww.train_status_cancelled"))}`;
    cargarLista();
  });

  document.getElementById('btn-train-wakeword')?.addEventListener('click', async () => {
    const word = document.getElementById('inp-wakeword').value.trim();
    if (!word) return toast(t("ww.train_input_placeholder"), true);

    // Entrenar es el único caso que requiere el entorno pesado.
    if (!window._jarvisTrainerInstalado) {
      pedirInstalacionTrainer();
      return;
    }

    try { sessionStorage.removeItem(`vexi_error_${word}`); } catch (e) {}

    // Una petición de entrenamiento no debe dispararse dos veces por doble
    // clic: el backend rechaza la segunda, pero la UI mentiría con el toast.
    const btnTrain = document.getElementById('btn-train-wakeword');
    const etiquetaTrain = btnTrain?.innerHTML;
    if (btnTrain) {
      btnTrain.disabled = true;
      btnTrain.setAttribute('aria-busy', 'true');
      btnTrain.textContent = t("ww.train_starting");
    }

    const trainBar = document.getElementById('train-bar');
    const trainTrack = document.getElementById('train-progress')?.querySelector('[role="progressbar"]');
    trainBar?.classList.remove('is-paused', 'is-success', 'is-error');
    if (trainBar) trainBar.style.width = '0%';
    if (trainTrack) trainTrack.setAttribute('aria-valuenow', '0');
    const percent = document.getElementById('train-percent');
    if (percent) percent.textContent = '0%';
    const detail = document.getElementById('train-detail');
    if (detail) detail.textContent = '';
    const status = document.getElementById('train-status');
    if (status) status.textContent = t("ww.train_preparing");

    try {
      const res = await fetch('/api/wakewords/train', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wakeword: word })
      });
      if (!res.ok) throw new Error(await res.text());
      toast(t("ww.training_started"));
      iniciarPolling(word);
      cargarLista();
    } catch (e) {
      toast(tError(e.message), true);
    } finally {
      if (btnTrain) {
        btnTrain.disabled = false;
        btnTrain.removeAttribute('aria-busy');
        if (etiquetaTrain != null) btnTrain.innerHTML = etiquetaTrain;
      }
    }
  });

  const cargarLista = async () => {
    const list = document.getElementById('wakeword-list');
    if (!list) return;
    list.setAttribute('aria-busy', 'true');
    try {
      const [resLista, resActiva] = await Promise.all([
        fetch('/api/wakewords'),
        fetch('/api/wakewords/activa')
      ]);
      if (!resLista.ok || !resActiva.ok) throw new Error(`HTTP ${resLista.ok ? resActiva.status : resLista.status}`);
      const data = await resLista.json();
      const activaData = await resActiva.json();
      if (!Array.isArray(data)) throw new Error(t("ww.load_error"));

      const activaNorm = String(activaData.activa || 'hey_jarvis').toLowerCase().replace(/ /g, '_');

      const predefinidos = data.filter(w => w.origen === 'predefinido');
      const locales = data.filter(w => w.origen === 'local');
      const custom = data.filter(w => w.origen === 'entrenado');

      if (data.length === 0) {
        list.innerHTML = `<div class="empty-state">${icon("inbox")}<div>${esc(t("ww.empty_no_models"))}</div></div>`;
        list.setAttribute('aria-busy', 'false');
        return;
      }

      const enProceso = custom.find(w => w.estado === "entrenando");
      if (enProceso && !window._jarvisWakewordEnProceso) {
        iniciarPolling(enProceso.nombre);
      }

      const pillActivo = `<span class="pill pill-sage ww-model-badge"><span class="pill-dot" aria-hidden="true"></span>${esc(t("ww.model_active_badge"))}</span>`;
      const pillPredeterminado = `<span class="pill pill-neutral ww-model-badge"><span class="pill-dot" aria-hidden="true"></span>${esc(t("ww.model_default_badge"))}</span>`;
      const botonAccion = (accion, etiqueta, icono, nombre, peligro = false) => `
        <button type="button" class="btn ${peligro ? "btn-danger" : "btn-outline"} btn-sm ww-model-action"
          data-ww-action="${accion}" data-ww-name="${esc(nombre)}"
          aria-label="${esc(`${etiqueta}: ${nombre}`)}">
          ${icon(icono)} ${esc(etiqueta)}
        </button>`;
      const estadoModelo = (estado) => {
        if (estado === "listo") return { etiqueta: t("ww.train_status_completed"), clase: "pill-sage" };
        if (estado === "error") return { etiqueta: t("ww.train_status_error"), clase: "pill-brick" };
        return { etiqueta: t("ww.train_status_training"), clase: "pill-ochre" };
      };
      const renderGrupo = (titulo, modelos, esActivo, opciones = {}) => {
        if (!modelos.length) return "";
        const items = modelos.map((w) => {
          const activa = esActivo(w);
          const estado = estadoModelo(w.estado);
          const badges = [
            activa ? pillActivo : "",
            opciones.mostrarPredeterminado && w.frase_config === "hey_vexi" ? pillPredeterminado : ""
          ].filter(Boolean).join("");
          // El backend entrega claves i18n para los modelos predefinidos/locales;
          // las descripciones escritas por el usuario se muestran tal cual.
          const descripcionTexto = /^ww\.model_desc\./.test(String(w.descripcion || ""))
            ? t(w.descripcion) : String(w.descripcion || "");
          const descripcion = descripcionTexto ? `<p class="ww-model-description">${esc(descripcionTexto)}</p>` : "";
          const status = opciones.personalizado
            ? `<span class="pill ${estado.clase} ww-model-status"><span class="pill-dot" aria-hidden="true"></span>${esc(estado.etiqueta)}</span>`
            : "";
          const dataset = w.dataset_usado
            ? `<span class="pill pill-neutral ww-model-badge"><span class="pill-dot" aria-hidden="true"></span>${esc(t("ww.settings_dataset"))}: ${esc(w.dataset_usado)}</span>`
            : "";
          const acciones = [];
          if (opciones.personalizado) {
            if (w.estado === "listo" && !activa) acciones.push(botonAccion("activate", t("ww.model_activate"), "play", w.nombre));
            if (w.estado === "entrenando") acciones.push(botonAccion("cancel", t("ww.train_cancel_btn"), "ban", w.nombre, true));
            if (w.estado !== "entrenando") acciones.push(botonAccion("delete", t("ww.model_delete"), "trash", w.nombre, true));
          } else if (!activa) {
            acciones.push(botonAccion("activate", t("ww.model_activate"), "play", w.nombre));
          }
          return `
            <li class="ww-model-item">
              <div class="ww-model-copy">
                <div class="ww-model-title-row">
                  <strong class="ww-model-name">${esc(w.nombre)}</strong>
                  ${badges}
                </div>
                <code class="ww-model-config">${esc(w.frase_config)}</code>
                ${status}
                ${dataset}
                ${descripcion}
              </div>
              <div class="ww-model-actions">${acciones.join("")}</div>
            </li>`;
        }).join("");
        return `
          <section class="ww-model-group" aria-labelledby="ww-group-${opciones.id}">
            <h3 class="ww-model-group-title" id="ww-group-${opciones.id}">${esc(titulo)}</h3>
            <ul class="ww-model-list-items">${items}</ul>
          </section>`;
      };

      let html = "";
      html += renderGrupo(t("ww.models_preset_title"), predefinidos, (w) => w.frase_config === activaNorm, { id: "preset" });
      html += renderGrupo(t("ww.models_folder_title"), locales, (w) => w.frase_config === activaNorm, { id: "folder", mostrarPredeterminado: true });
      html += renderGrupo(t("ww.models_custom_title"), custom, (w) => w.frase_config === activaNorm || w.nombre === activaData.activa, { id: "custom", personalizado: true });

      list.innerHTML = html;
      list.setAttribute('aria-busy', 'false');
    } catch (e) {
      console.error(e);
      list.setAttribute('aria-busy', 'false');
      list.innerHTML = `
        <div class="empty-state ww-load-error" role="alert">
          ${icon("triangleAlert")}
          <strong>${esc(t("ww.load_error"))}</strong>
          <span class="ww-error-detail">${esc(tError(e.message))}</span>
          <button type="button" class="btn btn-outline btn-sm" data-ww-retry>${esc(t("ww.retry"))}</button>
        </div>`;
    }
  };

  const modelList = document.getElementById('wakeword-list');
  modelList?.addEventListener('click', async (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest('button[data-ww-action], button[data-ww-retry]');
    if (!(button instanceof HTMLButtonElement)) return;
    if (button.hasAttribute('data-ww-retry')) {
      button.disabled = true;
      await cargarLista();
      return;
    }
    const accion = button.dataset.wwAction;
    const nombre = button.dataset.wwName || '';
    if (!nombre) return;
    button.disabled = true;
    try {
      if (accion === 'activate') await window.activarWakeword(nombre);
      else if (accion === 'cancel') await window.cancelarDesdeLista(nombre);
      else if (accion === 'delete') await window.eliminarWakeword(nombre);
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  });

  window.verUltimoError = async (nombre) => {
    try {
      const res = await fetch(`/api/wakewords/train/last-error/${encodeURIComponent(nombre)}`);
      if (res.ok) {
        const data = await res.json();
        mostrarModalError(nombre, data.logs || [data.detalle || t("ww.no_error_log")]);
      } else {
        // La caché sólo vale unos segundos: un error viejo no debe pasar
        // por el último entrenamiento fallido de esta sesión.
        const cached = sessionStorage.getItem(`vexi_error_${nombre}`);
        const TTL_CACHE_ERROR = 30 * 1000;
        let parsed = null;
        try { parsed = cached ? JSON.parse(cached) : null; } catch { parsed = null; }
        if (parsed && Number.isFinite(parsed.timestamp) &&
            Date.now() - parsed.timestamp <= TTL_CACHE_ERROR) {
          mostrarModalError(nombre, parsed.logs || []);
        } else {
          try { sessionStorage.removeItem(`vexi_error_${nombre}`); } catch { /* sin storage */ }
          toast(t("ww.no_log_cached"), true);
        }
      }
    } catch (e) {
      toast(t("ww.no_log_cached2", { err: tError(e.message) }), true);
    }
  };

  window.cancelarDesdeLista = async (nombre) => {
    if (!(await wwConfirmar(t("ww.train_cancel_confirm", { nombre }), {
      titulo: t("ww.train_cancel_btn"),
      peligro: false,
      icono: "pause",
    }))) return;
    try {
      const res = await fetch(`/api/wakewords/train/cancel/${encodeURIComponent(nombre)}`, { method: 'POST' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
    } catch (e) {
      toast(t("ww.cancel_error", { err: tError(e.message) }), true);
      return;
    }
    if (window._jarvisWakewordEnProceso === nombre) {
      detenerPollingEntrenamiento();
    }
    const cancelButton = document.getElementById('btn-cancel-wakeword');
    if (cancelButton) cancelButton.hidden = true;
    cargarLista();
  };

  window.activarWakeword = async (nombre) => {
    // Activar una wakeword cambia el modelo en uso; no borra datos ni revierte
    // una acción irreversible, por lo que se ejecuta directamente.
    try {
      const res = await fetch('/api/wakewords/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      toast(t("ww.model_activated"));
      await cargarIdentidad();   // Actualiza brand-name y brand-crumb
      cargarSeccion();           // Re-renderiza la vista actual con el nombre nuevo
    } catch (e) {
      toast(t("ww.model_activate_error", { err: tError(e.message) }), true);
    }
  };

  window.eliminarWakeword = async (nombre) => {
    if (!(await wwConfirmar(t("ww.model_delete_confirm", { nombre })))) return;
    try {
      const res = await fetch(`/api/wakewords/${encodeURIComponent(nombre)}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || t("ww.model_delete_error"), true);
        return;
      }
      cargarLista();
    } catch (e) {
      toast(tError(e.message), true);
    }
  };

  const modal = document.getElementById('settings-modal');
  let datasetSizes = { light: 0, full: 0 };
  let pollingEstados = null;
  const sseActivos = new Set();

  const renderEstadoDataset = (type, data) => {
    const statusEl = document.getElementById(`status-${type}`);
    const btnDl = document.getElementById(`btn-dl-${type}`);
    const btnPause = document.getElementById(`btn-pause-${type}`);
    const btnCancel = document.getElementById(`btn-cancel-${type}`);
    const btnDel = document.getElementById(`btn-del-${type}`);
    if (!statusEl || !btnDl || !btnPause || !btnCancel || !btnDel) return;
    const mb = (b) => (b / 1024 / 1024).toFixed(1);
    const botones = (dl, pause, cancel, del) => {
      btnDl.hidden = !dl;
      btnPause.hidden = !pause;
      btnCancel.hidden = !cancel;
      btnDel.hidden = !del;
    };

    if (!data) {
      statusEl.textContent = t("ww.settings_dataset_status_error");
      botones(false, false, false, false);
      return;
    }

    switch (data.estado) {
      case 'descargando': {
        const pct = data.bytesTotales > 0 ? ` (${Math.round(data.bytesDescargados / data.bytesTotales * 100)}%)` : '';
        statusEl.textContent = t("ww.settings_dataset_status_downloading", {
          pct, mb: mb(data.bytesDescargados), mb_total: mb(data.bytesTotales), mb_speed: mb(data.velocidad)
        });
        botones(false, true, true, false);
        break;
      }
      case 'pausado':
        statusEl.textContent = t("ww.settings_dataset_status_paused", { mb: mb(data.partSize) });
        botones(true, false, true, false);
        break;
      case 'cancelado':
        statusEl.textContent = t("ww.settings_dataset_status_cancelled");
        botones(true, false, false, data.partSize > 0);
        break;
      case 'completado':
        statusEl.textContent = t("ww.settings_dataset_status_installed", { mb: mb(datasetSizes[type] || data.partSize || 0) });
        botones(false, false, false, true);
        break;
      case 'error':
        statusEl.textContent = t("ww.settings_dataset_status_error");
        botones(false, false, false, false);
        break;
      default:
        statusEl.textContent = t("ww.settings_dataset_status_not_installed");
        botones(true, false, false, data.partSize > 0);
    }
  };

  const refrescarDataset = async (type) => {
    // Forzar aunque el stream SSE todavía esté marcado como activo.
    try {
      const res = await fetch(`/api/wakewords/datasets/status/${type}`);
      if (res.ok) renderEstadoDataset(type, await res.json());
    } catch (e) {}
    await actualizarEstadoDatasets();
  };

  window.pausarDataset = async (type) => {
    try {
      const res = await fetch(`/api/wakewords/datasets/pause/${type}`, { method: 'POST' });
      if (!res.ok) throw new Error(await res.text());
      toast(t("ww.settings_dataset_paused"));
    } catch (e) {
      toast(t("ww.cancel_error", { err: tError(e.message) }), true);
    }
    await refrescarDataset(type);
  };

  window.cancelarDataset = async (type) => {
    if (!(await wwConfirmar(t("ww.cancel_dataset_confirm"), {
      titulo: t("ww.settings_dataset_cancel"),
      peligro: false,
      icono: "pause",
    }))) return;
    try {
      const res = await fetch(`/api/wakewords/datasets/cancel/${type}`, { method: 'POST' });
      if (!res.ok) throw new Error(await res.text());
      toast(t("ww.settings_dataset_cancelled"));
    } catch (e) {
      toast(t("ww.cancel_error", { err: tError(e.message) }), true);
    }
    await refrescarDataset(type);
  };

  const actualizarEstadoDatasets = async () => {
    try {
      const tipos = ['light', 'full'].filter(tKey => !sseActivos.has(tKey));
      if (tipos.length === 0) return;
      const results = await Promise.all(tipos.map(tKey => fetch(`/api/wakewords/datasets/status/${tKey}`).then(r => r.json()).catch(() => null)));
      tipos.forEach((tKey, i) => renderEstadoDataset(tKey, results[i]));
    } catch (e) { console.error('[datasets]', e); }
  };

  const iniciarPollingEstados = () => {
    if (pollingEstados) return;
    pollingEstados = setInterval(async () => {
      const m = document.getElementById('settings-modal');
      if (!m || !m.isConnected || !m.open) {
        clearInterval(pollingEstados);
        pollingEstados = null;
        return;
      }
      await actualizarEstadoDatasets();
    }, 2000);
  };

  const cargarAjustes = async () => {
    const form = document.getElementById('ww-settings-form');
    form?.setAttribute('aria-busy', 'true');
    try {
      const res = await fetch('/api/wakewords/settings', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      document.getElementById('opt-samples').value = data.samples;
      document.getElementById('lbl-samples').textContent = data.samples;
      document.getElementById('opt-steps').value = data.steps;
      document.getElementById('lbl-steps').textContent = Number(data.steps).toLocaleString();
      document.getElementById('opt-penalty').value = data.penalty;
      document.getElementById('lbl-penalty').textContent = data.penalty;
      document.getElementById('opt-dataset').value = data.dataset;
      document.getElementById('txt-negative-phrases').value = Array.isArray(data.negatives) ? data.negatives.join('\n') : '';

      datasetSizes = { light: data.datasetsInstalled?.light || 0, full: data.datasetsInstalled?.full || 0 };
      await actualizarEstadoDatasets();
      iniciarPollingEstados();
    } catch (e) {
      console.error(e);
      const error = t("ww.error_generico", { err: tError(e.message) });
      const statusLight = document.getElementById('status-light');
      const statusFull = document.getElementById('status-full');
      if (statusLight) statusLight.textContent = error;
      if (statusFull) statusFull.textContent = error;
    } finally {
      form?.setAttribute('aria-busy', 'false');
    }
  };

  if (modal) {
    activarCierreExteriorDialogo(modal);
    document.getElementById('btn-open-settings')?.addEventListener('click', () => {
      if (!modal.open) modal.showModal();
      cargarAjustes();
    });
    document.getElementById('btn-close-settings')?.addEventListener('click', () => modal.close('dismiss'));
    modal.addEventListener('close', () => {
      if (!pollingEstados) return;
      clearInterval(pollingEstados);
      pollingEstados = null;
    });
  }

  document.getElementById('opt-samples')?.addEventListener('input', (event) => {
    document.getElementById('lbl-samples').textContent = event.currentTarget.value;
  });
  document.getElementById('opt-steps')?.addEventListener('input', (event) => {
    document.getElementById('lbl-steps').textContent = Number(event.currentTarget.value).toLocaleString();
  });
  document.getElementById('opt-penalty')?.addEventListener('input', (event) => {
    document.getElementById('lbl-penalty').textContent = event.currentTarget.value;
  });

  document.getElementById('btn-default-vexi')?.addEventListener('click', () => {
    window.activarWakeword('hey_vexi');
  });

  document.getElementById('btn-cleanup-trainer')?.addEventListener('click', async () => {
    if (!(await wwConfirmar(t("ww.cleanup_confirm"), {
      titulo: t("ww.cleanup_btn"),
      peligro: false,
      icono: "refresh",
    }))) return;
    try {
      const res = await fetch('/api/wakewords/cleanup', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.eliminados.length === 0) toast(t("ww.cleanup_nothing"));
      else toast(t("ww.cleanup_cleared", { archivos: data.eliminados.join(', ') }));
    } catch (e) { toast(t("ww.cleanup_error", { err: tError(e.message) }), true); }
  });

  document.getElementById('ww-settings-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const btn = document.getElementById('btn-save-settings');
    btn.disabled = true;
    try {
      const negs = document.getElementById('txt-negative-phrases').value.split('\n').map(l => l.trim()).filter(l => l);
      const res = await fetch('/api/wakewords/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          samples: parseInt(document.getElementById('opt-samples').value),
          steps: parseInt(document.getElementById('opt-steps').value),
          penalty: parseInt(document.getElementById('opt-penalty').value),
          dataset: document.getElementById('opt-dataset').value,
          negatives: negs
        })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      modal.close('saved');
      toast(t("ww.settings_saved"));
    } catch (e) {
      toast(t("ww.settings_save_error", { err: tError(e.message) }), true);
    } finally {
      btn.disabled = false;
    }
  });

  modal?.querySelectorAll('[data-dataset-action]').forEach((button) => {
    button.addEventListener('click', async () => {
      const type = button.dataset.datasetType;
      const accion = button.dataset.datasetAction;
      if (!type || !accion) return;
      button.disabled = true;
      try {
        if (accion === 'download') await window.descargarDataset(type);
        else if (accion === 'pause') await window.pausarDataset(type);
        else if (accion === 'cancel') await window.cancelarDataset(type);
        else if (accion === 'delete') await window.eliminarDataset(type);
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    });
  });

  window.descargarDataset = async (type) => {
    const status = document.getElementById(`status-${type}`);
    const btnDl = document.getElementById(`btn-dl-${type}`);
    if (btnDl) btnDl.hidden = true;
    if (status) status.textContent = t("ww.settings_dataset_download_starting");

    let response;
    try {
      response = await fetch('/api/wakewords/datasets/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type })
      });
    } catch (e) {
      toast(t("ww.error_generico", { err: tError(e.message) }), true);
      await actualizarEstadoDatasets();
      return;
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
      toast(err.error || t("ww.settings_dataset_status_error"), true);
      await actualizarEstadoDatasets();
      return;
    }

    sseActivos.add(type);
    try {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const line of decoder.decode(value).split('\n')) {
          if (line.startsWith('data: ')) {
            const data = JSON.parse(line.replace('data: ', ''));
            if (data.status === 'progress') status.textContent = data.message;
            else if (data.status === 'success') toast(t("ww.settings_dataset_download_complete"));
            else if (data.status === 'paused') {
              status.textContent = data.message;
              toast(t("ww.settings_dataset_paused"));
            } else if (data.status === 'cancelled') {
              status.textContent = data.message;
              toast(t("ww.settings_dataset_cancelled"));
            } else if (data.status === 'error') toast(t("ww.error_generico", { err: data.message }), true);
          }
        }
      }
    } catch (e) {
      toast(t("ww.error_generico", { err: tError(e.message) }), true);
    } finally {
      sseActivos.delete(type);
      await actualizarEstadoDatasets();
    }
  };

  window.eliminarDataset = async (type) => {
    if (!(await wwConfirmar(t("ww.settings_dataset_delete_confirm")))) return;
    await fetch(`/api/wakewords/datasets/${type}`, { method: 'DELETE' });
    await cargarAjustes();
  };

  const importarWakeword = async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.onnx')) {
      return toast(t("ww.import_extension_error"), true);
    }
    if (file.size > 20 * 1024 * 1024) {
      return toast(t("ww.import_size_error"), true);
    }
    const datos = new FormData();
    datos.append('archivo', file);
    try {
      const res = await fetch('/api/wakewords/import', { method: 'POST', body: datos });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      toast(t("ww.import_ok", { nombre: data.nombre }));
      await cargarLista();
    } catch (e) {
      toast(t("ww.import_error", { err: tError(e.message) }), true);
    }
  };

  const dropZone = document.getElementById('ww-drop-zone');
  const fileInput = document.getElementById('ww-file-input');
  if (dropZone && fileInput) {
    dropZone.addEventListener('click', () => fileInput.click());
    dropZone.addEventListener('dragover', (event) => {
      event.preventDefault();
      dropZone.classList.add('is-dragging');
    });
    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('is-dragging');
    });
    dropZone.addEventListener('drop', async (event) => {
      event.preventDefault();
      dropZone.classList.remove('is-dragging');
      await importarWakeword(event.dataTransfer?.files?.[0]);
    });
    fileInput.addEventListener('change', () => {
      importarWakeword(fileInput.files?.[0]);
      fileInput.value = '';
    });
  }

  cargarLista();
}