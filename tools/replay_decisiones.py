"""
Réplica en Python de la capa de decisión de astro_hunt v3.6, pensada para comprobar
si las clasificaciones publicadas se pueden reconstruir solo con los valores guardados
en los CSV de resultados. No ejecuta BLS, TPF ni TRICERATOPS: toma sus salidas ya
registradas y aplica, en el mismo orden, la cascada de _evaluate_single_target_v36.
"""
import csv, json, os, sys
from pathlib import Path
import yaml

ROOT = Path(os.environ.get("ASTRO_HUNT_SRC", Path(__file__).resolve().parents[2] / "astro-hunt"))
CFG = yaml.safe_load(open(ROOT / "config.yaml"))

def fnum(v):
    # Convierte a float; devuelve None si falta o no es finito (equivale a _parse_finite_float).
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if x == x and abs(x) != float("inf") else None

def f0(v):
    # Equivale a float(x or 0.0) del código original.
    x = fnum(v)
    return 0.0 if x is None else x

def truthy(v):
    return str(v).strip() == "True"

def classify(fpp, nfpp):
    # classify_triceratops_result sin el radio: el radio solo cambia la etiqueta
    # [VALIDADO]/[GIGANTE_SIN_VALIDAR], nunca la caja.
    tc = CFG["triceratops"]
    if fpp is None or nfpp is None:
        return "NECESITA_REVISION"
    if nfpp > tc["likely_nfp_min_nfpp"]:
        return "FALSO_POSITIVO"
    if fpp < tc["likely_planet_max_fpp"] and nfpp < tc["likely_planet_max_nfpp"]:
        return "PLANETA_PROBABLE"
    return "NECESITA_REVISION"

def triceratops_box(row):
    """Caja de TRICERATOPS antes de las reglas propias. Devuelve (caja, seed_disagreement, etiqueta)."""
    status = row["triceratops_status"]
    if status != "OK":
        # DEGENERADO u otros estados: el CSV guarda la caja final, no la intermedia.
        return None, None, status
    seeds = json.loads(row["triceratops_per_seed_json"] or "[]")
    n = int(f0(row["triceratops_n_seeds_used"]))
    fpp, nfpp = fnum(row["triceratops_fpp"]), fnum(row["triceratops_nfpp"])
    med_box = classify(fpp, nfpp)
    if n <= 3:
        # adaptive_iqr paró en 3 semillas: solo si las 3 caen lejos y en la misma región.
        return med_box, False, "3seeds"
    q = [fnum(row[k]) for k in ("triceratops_fpp_q25", "triceratops_fpp_q75", "triceratops_nfpp_q25", "triceratops_nfpp_q75")]
    corners = {classify(a, b) for a in (q[0], q[1]) for b in (q[2], q[3])}
    if len(corners) > 1:
        return "NECESITA_REVISION", True, "iqr"
    return med_box, False, "5seeds"

