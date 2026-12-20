/*
 * decision.js: capa de decisión de astro_hunt v3.6 portada a JavaScript.
 *
 * QUÉ HACE
 *   Reproduce, objetivo por objetivo, la cascada de decisión de
 *   src/run_validation_suite_v36.py (_evaluate_single_target_v36) usando los valores
 *   que el pipeline ya calculó y guardó en los CSV de resultados: SNR y vetos 1D,
 *   compuerta TPF, profundidad entre sectores, FPP/NFPP de TRICERATOPS por semilla, etc.
 *
 * QUÉ NO HACE
 *   No ejecuta BLS, no construye imágenes diferencia TPF y no corre TRICERATOPS.
 *   Esas etapas necesitan datos FITS, catálogos Gaia y cálculo Monte Carlo en Python.
 *   Aquí se toman sus salidas registradas y se vuelve a aplicar SOLO la lógica de
 *   decisión, con los umbrales congelados de config.yaml (incluidos en data/).
 *
 * FIDELIDAD
 *   Cada umbral se lee de la configuración exportada, nunca se escribe a mano aquí,
 *   y el orden de las etapas es el mismo que en el código Python.
 */
(function (root) {
  "use strict";

  // Equivale a float(x or 0.0) en Python: valores vacíos o no finitos cuentan como 0.
  function f0(v) {
    var x = Number(v);
    return (v === null || v === undefined || v === "" || !isFinite(x)) ? 0 : x;
  }
  // Equivale a _parse_finite_float: devuelve null si falta o no es finito.
  function finite(v) {
    if (v === null || v === undefined || v === "") return null;
    var x = Number(v);
    return isFinite(x) ? x : null;
  }

  // classify_triceratops_result (src/triceratops_vetter.py) con los umbrales publicados
  // de Giacalone et al. (2021). El radio solo cambia la etiqueta [VALIDADO] /
  // [GIGANTE_SIN_VALIDAR], nunca la caja, por eso no hace falta aquí.
  function classifyTriceratops(fpp, nfpp, tc) {
    if (fpp === null || nfpp === null) return "NECESITA_REVISION";
    if (nfpp > tc.likely_nfp_min_nfpp) return "FALSO_POSITIVO";
    if (fpp < tc.likely_planet_max_fpp && nfpp < tc.likely_planet_max_nfpp) return "PLANETA_PROBABLE";
    return "NECESITA_REVISION";
  }

  // Vetos duros 1D (src/transit_hunter.py). El veto de radio (Rp > 2 R_Jup) depende del
  // radio estelar, que no está en el CSV; por eso se toma del registro cuando fue ese
  // el filtro que falló, y se indica explícitamente.
  function hardVetoes(row, cfg) {
    var v = cfg.vetoes;
    var snr = f0(row.snr_ms);
    var s = f0(row.secondary_snr), rs = f0(row.raw_secondary_snr);
    var confirmed = (s > v.max_secondary_snr && rs >= v.secondary_dual_confirm_snr) ||
                    (rs > v.max_secondary_snr && s >= v.secondary_dual_confirm_snr) ||
                    (rs > v.secondary_raw_override_snr);
    var effDepth = Math.max(f0(row.secondary_depth_ppm), f0(row.raw_secondary_depth_ppm));
    var depth = f0(row.depth_ppm_ms);
    var secFail = confirmed && effDepth > v.max_secondary_depth_ratio * Math.max(depth, 1e-6);
    var rpFromRecord = row.hard_fail_filter === "max_rp_rjup";
    return {
      checks: [
        { id: "min_snr", value: snr, threshold: v.min_snr, passed: snr >= v.min_snr, recomputed: true },
        { id: "secondary_eclipse_dual", value: Math.max(s, rs), det: s, raw: rs, confirmed: confirmed,
          effDepth: effDepth, ratio: depth > 0 ? effDepth / depth : null,
          threshold: v.max_secondary_snr, passed: !secFail, recomputed: true },
        { id: "max_rp_rjup", threshold: v.max_rp_rjup, passed: !rpFromRecord, recomputed: false,
          detail: row.hard_fail_filter === "max_rp_rjup" ? row.hard_fail_detail : "" }
      ],
      failed: [snr < v.min_snr ? "min_snr" : null, secFail ? "secondary_eclipse_dual" : null,
               rpFromRecord ? "max_rp_rjup" : null].filter(Boolean)
    };
  }

  // Rescate 1D fuerte cuando la profundidad cambia entre sectores
  // (evaluate_sector_depth_eb_rescue_v36).
  function sectorDepthRescue(row, cfg) {
    var pg = cfg.pre_triceratops_gates, v = cfg.vetoes;
    if (pg.sector_depth_eb_rescue_enabled === false) return { triggered: false, reasons: [] };
    var flag = row.period_alias_flag || "NONE";
    var half = flag === "PERIODO_ALIAS_0.5x"; // protege planetas detectados a mitad de periodo
    var prim = f0(row.depth_ppm_ms);
    var eff = Math.max(f0(row.secondary_depth_ppm), f0(row.raw_secondary_depth_ppm));
    var reasons = [];
    if (flag === "PERIODO_AMBIGUO_PARIDAD" && f0(row.odd_even_sigma) >= pg.sector_depth_eb_odd_even_min_sigma)
      reasons.push("sd_1d_parity");
    if (!half && f0(row.eb_2p_delta_bic) >= pg.sector_depth_eb_2p_min_delta_bic)
      reasons.push("sd_1d_eb2p");
    if (f0(row.secondary_snr) >= pg.sector_depth_eb_sub_sec_min_snr &&
        f0(row.raw_secondary_snr) >= pg.sector_depth_eb_sub_sec_min_snr &&
        prim > 0 && eff > v.max_secondary_depth_ratio * prim)
      reasons.push("sd_1d_dual_secondary");
    return { triggered: reasons.length > 0, reasons: reasons };
  }

  // Caja de TRICERATOPS tras la política adaptativa de semillas (apply_adaptive_iqr_policy).
  function triceratopsStage(row, cfg) {
    var tc = cfg.triceratops;
    var status = row.triceratops_status;
    if (status !== "OK") return { status: status, box: null, seedDisagreement: null };
    var n = f0(row.triceratops_n_seeds_used);
    var fpp = finite(row.triceratops_fpp), nfpp = finite(row.triceratops_nfpp);
    var medianBox = classifyTriceratops(fpp, nfpp, tc);
    var out = { status: status, nSeeds: n, fpp: fpp, nfpp: nfpp, medianBox: medianBox,
                corners: null, iqrCrosses: false, seedDisagreement: false };
    if (n <= 3) {
      // Con 3 semillas la política solo se detiene si las 3 caen lejos de las fronteras
      // y en la misma región; se adopta la caja de la mediana.
      out.box = medianBox;
      out.mode = "3";
      return out;
    }
    // Con 5 semillas se mira si el rectángulo [Q25, Q75] x [Q25, Q75] cruza una frontera.
    var fq = [finite(row.triceratops_fpp_q25), finite(row.triceratops_fpp_q75)];
    var nq = [finite(row.triceratops_nfpp_q25), finite(row.triceratops_nfpp_q75)];
    var corners = [];
    fq.forEach(function (a) { nq.forEach(function (b) { corners.push(classifyTriceratops(a, b, tc)); }); });
    var distinct = corners.filter(function (c, i) { return corners.indexOf(c) === i; });
    out.corners = corners;
    out.mode = "5";
    if (distinct.length > 1) {
      out.iqrCrosses = true;
      out.seedDisagreement = true;
      out.box = "NECESITA_REVISION";
    } else {
      out.box = medianBox;
    }
    return out;
  }

  // Regla propia de binarias eclipsantes sobre el blanco (apply_on_target_eb_rule_v36).
  function onTargetEbRule(row, triBox, seedDisagreement, cfg) {
    var eb = cfg.on_target_eb_rule, v = cfg.vetoes;
    var res = { applicable: false, triggered: false, reasons: [], block: "" };
    if (eb.enabled === false) { res.block = "disabled"; return res; }
    var flag = row.period_alias_flag || "NONE";
    var half = (eb.exclude_half_period_alias_from_eb2p !== false) && flag === "PERIODO_ALIAS_0.5x";
    var prim = f0(row.depth_ppm_ms);
    var eff = Math.max(f0(row.secondary_depth_ppm), f0(row.raw_secondary_depth_ppm));
    var sub = f0(row.secondary_snr) >= eb.subthreshold_secondary_min_snr &&
              f0(row.raw_secondary_snr) >= eb.subthreshold_secondary_min_snr &&
              prim > 0 && eff > v.max_secondary_depth_ratio * prim;
    var status = row.triceratops_status;
    if (status === "OK" && triBox === "NECESITA_REVISION") {
      res.applicable = true;
      if (seedDisagreement) { res.block = "seed_disagreement"; return res; }
      var fpp = finite(row.triceratops_fpp), nfpp = finite(row.triceratops_nfpp), q25 = finite(row.triceratops_fpp_q25);
      if (fpp === null || nfpp === null) { res.block = "missing_or_invalid_fpp_nfpp"; return res; }
      if (q25 === null) { res.block = "missing_or_invalid_fpp_q25"; return res; } // fail-closed
      res.zone = { fpp: fpp, q25: q25, nfpp: nfpp };
      if (fpp < eb.min_fpp_median || q25 < eb.min_fpp_q25 || nfpp > eb.max_nfpp_median) {
        res.block = "triceratops_outside_eb_zone"; return res;
      }
      if (flag === "PERIODO_AMBIGUO_PARIDAD" && f0(row.odd_even_sigma) >= eb.odd_even_min_sigma) res.reasons.push("odd_even_parity");
      if (eb.use_eb_2p_flagged !== false && !half && row.eb_2p_flagged) res.reasons.push("eb_2p_bic");
      if (sub) res.reasons.push("dual_secondary_subthreshold");
      res.triggered = res.reasons.length > 0;
      if (!res.triggered) res.block = "no_1d_eb_evidence";
      return res;
    }
    if (status === "DEGENERADO" && eb.degenerate_eb_rescue_enabled !== false) {
      res.applicable = true;
      if (flag === "PERIODO_AMBIGUO_PARIDAD" && f0(row.odd_even_sigma) >= eb.degenerate_odd_even_min_sigma) res.reasons.push("degen_1d_parity");
      if (!half && f0(row.eb_2p_delta_bic) >= eb.degenerate_eb_2p_min_delta_bic) res.reasons.push("degen_1d_eb2p");
      if (sub) res.reasons.push("degen_1d_dual_secondary");
      res.triggered = res.reasons.length > 0;
      return res;
    }
    res.block = "not_applicable";
    return res;
  }

  // Guardas posteriores a TRICERATOPS (apply_post_triceratops_guards_v36):
  // solo bajan PLANETA_PROBABLE a NECESITA_REVISION, nunca rechazan.
  function postGuards(row, box, cfg) {
    var g = cfg.post_triceratops_guards;
    var res = { applicable: box === "PLANETA_PROBABLE", eb2p: false, sec: false };
    if (box !== "PLANETA_PROBABLE") return res;
    if (g.probable_eb2p_to_review_enabled !== false && row.eb_2p_flagged) { res.eb2p = true; return res; }
    if (g.probable_dual_secondary_to_review_enabled !== false) {
      var prim = f0(row.depth_ppm_ms);
      var eff = Math.max(f0(row.secondary_depth_ppm), f0(row.raw_secondary_depth_ppm));
      if (f0(row.p_ms) >= g.probable_dual_secondary_min_period_days &&
          f0(row.secondary_snr) >= g.probable_dual_secondary_min_snr &&
          f0(row.raw_secondary_snr) >= g.probable_dual_secondary_min_snr &&
          prim > 0 && eff > g.probable_dual_secondary_min_depth_ratio * prim) res.sec = true;
    }
    return res;
  }

  /*
   * Recorre la cascada completa y devuelve, para cada etapa:
   *   status: "decided" (la etapa fija la caja), "pass" (sigue), "skip" (no se evaluó),
   *           "applied" (se evaluó y modificó o confirmó la caja sin detener el flujo)
   *   box: caja resultante si la etapa decide
   */
  function replay(row, cfg) {
    var stages = [];
    var pg = cfg.pre_triceratops_gates;

    // Etapa 0: datos. Todos los objetivos de estos conjuntos tienen curvas SPOC.
    stages.push({ id: "data", status: "pass" });

    // Etapa 1: búsqueda BLS y vetos duros 1D.
    var hv = hardVetoes(row, cfg);
    if (!row.passed_hard_1d) {
      stages.push({ id: "hard1d", status: "decided", box: "FALSO_POSITIVO", detail: hv, filter: row.hard_fail_filter });
      return finish(stages, "FALSO_POSITIVO", "hard_1d:" + row.hard_fail_filter);
    }
    stages.push({ id: "hard1d", status: "pass", detail: hv });

    // Etapa 2: compuerta TPF de centroide por sector + vecinas Gaia.
    if (row.pre_gate_tpf_fp) {
      stages.push({ id: "tpf", status: "decided", box: "FALSO_POSITIVO" });
      return finish(stages, "FALSO_POSITIVO", "pre_gate:tpf_centroid");
    }
    stages.push({ id: "tpf", status: row.tpf_gate_evaluated ? "pass" : "skip" });

    // Etapa 3: profundidad entre sectores, con rescate 1D fuerte.
    var secGate = (pg.sector_depth_inconsistency_to_review !== false) && row.sector_depth_inconsistent;
    if (secGate) {
      var rescue = sectorDepthRescue(row, cfg);
      if (rescue.triggered) {
        stages.push({ id: "sectordepth", status: "decided", box: "FALSO_POSITIVO", rescue: rescue });
        return finish(stages, "FALSO_POSITIVO", "pre_gate:sector_depth_eb_rescue");
      }
      stages.push({ id: "sectordepth", status: "decided", box: "NECESITA_REVISION", rescue: rescue });
      return finish(stages, "NECESITA_REVISION", "pre_gate:sector_depth_inconsistency");
    }
    stages.push({ id: "sectordepth", status: "pass" });

    // Etapa 4: pista de periodo largo con 1-2 tránsitos.
    if (row.detection_track === "LONG_PERIOD_1_2_TRANSITS") {
      stages.push({ id: "longtrack", status: "decided", box: "NECESITA_REVISION" });
      return finish(stages, "NECESITA_REVISION", "long_period_track_1_2_transits");
    }
    stages.push({ id: "longtrack", status: "pass" });

    // Etapa 5: TRICERATOPS multisemilla.
    var tri = triceratopsStage(row, cfg);
    if (tri.box === null) {
      stages.push({ id: "triceratops", status: "skip", detail: tri });
      skipRest(stages);
      return { stages: stages, box: null, decidedBy: "no_reconstruible:" + tri.status };
    }
    var box = tri.box;
    stages.push({ id: "triceratops", status: "applied", box: box, detail: tri });

    // Etapa 6: regla propia de binarias sobre el blanco.
    var eb = onTargetEbRule(row, box, tri.seedDisagreement, cfg);
    if (eb.triggered) {
      box = "FALSO_POSITIVO";
      stages.push({ id: "oneb", status: "applied", box: box, detail: eb, changed: true });
    } else {
      stages.push({ id: "oneb", status: eb.applicable ? "pass" : "na", detail: eb });
    }

    // Etapa 7: guardas posteriores.
    var gd = postGuards(row, box, cfg);
    if (gd.eb2p || gd.sec) {
      box = "NECESITA_REVISION";
      stages.push({ id: "guards", status: "applied", box: box, detail: gd, changed: true });
    } else {
      stages.push({ id: "guards", status: gd.applicable ? "pass" : "na", detail: gd });
    }
    stages.push({ id: "final", status: "decided", box: box });
    return { stages: stages, box: box, decidedBy: "cascade" };
  }

  function skipRest(stages) {
    ["triceratops", "oneb", "guards"].forEach(function (id) {
      if (!stages.some(function (s) { return s.id === id; })) stages.push({ id: id, status: "skip" });
    });
    stages.push({ id: "final", status: "skip" });
  }
  // Cuando una etapa decide, las siguientes no se ejecutan: se marcan como omitidas.
  function finish(stages, box, decidedBy) {
    var order = ["tpf", "sectordepth", "longtrack", "triceratops", "oneb", "guards"];
    order.forEach(function (id) {
      if (!stages.some(function (s) { return s.id === id; })) stages.push({ id: id, status: "skip" });
    });
    stages.push({ id: "final", status: "decided", box: box });
    return { stages: stages, box: box, decidedBy: decidedBy };
  }

  var api = { replay: replay, classifyTriceratops: classifyTriceratops, hardVetoes: hardVetoes };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.AstroHuntDecision = api;
})(typeof window !== "undefined" ? window : globalThis);
