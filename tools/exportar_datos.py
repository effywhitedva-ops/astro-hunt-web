"""
Exporta a JSON los resultados congelados de astro_hunt v3.6 para la página web.
Copia los valores tal cual están en los CSV (sin recalcular ni redondear) y añade
los umbrales congelados de config.yaml y los hash SHA-256 de los archivos fuente,
para que cualquiera pueda comprobar que los datos de la web son los publicados.
"""
import csv, json, hashlib, os
from pathlib import Path
import yaml

BASE = Path(__file__).resolve().parents[1]
ROOT = Path(os.environ.get("ASTRO_HUNT_SRC", BASE.parent / "astro-hunt"))
OUT = BASE / "data"

# La página muestra solo la validación ciega v3.6 (decisión de Effy, 20 dic 2026).
SETS = [
    ("blind", "validation_v3.6/results_v3.6_validacion_ciega_v36.csv"),
]

# Columnas numéricas: se guardan como número (o null si están vacías).
NUM = ["p_ref_days","n_sectors","p_1sec","snr_1sec","p_ms","snr_ms","depth_ppm_ms","n_transits_ms",
       "n_additional_candidates","n_long_period_candidates","odd_even_sigma","rel_parity_diff","delta_bic_parity",
       "secondary_snr","raw_secondary_snr","secondary_depth_ppm","raw_secondary_depth_ppm",
       "tpf_offset_arcsec","tpf_offset_sigma","tpf_peak_snr","tpf_sector_used","tpf_n_clear_fp","tpf_n_on_target_strong",
       "eb_2p_delta_bic","triceratops_n_seeds_used","triceratops_fpp","triceratops_nfpp","triceratops_fpp_q25",
       "triceratops_fpp_q75","triceratops_nfpp_q25","triceratops_nfpp_q75"]
BOOL = ["iterative_peak_matched_p_ref","passed_hard_1d","sector_depth_inconsistent","pre_gate_sector_depth_review",
        "sector_depth_rescue_evaluated","sector_depth_rescue_triggered","tpf_gate_evaluated","pre_gate_tpf_fp",
        "eb_2p_flagged","eb_rule_triggered","t4_probable_eb2p_guard_triggered","probable_sec_guard_triggered",
        "triceratops_degenerate","seed_disagreement","changed_vs_v33_unanimity"]
TEXT = ["toi","tic_id","tfopwg_disp","sectors_used","p_class_1sec","p_class_ms","detection_track","period_alias_flag",
        "hard_fail_filter","hard_fail_detail","sector_depth_rescue_reason","tpf_sectors_evaluated",
        "tpf_contaminant_gaia_id","tpf_block_reason","tpf_gate_detail","eb_rule_origin","eb_rule_reason",
        "eb_rule_block_reason","triceratops_status","degenerate_reasons","box_if_v33_unanimity","triage_box","decided_by"]

def num(v):
    if v is None or v.strip() == "": return None
    x = float(v)
    return int(x) if x.is_integer() and "." not in v else x

def sha(p):
    return hashlib.sha256((ROOT / p).read_bytes()).hexdigest()

out = {"sources": [], "sets": {}, "config": None}
for key, path in SETS:
    rows = []
    for r in csv.DictReader(open(ROOT / path, encoding="utf-8")):
        o = {k: r[k] for k in TEXT}
        for k in NUM: o[k] = num(r[k])
        for k in BOOL: o[k] = (r[k] == "True")
        # Detalle por sector de la imagen diferencia TPF y resultados por semilla de TRICERATOPS.
        o["tpf_per_sector"] = json.loads(r["tpf_per_sector_json"] or "[]")
        o["triceratops_per_seed"] = json.loads(r["triceratops_per_seed_json"] or "[]")
        rows.append(o)
    out["sets"][key] = rows
    out["sources"].append({"set": key, "file": path, "sha256": sha(path), "n": len(rows)})

cfg = yaml.safe_load(open(ROOT / "config.yaml", encoding="utf-8"))
# Solo los bloques de umbrales que usa la capa de decisión mostrada en la web.
out["config"] = {k: cfg[k] for k in ["vetoes", "pre_triceratops_gates", "on_target_eb_rule", "post_triceratops_guards", "triceratops", "tpf_contamination"]}
out["sources"].append({"set": "config", "file": "config.yaml", "sha256": sha("config.yaml")})

(OUT / "astro_hunt_v36.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print({k: len(v) for k, v in out["sets"].items()}, (OUT / "astro_hunt_v36.json").stat().st_size)