def replay(row):
    pg = CFG["pre_triceratops_gates"]; veto = CFG["vetoes"]; eb = CFG["on_target_eb_rule"]; g = CFG["post_triceratops_guards"]
    stages = []
    # Etapa 1: vetos duros 1D
    if not truthy(row["passed_hard_1d"]):
        return "FALSO_POSITIVO", f"hard_1d:{row['hard_fail_filter']}"
    # Etapa 2: compuerta TPF
    if truthy(row["pre_gate_tpf_fp"]):
        return "FALSO_POSITIVO", "pre_gate:tpf_centroid"
    # Etapa 3: profundidad entre sectores + rescate 1D
    sec_gate = bool(pg.get("sector_depth_inconsistency_to_review", True)) and truthy(row["sector_depth_inconsistent"])
    if sec_gate:
        flag = row["period_alias_flag"] or "NONE"
        half = flag == "PERIODO_ALIAS_0.5x"
        prim = f0(row["depth_ppm_ms"]); eff = max(f0(row["secondary_depth_ppm"]), f0(row["raw_secondary_depth_ppm"]))
        trig = False
        if pg.get("sector_depth_eb_rescue_enabled", True):
            if flag == "PERIODO_AMBIGUO_PARIDAD" and f0(row["odd_even_sigma"]) >= pg["sector_depth_eb_odd_even_min_sigma"]: trig = True
            if (not half) and f0(row["eb_2p_delta_bic"]) >= pg["sector_depth_eb_2p_min_delta_bic"]: trig = True
            if f0(row["secondary_snr"]) >= pg["sector_depth_eb_sub_sec_min_snr"] and f0(row["raw_secondary_snr"]) >= pg["sector_depth_eb_sub_sec_min_snr"] and prim > 0 and eff > veto["max_secondary_depth_ratio"] * prim: trig = True
        return ("FALSO_POSITIVO", "pre_gate:sector_depth_eb_rescue") if trig else ("NECESITA_REVISION", "pre_gate:sector_depth_inconsistency")
    # Etapa 4: pista de periodo largo
    if row["detection_track"] == "LONG_PERIOD_1_2_TRANSITS":
        return "NECESITA_REVISION", "long_period_track_1_2_transits"
    # Etapa 5: TRICERATOPS
    box, disagree, tag = triceratops_box(row)
    if box is None:
        return None, f"estado_no_reconstruible:{tag}"
    decided = "triceratops"
    status = row["triceratops_status"]
    # Etapa 6: regla propia de binarias sobre el blanco
    flag = row["period_alias_flag"] or "NONE"
    half = eb.get("exclude_half_period_alias_from_eb2p", True) and flag == "PERIODO_ALIAS_0.5x"
    prim = f0(row["depth_ppm_ms"]); eff = max(f0(row["secondary_depth_ppm"]), f0(row["raw_secondary_depth_ppm"]))
    sub = f0(row["secondary_snr"]) >= eb["subthreshold_secondary_min_snr"] and f0(row["raw_secondary_snr"]) >= eb["subthreshold_secondary_min_snr"] and prim > 0 and eff > veto["max_secondary_depth_ratio"] * prim
    if eb.get("enabled", True) and status == "OK" and box == "NECESITA_REVISION" and not disagree:
        fpp, nfpp, q25 = fnum(row["triceratops_fpp"]), fnum(row["triceratops_nfpp"]), fnum(row["triceratops_fpp_q25"])
        if fpp is not None and nfpp is not None and q25 is not None and not (fpp < eb["min_fpp_median"] or q25 < eb["min_fpp_q25"] or nfpp > eb["max_nfpp_median"]):
            reasons = []
            if flag == "PERIODO_AMBIGUO_PARIDAD" and f0(row["odd_even_sigma"]) >= eb["odd_even_min_sigma"]: reasons.append(1)
            if eb.get("use_eb_2p_flagged", True) and not half and truthy(row["eb_2p_flagged"]): reasons.append(1)
            if sub: reasons.append(1)
            if reasons:
                box, decided = "FALSO_POSITIVO", "on_target_eb"
    # Etapa 7: guardas posteriores
    if box == "PLANETA_PROBABLE":
        if g.get("probable_eb2p_to_review_enabled", True) and truthy(row["eb_2p_flagged"]):
            box, decided = "NECESITA_REVISION", "post_triceratops:eb2p"
        elif g.get("probable_dual_secondary_to_review_enabled", True):
            if f0(row["p_ms"]) >= g["probable_dual_secondary_min_period_days"] and f0(row["secondary_snr"]) >= g["probable_dual_secondary_min_snr"] and f0(row["raw_secondary_snr"]) >= g["probable_dual_secondary_min_snr"] and prim > 0 and eff > g["probable_dual_secondary_min_depth_ratio"] * prim:
                box, decided = "NECESITA_REVISION", "post_triceratops:sec_guard"
    return box, decided

if __name__ == "__main__":
    total_ok = total = 0
    for f in ["results_v3.6_validacion_ciega_v36.csv", "results_v3.6_calibracion_seed42.csv", "results_v3.6_calibracion_ampliada_seed142.csv"]:
        rows = list(csv.DictReader(open(ROOT / "validation_v3.6" / f)))
        ok = 0; mism = []
        for r in rows:
            box, why = replay(r)
            if box == r["triage_box"]: ok += 1
            else: mism.append((r["toi"], r["triage_box"], box, why, r["decided_by"][:60]))
        total_ok += ok; total += len(rows)
        print(f, f"{ok}/{len(rows)}", mism)
    print("TOTAL", f"{total_ok}/{total}")
