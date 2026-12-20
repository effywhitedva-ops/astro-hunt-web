/*
 * app.js: interfaz del explorador interactivo de astro_hunt.
 *
 * Flujo:
 *   1. Carga data/astro_hunt_v36.json (resultados congelados v3.6 + umbrales de config.yaml).
 *   2. Para cada objetivo ejecuta AstroHuntDecision.replay() y guarda la traza por etapas.
 *   3. Dibuja la lista de objetivos, la barra de etapas, el detalle de la etapa activa,
 *      el mapa FPP/NFPP, las matrices de resultados y la comprobación de fidelidad.
 *   4. Maneja el selector de idioma EN/ES.
 *
 * Nada de lo que hace esta página cambia umbrales ni reclasifica objetivos: solo muestra
 * lo registrado y comprueba que la lógica portada da la misma caja publicada.
 */
(function () {
  "use strict";

  // Estado global de la página (declarado antes de usarse en setLang).
  var state = { data: null, set: "blind", target: null, stage: 0, filter: "ALL", search: "", timer: null, replays: {} };

  // ---------- Idioma ----------
  var LANG_KEY = "astro-hunt-lang";
  function lang() { return document.documentElement.lang === "es" ? "es" : "en"; }
  // Devuelve el texto en el idioma activo a partir de un par {en, es}.
  function t(pair) { return pair[lang()]; }
  function setLang(l) {
    document.documentElement.lang = l;
    try { localStorage.setItem(LANG_KEY, l); } catch (e) {}
    document.querySelectorAll("[data-set-lang]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-set-lang") === l));
    });
    if (state.data) renderAll();
  }
  document.querySelectorAll("[data-set-lang]").forEach(function (b) {
    b.addEventListener("click", function () { setLang(b.getAttribute("data-set-lang")); });
  });
  setLang(lang());

  // ---------- Utilidades ----------
  function esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  // Formatea números sin alterar su valor: usa los decimales guardados, con tope legible.
  function fmt(v, d) {
    if (v === null || v === undefined || v === "" || (typeof v === "number" && !isFinite(v))) return "—";
    if (typeof v !== "number") return esc(v);
    if (d === undefined) return String(v);
    return v.toFixed(d);
  }
  function pill(box) { return '<span class="pill ' + esc(box) + '">' + esc(box || "—") + "</span>"; }
  function kv(label, value) { return '<div><div class="k">' + label + '</div><div class="v">' + value + "</div></div>"; }
  function yesNo(b) { return b ? t({ en: "yes", es: "sí" }) : "no"; }

  // ---------- Textos de la interfaz ----------
  var SETS = {
    blind: { en: "Blind validation v3.6 (30 TOIs)", es: "Validación ciega v3.6 (30 TOIs)" },
    cal42: { en: "Calibration seed=42 (20 TOIs)", es: "Calibración seed=42 (20 TOIs)" },
    cal142: { en: "Extended calibration seed=142 (40)", es: "Calibración ampliada seed=142 (40)" }
  };
  var DISP = {
    CP: { en: "CP · confirmed planet", es: "CP · planeta confirmado" },
    KP: { en: "KP · known planet", es: "KP · planeta conocido" },
    FP: { en: "FP · false positive", es: "FP · falso positivo" }
  };
  // Etapas en el mismo orden que _evaluate_single_target_v36 del pipeline.
  var STAGES = [
    { id: "data", name: { en: "Data", es: "Datos" },
      what: { en: "The pipeline downloads every available SPOC 2-minute light curve of the target (up to 12 sectors) and stitches them into one series, detrending each sector with a 0.75-day median filter that preserves transits shorter than 6 h.",
              es: "El pipeline descarga todas las curvas SPOC de 2 minutos disponibles del objetivo (hasta 12 sectores) y las cose en una sola serie, destendenciando cada sector con un filtro de mediana de 0.75 días que preserva tránsitos de menos de 6 h." } },
    { id: "hard1d", name: { en: "BLS + hard 1D vetos", es: "BLS + vetos duros 1D" },
      what: { en: "A gap-aware Box Least Squares search finds the periodic dip, and harmonic aliases are checked with ΔBIC. Three hard vetos reject unequivocal eclipsing binaries: detection SNR below the minimum, a secondary eclipse confirmed in both the detrended and raw curves, or a radius above 2.0 R_Jup.",
              es: "Una búsqueda Box Least Squares que tiene en cuenta las brechas encuentra el bajón periódico, y los alias armónicos se revisan con ΔBIC. Tres vetos duros rechazan binarias eclipsantes inequívocas: SNR de detección por debajo del mínimo, un eclipse secundario confirmado en la curva destendenciada y en la cruda, o un radio mayor que 2.0 R_Jup." } },
    { id: "tpf", name: { en: "TPF centroid + Gaia", es: "Centroide TPF + Gaia" },
      what: { en: "Per-sector difference images from the Target Pixel Files show where the dip really happens. If the centroid is displaced onto a Gaia DR3 neighbor able to explain the depth (anchor sector ≥ 18.0″ and ≥ 5.0σ, confirmed in other sectors), the signal comes from another star and the target is rejected.",
              es: "Las imágenes diferencia por sector de los Target Pixel Files muestran dónde ocurre realmente el bajón. Si el centroide se desplaza hacia una vecina Gaia DR3 capaz de explicar la profundidad (sector ancla ≥ 18.0″ y ≥ 5.0σ, confirmado en otros sectores), la señal viene de otra estrella y el objetivo se rechaza." } },
    { id: "sectordepth", name: { en: "Depth across sectors", es: "Profundidad entre sectores" },
      what: { en: "If the transit depth changes strongly from sector to sector, crowding or contamination is suspected and the target goes to human review. Before that, a preregistered strong 1D binary rescue checks for unequivocal binary evidence and rejects instead.",
              es: "Si la profundidad del tránsito cambia mucho de un sector a otro, se sospecha crowding o contaminación y el objetivo pasa a revisión humana. Antes, un rescate 1D fuerte de binaria preregistrado busca evidencia inequívoca de binaria y, si la hay, rechaza." } },
    { id: "longtrack", name: { en: "Long-period track", es: "Pista de periodo largo" },
      what: { en: "Signals with only 1–2 observed transits cannot constrain odd/even parity or period uniqueness reliably, so they go to human review instead of trusting TRICERATOPS.",
              es: "Las señales con solo 1–2 tránsitos observados no permiten acotar bien la paridad par/impar ni la unicidad del periodo, así que pasan a revisión humana en lugar de confiar en TRICERATOPS." } },
    { id: "triceratops", name: { en: "Multi-seed TRICERATOPS", es: "TRICERATOPS multisemilla" },
      what: { en: "TRICERATOPS (Giacalone et al. 2021) estimates the false-positive probability (FPP) and nearby false-positive probability (NFPP) with 3 seeds, extended to 5 if a seed falls near a boundary. The published thresholds are unchanged: nearby FP if NFPP > 0.10; likely planet if FPP < 0.50 and NFPP < 0.001. If the interquartile range crosses a boundary, the target goes to review.",
              es: "TRICERATOPS (Giacalone et al. 2021) estima la probabilidad de falso positivo (FPP) y la de falso positivo cercano (NFPP) con 3 semillas, ampliadas a 5 si alguna cae cerca de una frontera. Los umbrales publicados no cambian: FP cercano si NFPP > 0.10; planeta probable si FPP < 0.50 y NFPP < 0.001. Si el rango intercuartílico cruza una frontera, el objetivo pasa a revisión." } },
    { id: "oneb", name: { en: "On-target binary rule", es: "Regla de binaria en el blanco" },
      what: { en: "An astro_hunt rule (not a published Giacalone criterion) moves a target from review to false positive only when TRICERATOPS gives a stable high FPP on the target (median and Q25 ≥ 0.50, NFPP ≤ 0.10) and there is independent 1D binary evidence: odd/even parity, a 2P binary signature, or a moderate dual-confirmed secondary eclipse.",
              es: "Una regla propia de astro_hunt (no un criterio publicado de Giacalone) pasa un objetivo de revisión a falso positivo solo cuando TRICERATOPS da un FPP alto y estable sobre el blanco (mediana y Q25 ≥ 0.50, NFPP ≤ 0.10) y hay evidencia 1D independiente de binaria: paridad par/impar, una firma de binaria 2P o un eclipse secundario moderado confirmado en ambas curvas." } },
    { id: "guards", name: { en: "Post-TRICERATOPS guards", es: "Guardas posteriores" },
      what: { en: "Two conservative guards protect the purity of PLANETA_PROBABLE: a 2P binary signature, or a strong dual-confirmed secondary eclipse at P ≥ 2.0 d deeper than 3% of the primary. They only move a target to review and never reject it.",
              es: "Dos guardas conservadoras protegen la pureza de PLANETA_PROBABLE: una firma de binaria 2P, o un eclipse secundario fuerte confirmado en ambas curvas a P ≥ 2.0 d y más profundo que el 3 % del primario. Solo mueven un objetivo a revisión y nunca lo rechazan." } },
    { id: "final", name: { en: "Final box", es: "Caja final" },
      what: { en: "The final triage box and the recorded reason (decided_by) as published in the results.",
              es: "La caja final del triage y el motivo registrado (decided_by) tal como se publicaron en los resultados." } }
  ];
  var STATUS = {
    pass: { en: "passed", es: "superada" },
    decided: { en: "decides", es: "decide" },
    applied: { en: "evaluated", es: "evaluada" },
    skip: { en: "not run", es: "no ejecutada" },
    na: { en: "not applicable", es: "no aplica" }
  };

  // ---------- Estado ----------

  var $ = function (id) { return document.getElementById(id); };

  // ---------- Carga ----------
  fetch("data/astro_hunt_v36.json").then(function (r) { return r.json(); }).then(function (data) {
    state.data = data;
    // Precalcula la traza de cada objetivo una sola vez.
    Object.keys(data.sets).forEach(function (s) {
      data.sets[s].forEach(function (row) {
        state.replays[s + ":" + row.toi] = AstroHuntDecision.replay(row, data.config);
      });
    });
    // Enlace directo: #explorer? no; se usa el hash #t=conjunto:TOI.
    // Enlace directo: #t=conjunto:TOI y, opcionalmente, &s=etapa (0-8).
    var h = /t=([a-z0-9]+):(TOI-[0-9.]+)/.exec(location.hash || "");
    if (h && h[1] === "blind" && data.sets.blind.some(function (r) { return r.toi === h[2]; })) { state.target = h[2]; }
    var hs = /[&#]s=([0-8])/.exec(location.hash || "");
    if (hs) state.stage = Number(hs[1]);
    if (!state.target) state.target = data.sets[state.set][0].toi;
    buildControls();
    renderAll();
    // Si se abrió un enlace directo a un objetivo, lleva la vista al explorador.
    if (h) $("explorer").scrollIntoView({ behavior: "instant", block: "start" });
  }).catch(function (e) {
    $("explorer-app").innerHTML = '<p class="note">' + t({ en: "Could not load the data file.", es: "No se pudo cargar el archivo de datos." }) + "</p>";
    console.error(e);
  });

  function buildControls() {
    $("target-search").oninput = function (e) { state.search = e.target.value.trim().toLowerCase(); renderList(); };
    $("prev-stage").onclick = function () { stopPlay(); goStage(state.stage - 1); };
    $("next-stage").onclick = function () { stopPlay(); goStage(state.stage + 1); };
    $("play-stages").onclick = togglePlay;
    // Flechas del teclado para recorrer etapas cuando el foco está en la barra.
    $("stagebar").addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight") { stopPlay(); goStage(state.stage + 1); }
      if (e.key === "ArrowLeft") { stopPlay(); goStage(state.stage - 1); }
    });
    document.querySelectorAll("[data-open-target]").forEach(function (a) {
      a.addEventListener("click", function () {
        var p = a.getAttribute("data-open-target").split(":");
        openTarget(p[0], p[1]);
      });
    });
  }

  function openTarget(set, toi) {
    state.set = set; state.target = toi; state.stage = 0; state.filter = "ALL"; state.search = "";
    $("target-search").value = "";
    stopPlay();
    renderAll();
  }

  function currentRow() {
    return state.data.sets[state.set].filter(function (r) { return r.toi === state.target; })[0];
  }
  function currentReplay() { return state.replays[state.set + ":" + state.target]; }

  function renderAll() {
    renderFilters();
    renderList();
    renderTarget();
    renderScatter();
    renderMatrices();
    renderFidelity();
  }

  // ---------- Filtros y lista ----------
  function renderFilters() {
    var boxes = [["ALL", { en: "All", es: "Todos" }], ["PLANETA_PROBABLE", { en: "Likely planet", es: "Planeta probable" }],
                 ["NECESITA_REVISION", { en: "Review", es: "Revisión" }], ["FALSO_POSITIVO", { en: "False positive", es: "Falso positivo" }]];
    $("box-filters").innerHTML = boxes.map(function (b) {
      return '<button type="button" class="chip" data-box="' + b[0] + '" aria-pressed="' + (state.filter === b[0]) + '">' + esc(t(b[1])) + "</button>";
    }).join("");
    $("box-filters").querySelectorAll("button").forEach(function (b) {
      b.onclick = function () { state.filter = b.getAttribute("data-box"); renderFilters(); renderList(); };
    });
  }

  function renderList() {
    var rows = state.data.sets[state.set].filter(function (r) {
      var okBox = state.filter === "ALL" || r.triage_box === state.filter;
      var q = state.search;
      var okQ = !q || r.toi.toLowerCase().indexOf(q) >= 0 || String(r.tic_id).indexOf(q) >= 0;
      return okBox && okQ;
    });
    $("list-count").textContent = rows.length + " / " + state.data.sets[state.set].length + " " + t({ en: "targets", es: "objetivos" });
    $("target-list").innerHTML = rows.map(function (r) {
      return '<li><button type="button" data-toi="' + esc(r.toi) + '" aria-current="' + (r.toi === state.target) + '">' +
        '<span>' + esc(r.toi) + ' <span class="disp">' + esc(r.tfopwg_disp) + "</span></span>" + pill(r.triage_box) + "</button></li>";
    }).join("");
    $("target-list").querySelectorAll("button").forEach(function (b) {
      b.onclick = function () { state.target = b.getAttribute("data-toi"); state.stage = 0; stopPlay(); renderList(); renderTarget(); renderScatter(); };
    });
  }

  // ---------- Objetivo y etapas ----------
  function renderTarget() {
    var r = currentRow(), rep = currentReplay();
    if (!r) return;
    $("target-head").innerHTML =
      "<h3>" + esc(r.toi) + "</h3>" +
      '<span class="kv">TIC <b>' + esc(r.tic_id) + "</b></span>" +
      '<span class="kv">ExoFOP <b>' + esc(t(DISP[r.tfopwg_disp] || { en: r.tfopwg_disp, es: r.tfopwg_disp })) + "</b></span>" +
      '<span class="kv">' + t({ en: "Published box", es: "Caja publicada" }) + " " + pill(r.triage_box) + "</span>" +
      '<span class="kv">' + t({ en: "Set", es: "Conjunto" }) + ": <b>" + esc(t(SETS[state.set])) + "</b></span>";

    // Barra de etapas. Las etapas posteriores a la que decidió quedan como "no ejecutada".
    $("stagebar").innerHTML = STAGES.map(function (s, i) {
      var st = rep.stages.filter(function (x) { return x.id === s.id; })[0] || { status: "skip" };
      var label = t(STATUS[st.status]);
      if (st.box && (st.status === "decided" || st.changed)) label += ": " + st.box;
      return '<button type="button" role="tab" class="stage ' + (st.status === "skip" ? "skipped" : st.status) + (i > state.stage ? " future" : "") + '" data-i="' + i + '" aria-selected="' + (i === state.stage) + '">' +
        '<span class="n">' + t({ en: "Stage", es: "Etapa" }) + " " + i + '</span><span class="t">' + esc(t(s.name)) + '</span><span class="s">' + esc(label) + "</span></button>";
    }).join("");
    $("stagebar").querySelectorAll("button").forEach(function (b) {
      b.onclick = function () { stopPlay(); goStage(Number(b.getAttribute("data-i"))); };
    });
    $("prev-stage").disabled = state.stage === 0;
    $("next-stage").disabled = state.stage === STAGES.length - 1;
    renderStageDetail();

    // Comparación entre la caja recalculada en el navegador y la publicada.
    var match = rep.box === r.triage_box;
    $("verify-line").innerHTML = t({ en: "Decision logic re-applied in the browser: ", es: "Lógica de decisión reaplicada en el navegador: " }) + pill(rep.box) +
      " · " + t({ en: "published: ", es: "publicada: " }) + pill(r.triage_box) + " · " +
      (match ? '<span class="good">✓ ' + t({ en: "match", es: "coincide" }) + "</span>" : '<span class="bad">✗ ' + t({ en: "differs", es: "difiere" }) + "</span>");
    try { history.replaceState(null, "", "#t=" + state.set + ":" + r.toi); } catch (e) {}
  }

  function goStage(i) {
    state.stage = Math.max(0, Math.min(STAGES.length - 1, i));
    renderTarget();
  }

  function togglePlay() {
    if (state.timer) { stopPlay(); return; }
    if (state.stage >= STAGES.length - 1) state.stage = 0;
    $("play-stages").innerHTML = "❚❚ <span lang=\"en\">Pause</span><span lang=\"es\">Pausa</span>";
    renderTarget();
    state.timer = setInterval(function () {
      if (state.stage >= STAGES.length - 1) { stopPlay(); return; }
      goStage(state.stage + 1);
    }, 2200);
  }
  function stopPlay() {
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    $("play-stages").innerHTML = "▶ <span lang=\"en\">Play</span><span lang=\"es\">Reproducir</span>";
  }

  // Texto de la decisión de una etapa.
  function decisionText(st) {
    if (st.status === "na") return t({ en: "This rule does not apply to this target: it only acts on targets that reached this point in NECESITA_REVISION (binary rule) or in PLANETA_PROBABLE (guards).", es: "Esta regla no aplica a este objetivo: solo actúa sobre objetivos que llegan a este punto en NECESITA_REVISION (regla de binaria) o en PLANETA_PROBABLE (guardas)." });
    if (st.status === "skip") return t({ en: "This stage was not run for this target, because an earlier stage already decided its box.", es: "Esta etapa no se ejecutó para este objetivo, porque una etapa anterior ya decidió su caja." });
    if (st.status === "decided" && st.box) return t({ en: "This stage decides: ", es: "Esta etapa decide: " }) + pill(st.box);
    if (st.changed) return t({ en: "This stage changes the box to ", es: "Esta etapa cambia la caja a " }) + pill(st.box);
    if (st.status === "applied") return t({ en: "Evaluated. Box after this stage: ", es: "Evaluada. Caja después de esta etapa: " }) + pill(st.box);
    return t({ en: "Passed: the target continues to the next stage.", es: "Superada: el objetivo pasa a la etapa siguiente." });
  }

  function renderStageDetail() {
    var r = currentRow(), rep = currentReplay();
    var s = STAGES[state.stage];
    var st = rep.stages.filter(function (x) { return x.id === s.id; })[0] || { status: "skip" };
    var cfg = state.data.config;
    var body = "";

    if (s.id === "data") {
      body = '<div class="kvgrid">' +
        kv(t({ en: "Sectors used", es: "Sectores usados" }), esc(r.n_sectors) + " <span class=\"muted\">(" + esc(r.sectors_used) + ")</span>") +
        kv(t({ en: "Detection track", es: "Pista de detección" }), esc(r.detection_track)) +
        "</div>";
    }

    if (s.id === "hard1d") {
      var hv = AstroHuntDecision.hardVetoes(r, cfg);
      var c = hv.checks;
      body = '<div class="kvgrid">' +
        kv(t({ en: "Period, 1 sector (d)", es: "Periodo, 1 sector (d)" }), fmt(r.p_1sec)) +
        kv(t({ en: "Period, stitched (d)", es: "Periodo, cosido (d)" }), fmt(r.p_ms)) +
        kv(t({ en: "ExoFOP reference period (d)", es: "Periodo de referencia ExoFOP (d)" }), fmt(r.p_ref_days)) +
        kv(t({ en: "Period match (stitched)", es: "Coincidencia de periodo (cosido)" }), esc(r.p_class_ms)) +
        kv("SNR 1 sector", fmt(r.snr_1sec)) +
        kv(t({ en: "SNR stitched", es: "SNR cosido" }), fmt(r.snr_ms)) +
        kv(t({ en: "Depth (ppm)", es: "Profundidad (ppm)" }), fmt(r.depth_ppm_ms)) +
        kv(t({ en: "Transits", es: "Tránsitos" }), fmt(r.n_transits_ms)) +
        kv(t({ en: "Harmonic flag", es: "Bandera armónica" }), esc(r.period_alias_flag)) +
        "</div>";
      body += '<div class="tablebox"><table><thead><tr><th>' + t({ en: "Hard veto", es: "Veto duro" }) + "</th><th>" + t({ en: "Value", es: "Valor" }) + "</th><th>" + t({ en: "Threshold", es: "Umbral" }) + "</th><th>" + t({ en: "Result", es: "Resultado" }) + "</th></tr></thead><tbody>";
      body += "<tr><td><code>min_snr</code></td><td>" + fmt(c[0].value) + " σ</td><td>≥ " + c[0].threshold + "</td><td class=\"" + (c[0].passed ? "pass-txt\">✓" : "fail-txt\">✗") + "</td></tr>";
      body += "<tr><td><code>secondary_eclipse_dual</code></td><td>" + t({ en: "detrended", es: "destendenciada" }) + " " + fmt(c[1].det) + " σ · " + t({ en: "raw", es: "cruda" }) + " " + fmt(c[1].raw) + " σ · " +
        t({ en: "secondary/primary depth", es: "profundidad secundaria/primaria" }) + " " + (c[1].ratio === null ? "—" : fmt(c[1].ratio * 100, 1) + " %") + "</td><td>&gt; " + c[1].threshold + " σ " +
        t({ en: "with confirmation ≥", es: "con confirmación ≥" }) + " " + cfg.vetoes.secondary_dual_confirm_snr + " σ " + t({ en: "(or raw &gt;", es: "(o cruda &gt;" }) + " " + cfg.vetoes.secondary_raw_override_snr + " σ), " +
        t({ en: "depth &gt;", es: "profundidad &gt;" }) + " " + (cfg.vetoes.max_secondary_depth_ratio * 100) + " %</td><td class=\"" + (c[1].passed ? "pass-txt\">✓" : "fail-txt\">✗") + "</td></tr>";
      body += "<tr><td><code>max_rp_rjup</code></td><td>" + (c[2].detail ? esc(c[2].detail) : "—") + "</td><td>≤ " + c[2].threshold + " R_Jup</td><td class=\"" + (c[2].passed ? "pass-txt\">✓" : "fail-txt\">✗") + "</td></tr>";
      body += "</tbody></table></div>";
      body += '<p class="small muted">' + t({ en: "The SNR and secondary-eclipse vetos are recomputed in the browser from the recorded values. The radius veto depends on the stellar radius, which is not stored in the results table, so its outcome is taken from the recorded filter.",
                                            es: "Los vetos de SNR y de eclipse secundario se recalculan en el navegador a partir de los valores registrados. El veto de radio depende del radio estelar, que no está guardado en la tabla de resultados, así que su resultado se toma del filtro registrado." }) + "</p>";
      body += '<div class="kvgrid">' +
        kv(t({ en: "Odd/even difference (σ)", es: "Diferencia par/impar (σ)" }), fmt(r.odd_even_sigma)) +
        kv("ΔBIC EB 2P vs P", fmt(r.eb_2p_delta_bic)) +
        kv(t({ en: "2P binary flag", es: "Bandera de binaria 2P" }), yesNo(r.eb_2p_flagged)) +
        kv(t({ en: "Recorded hard-veto result", es: "Resultado registrado de vetos duros" }), r.passed_hard_1d ? "PASS" : "FAIL: " + esc(r.hard_fail_filter)) +
        "</div>";
    }

    if (s.id === "tpf") {
      if (!r.tpf_gate_evaluated) {
        body = '<p class="muted">' + t({ en: "The TPF gate was not evaluated for this target.", es: "La compuerta TPF no se evaluó para este objetivo." }) + "</p>";
      } else {
        body = '<div class="kvgrid">' +
          kv(t({ en: "Anchor sector", es: "Sector ancla" }), fmt(r.tpf_sector_used)) +
          kv(t({ en: "Centroid offset", es: "Desplazamiento del centroide" }), fmt(r.tpf_offset_arcsec) + "″") +
          kv(t({ en: "Offset significance", es: "Significancia del desplazamiento" }), fmt(r.tpf_offset_sigma) + " σ") +
          kv(t({ en: "Peak SNR", es: "SNR del pico" }), fmt(r.tpf_peak_snr) + " σ") +
          kv(t({ en: "Sectors clear FP", es: "Sectores con FP claro" }), fmt(r.tpf_n_clear_fp)) +
          kv(t({ en: "Sectors strong on target", es: "Sectores fuertes sobre el blanco" }), fmt(r.tpf_n_on_target_strong)) +
          kv(t({ en: "Contaminant Gaia DR3", es: "Contaminante Gaia DR3" }), r.tpf_contaminant_gaia_id ? esc(r.tpf_contaminant_gaia_id) : "—") +
          kv(t({ en: "Gate triggered FP", es: "La compuerta marcó FP" }), yesNo(r.pre_gate_tpf_fp)) +
          "</div>";
        if (r.tpf_per_sector && r.tpf_per_sector.length) {
          body += '<div class="tablebox"><table><thead><tr><th>' + t({ en: "Sector", es: "Sector" }) + "</th><th>" + t({ en: "Transits", es: "Tránsitos" }) +
            "</th><th>" + t({ en: "Offset", es: "Desplaz." }) + "</th><th>σ</th><th>" + t({ en: "Peak SNR", es: "SNR pico" }) + "</th><th>" +
            t({ en: "Peak in SPOC aperture", es: "Pico en apertura SPOC" }) + "</th><th>" + t({ en: "Closest Gaia (sep.)", es: "Gaia más cercana (sep.)" }) + "</th><th>" +
            t({ en: "Gaia can explain depth", es: "Gaia explica la profundidad" }) + "</th><th>" + t({ en: "Sector class", es: "Clase del sector" }) + "</th></tr></thead><tbody>";
          r.tpf_per_sector.forEach(function (p) {
            body += "<tr><td>" + fmt(p.sector) + "</td><td>" + fmt(p.n_transits_used) + "</td><td>" + fmt(p.target_offset_arcsec) + "″</td><td>" + fmt(p.target_offset_sigma) +
              "</td><td>" + fmt(p.peak_snr) + "</td><td>" + (p.peak_inside_spoc_aperture === undefined ? "—" : yesNo(p.peak_inside_spoc_aperture)) + "</td><td>" +
              (p.closest_gaia_id ? esc(p.closest_gaia_id) + " (" + fmt(p.closest_gaia_offset_arcsec) + "″)" : "—") + "</td><td>" +
              (p.closest_gaia_capable === undefined || p.closest_gaia_capable === null ? "—" : yesNo(p.closest_gaia_capable)) + "</td><td><code>" + esc(p.sector_classification) + "</code></td></tr>";
          });
          body += "</tbody></table></div>";
        }
        body += '<p class="small muted">' + t({ en: "Recorded gate detail: ", es: "Detalle registrado de la compuerta: " }) + esc(r.tpf_gate_detail) + "</p>";
      }
    }

    if (s.id === "sectordepth") {
      body = '<div class="kvgrid">' +
        kv(t({ en: "Depth inconsistent across sectors", es: "Profundidad inconsistente entre sectores" }), yesNo(r.sector_depth_inconsistent)) +
        kv(t({ en: "Sent to review by this gate", es: "Enviado a revisión por esta compuerta" }), yesNo(r.pre_gate_sector_depth_review)) +
        kv(t({ en: "1D binary rescue evaluated", es: "Rescate 1D de binaria evaluado" }), yesNo(r.sector_depth_rescue_evaluated)) +
        kv(t({ en: "1D binary rescue triggered", es: "Rescate 1D de binaria activado" }), yesNo(r.sector_depth_rescue_triggered)) +
        kv(t({ en: "Odd/even difference (σ)", es: "Diferencia par/impar (σ)" }), fmt(r.odd_even_sigma) + " <span class=\"muted\">(≥ " + cfg.pre_triceratops_gates.sector_depth_eb_odd_even_min_sigma + ")</span>") +
        kv("ΔBIC EB 2P vs P", fmt(r.eb_2p_delta_bic) + " <span class=\"muted\">(≥ " + cfg.pre_triceratops_gates.sector_depth_eb_2p_min_delta_bic + ")</span>") +
        "</div>";
      if (r.sector_depth_rescue_reason) body += '<p class="small muted">' + t({ en: "Recorded rescue reason: ", es: "Motivo registrado del rescate: " }) + esc(r.sector_depth_rescue_reason) + "</p>";
    }

    if (s.id === "longtrack") {
      body = '<div class="kvgrid">' +
        kv(t({ en: "Detection track", es: "Pista de detección" }), esc(r.detection_track)) +
        kv(t({ en: "Transits (stitched)", es: "Tránsitos (cosido)" }), fmt(r.n_transits_ms)) +
        kv(t({ en: "Long-period candidates", es: "Candidatos de periodo largo" }), fmt(r.n_long_period_candidates)) +
        "</div>";
    }

    if (s.id === "triceratops") {
      if (r.triceratops_status !== "OK") {
        body = '<div class="kvgrid">' + kv(t({ en: "TRICERATOPS status", es: "Estado de TRICERATOPS" }), "<code>" + esc(r.triceratops_status) + "</code>") + "</div>";
      } else {
        var tri = st.detail || {};
        body = '<div class="kvgrid">' +
          kv("FPP (median)", fmt(r.triceratops_fpp)) +
          kv("NFPP (median)", fmt(r.triceratops_nfpp)) +
          kv("FPP [Q25, Q75]", "[" + fmt(r.triceratops_fpp_q25) + ", " + fmt(r.triceratops_fpp_q75) + "]") +
          kv("NFPP [Q25, Q75]", "[" + fmt(r.triceratops_nfpp_q25) + ", " + fmt(r.triceratops_nfpp_q75) + "]") +
          kv(t({ en: "Seeds used", es: "Semillas usadas" }), fmt(r.triceratops_n_seeds_used)) +
          kv(t({ en: "Box from median", es: "Caja según la mediana" }), tri.medianBox ? pill(tri.medianBox) : "—") +
          kv(t({ en: "IQR crosses a boundary", es: "El IQR cruza una frontera" }), tri.iqrCrosses === undefined ? "—" : yesNo(tri.iqrCrosses)) +
          "</div>";
        if (r.triceratops_per_seed && r.triceratops_per_seed.length) {
          body += '<div class="tablebox"><table><thead><tr><th>' + t({ en: "Seed", es: "Semilla" }) + "</th><th>FPP</th><th>NFPP</th><th>" + t({ en: "Box", es: "Caja" }) + "</th></tr></thead><tbody>";
          r.triceratops_per_seed.forEach(function (p) {
            body += "<tr><td>" + fmt(p.seed) + "</td><td>" + fmt(p.fpp) + "</td><td>" + fmt(p.nfpp) + "</td><td>" + pill(p.box) + "</td></tr>";
          });
          body += "</tbody></table></div>";
        }
      }
    }

    if (s.id === "oneb") {
      var eb = st.detail || {};
      body = '<div class="kvgrid">' +
        kv("FPP (median)", fmt(r.triceratops_fpp) + " <span class=\"muted\">(≥ " + cfg.on_target_eb_rule.min_fpp_median + ")</span>") +
        kv("FPP Q25", fmt(r.triceratops_fpp_q25) + " <span class=\"muted\">(≥ " + cfg.on_target_eb_rule.min_fpp_q25 + ")</span>") +
        kv("NFPP (median)", fmt(r.triceratops_nfpp) + " <span class=\"muted\">(≤ " + cfg.on_target_eb_rule.max_nfpp_median + ")</span>") +
        kv(t({ en: "Rule triggered (recorded)", es: "Regla activada (registrado)" }), yesNo(r.eb_rule_triggered)) +
        kv(t({ en: "Recorded reason", es: "Motivo registrado" }), r.eb_rule_reason ? esc(r.eb_rule_reason) : "—") +
        kv(t({ en: "Recorded block reason", es: "Motivo de bloqueo registrado" }), r.eb_rule_block_reason ? "<code>" + esc(r.eb_rule_block_reason) + "</code>" : "—") +
        "</div>";
      if (eb.reasons && eb.reasons.length) body += '<p class="small">' + t({ en: "1D binary evidence found by the browser: ", es: "Evidencia 1D de binaria encontrada por el navegador: " }) + eb.reasons.map(function (x) { return "<code>" + esc(x) + "</code>"; }).join(", ") + "</p>";
    }

    if (s.id === "guards") {
      body = '<div class="kvgrid">' +
        kv(t({ en: "2P binary flag", es: "Bandera de binaria 2P" }), yesNo(r.eb_2p_flagged)) +
        kv(t({ en: "2P guard triggered (recorded)", es: "Guarda 2P activada (registrado)" }), yesNo(r.t4_probable_eb2p_guard_triggered)) +
        kv(t({ en: "Period (d)", es: "Periodo (d)" }), fmt(r.p_ms) + " <span class=\"muted\">(≥ " + cfg.post_triceratops_guards.probable_dual_secondary_min_period_days + ")</span>") +
        kv(t({ en: "Secondary SNR detrended / raw", es: "SNR secundario destendenciada / cruda" }), fmt(r.secondary_snr) + " / " + fmt(r.raw_secondary_snr) + " σ <span class=\"muted\">(≥ " + cfg.post_triceratops_guards.probable_dual_secondary_min_snr + ")</span>") +
        kv(t({ en: "Secondary guard triggered (recorded)", es: "Guarda de secundario activada (registrado)" }), yesNo(r.probable_sec_guard_triggered)) +
        "</div>";
    }

    if (s.id === "final") {
      body = '<div class="kvgrid">' +
        kv(t({ en: "Published box", es: "Caja publicada" }), pill(r.triage_box)) +
        kv(t({ en: "Box from browser logic", es: "Caja según la lógica del navegador" }), pill(rep.box)) +
        kv(t({ en: "ExoFOP disposition", es: "Disposición en ExoFOP" }), esc(r.tfopwg_disp)) +
        "</div>" +
        '<p class="small"><span class="muted">decided_by:</span> <code>' + esc(r.decided_by) + "</code></p>";
    }

    $("stage-detail").innerHTML = "<h3>" + t({ en: "Stage", es: "Etapa" }) + " " + state.stage + " · " + esc(t(s.name)) + "</h3>" +
      '<p class="why"><strong>' + t({ en: "What it does and why: ", es: "Qué hace y por qué: " }) + "</strong>" + esc(t(s.what)) + "</p>" +
      body +
      (s.id === "final" ? "" : '<div class="decision ' + st.status + '">' + decisionText(st) + "</div>");
  }

  // ---------- Mapa FPP / NFPP ----------
  function renderScatter() {
    var svg = $("scatter");
    var rows = state.data.sets[state.set];
    var tc = state.data.config.triceratops;
    var W = 640, H = 440, L = 70, R = 20, T = 20, B = 56;
    // FPP lineal de 0 a 1.
    var X = function (v) { return L + v * (W - L - R); };
    // NFPP logarítmico de 1e-6 a 1; los ceros (y valores < 1e-6) van a la línea base 1e-6, rotulada "0".
    var LO = -6;
    var Y = function (v) {
      var l = (v === null || v <= 1e-6) ? LO : Math.log(v) / Math.LN10;
      return H - B - (l - LO) / (0 - LO) * (H - T - B);
    };
    var out = "";
    [0, 0.25, 0.5, 0.75, 1].forEach(function (v) {
      out += '<line class="axis" x1="' + X(v) + '" y1="' + T + '" x2="' + X(v) + '" y2="' + (H - B) + '" opacity=".35"/>';
      out += '<text x="' + X(v) + '" y="' + (H - B + 18) + '" text-anchor="middle">' + v + "</text>";
    });
    [[1e-6, "0"], [1e-5, "1e-5"], [1e-4, "1e-4"], [1e-3, "0.001"], [1e-2, "0.01"], [1e-1, "0.1"], [1, "1"]].forEach(function (tk) {
      out += '<line class="axis" x1="' + L + '" y1="' + Y(tk[0]) + '" x2="' + (W - R) + '" y2="' + Y(tk[0]) + '" opacity=".35"/>';
      out += '<text x="' + (L - 8) + '" y="' + (Y(tk[0]) + 4) + '" text-anchor="end">' + tk[1] + "</text>";
    });
    // Umbrales publicados: FPP = 0.50 (planeta probable), NFPP = 0.001 y NFPP = 0.10.
    out += '<line class="thr" x1="' + X(tc.likely_planet_max_fpp) + '" y1="' + T + '" x2="' + X(tc.likely_planet_max_fpp) + '" y2="' + (H - B) + '"/>';
    out += '<text x="' + (X(tc.likely_planet_max_fpp) + 4) + '" y="' + (T + 14) + '">FPP = ' + tc.likely_planet_max_fpp + "</text>";
    [tc.likely_planet_max_nfpp, tc.likely_nfp_min_nfpp].forEach(function (v) {
      out += '<line class="thr" x1="' + L + '" y1="' + Y(v) + '" x2="' + (W - R) + '" y2="' + Y(v) + '"/>';
      out += '<text x="' + (W - R - 4) + '" y="' + (Y(v) - 5) + '" text-anchor="end">NFPP = ' + v + "</text>";
    });
    out += '<text x="' + ((L + W - R) / 2) + '" y="' + (H - 12) + '" text-anchor="middle">FPP</text>';
    out += '<text transform="translate(18 ' + ((T + H - B) / 2) + ') rotate(-90)" text-anchor="middle">NFPP (' + t({ en: "log scale", es: "escala log" }) + ")</text>";
    var colors = { PLANETA_PROBABLE: "#7ee0a8", FALSO_POSITIVO: "#ff9a9a", NECESITA_REVISION: "#ffd27a" };
    var skipped = 0;
    rows.forEach(function (r) {
      if (r.triceratops_status !== "OK" || r.triceratops_fpp === null || r.triceratops_nfpp === null) { skipped++; return; }
      var sel = r.toi === state.target;
      // Forma según la disposición de ExoFOP: círculo = planeta (CP/KP), rombo = FP.
      var cx = X(r.triceratops_fpp), cy = Y(r.triceratops_nfpp), col = colors[r.triage_box];
      var shape = r.tfopwg_disp === "FP"
        ? '<rect class="pt" x="-6" y="-6" width="12" height="12" transform="translate(' + cx + " " + cy + ') rotate(45)" fill="' + col + '" fill-opacity=".85" stroke="' + (sel ? "#fff" : "#05030f") + '" stroke-width="' + (sel ? 2.5 : 1) + '"/>'
        : '<circle class="pt" cx="' + cx + '" cy="' + cy + '" r="' + (sel ? 9 : 6) + '" fill="' + col + '" fill-opacity=".85" stroke="' + (sel ? "#fff" : "#05030f") + '" stroke-width="' + (sel ? 2.5 : 1) + '"/>';
      out += '<g data-toi="' + esc(r.toi) + '" tabindex="0" role="button" aria-label="' + esc(r.toi) + '">' + shape + "<title>" + esc(r.toi + " · " + r.tfopwg_disp + " · FPP " + r.triceratops_fpp + " · NFPP " + r.triceratops_nfpp + " · " + r.triage_box) + "</title></g>";
    });
    svg.setAttribute("viewBox", "0 0 640 440");
    svg.innerHTML = out;
    svg.querySelectorAll("g[data-toi]").forEach(function (g) {
      var open = function () { state.target = g.getAttribute("data-toi"); state.stage = 5; stopPlay(); renderList(); renderTarget(); renderScatter(); $("explorer").scrollIntoView(); };
      g.addEventListener("click", open);
      g.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
    $("scatter-note").textContent = t({
      en: "Color = published box (green PLANETA_PROBABLE, yellow NECESITA_REVISION, red FALSO_POSITIVO). Circle = CP/KP, diamond = FP. NFPP uses a logarithmic scale; NFPP = 0 is drawn on the bottom line labeled 0. " + skipped + " target(s) without a TRICERATOPS result are not shown.",
      es: "Color = caja publicada (verde PLANETA_PROBABLE, amarillo NECESITA_REVISION, rojo FALSO_POSITIVO). Círculo = CP/KP, rombo = FP. NFPP usa escala logarítmica; NFPP = 0 se dibuja en la línea inferior rotulada 0. " + skipped + " objetivo(s) sin resultado de TRICERATOPS no se muestran."
    });
  }

  // ---------- Matrices de resultados ----------
  function matrix(set) {
    var rows = state.data.sets[set];
    var boxes = ["PLANETA_PROBABLE", "NECESITA_REVISION", "FALSO_POSITIVO"];
    var groups = [["CP/KP", function (d) { return d === "CP" || d === "KP"; }], ["FP", function (d) { return d === "FP"; }]];
    var h = '<table><caption>' + esc(t(SETS[set])) + '</caption><thead><tr><th>ExoFOP</th>' + boxes.map(function (b) { return "<th><code>" + b + "</code></th>"; }).join("") + "<th>Total</th></tr></thead><tbody>";
    groups.forEach(function (g) {
      var sub = rows.filter(function (r) { return g[1](r.tfopwg_disp); });
      h += "<tr><th scope=\"row\">" + g[0] + "</th>" + boxes.map(function (b) {
        return "<td>" + sub.filter(function (r) { return r.triage_box === b; }).length + "</td>";
      }).join("") + "<td>" + sub.length + "</td></tr>";
    });
    return h + "</tbody></table>";
  }
  function renderMatrices() {
    $("matrices").innerHTML = '<p class="small muted">' + t({ en: "Where each target landed, by ExoFOP disposition (counted from the published result tables):", es: "Dónde quedó cada objetivo, según su disposición en ExoFOP (contado desde las tablas de resultados publicadas):" }) + "</p>" +
      matrix("blind") +
      '<p class="small muted">' + t({ en: "The explorer and this table show only the blind validation set, the one that measures performance on unseen targets. The calibration results are archived in the repository.", es: "El explorador y esta tabla muestran solo el conjunto de validación ciega, que es el que mide el desempeño con objetivos inéditos. Los resultados de calibración están archivados en el repositorio." }) + "</p>";
  }

  // ---------- Fidelidad ----------
  function renderFidelity() {
    var parts = [], ok = 0, n = 0;
    ["blind"].forEach(function (s) {
      var rows = state.data.sets[s];
      var m = rows.filter(function (r) { return state.replays[s + ":" + r.toi].box === r.triage_box; }).length;
      ok += m; n += rows.length;
      parts.push(esc(t(SETS[s])) + ": <b>" + m + "/" + rows.length + "</b>");
    });
    $("fidelity").innerHTML = t({
      en: "The browser re-applies the pipeline's decision logic, with the frozen thresholds of <code>config.yaml</code>, to the values recorded for each target. The resulting box matches the published box for <b>" + ok + "/" + n + "</b> targets (",
      es: "El navegador vuelve a aplicar la lógica de decisión del pipeline, con los umbrales congelados de <code>config.yaml</code>, a los valores registrados de cada objetivo. La caja resultante coincide con la publicada en <b>" + ok + "/" + n + "</b> objetivos ("
    }) + parts.join("; ") + "). " + t({
      en: "BLS, difference images and TRICERATOPS are not recomputed here; their recorded outputs are used as inputs.",
      es: "Aquí no se recalculan BLS, las imágenes diferencia ni TRICERATOPS; se usan como entrada sus salidas registradas."
    });
    $("sources").innerHTML = state.data.sources.map(function (s) {
      return "<li><code>" + esc(s.file) + "</code> · SHA-256 <code>" + esc(s.sha256) + "</code></li>";
    }).join("");
  }
})();
