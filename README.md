# astro_hunt web explorer (`astro-hunt-web`)

Interactive GitHub Page for **astro_hunt**, the open-source triage filter for NASA TESS exoplanet candidates (TOIs). The page lets a visitor pick a real target already processed by the frozen v3.6 pipeline and walk through its nine stages, from the input data to the final triage box. Each stage shows what it does and why, the values the pipeline recorded, the frozen threshold they were compared with, and the decision taken.

The page does not run the pipeline. GitHub Pages only serves static files, and the BLS search, the TPF difference images with Gaia, and TRICERATOPS need the FITS files, catalog queries, and Monte Carlo sampling. Instead, the browser re-applies only the decision layer of the pipeline, with the thresholds from `config.yaml`, to the recorded values. The explorer shows only the preregistered blind validation set of 30 unseen TOIs. That decision layer reproduces the published triage box for 30 of 30 targets in that set.

The scientific code and the published results live in the main repository, [`effywhitedva-ops/astro-hunt`](https://github.com/effywhitedva-ops/astro-hunt). This repository only holds the web explorer, in the same way that [`uhi-web`](https://github.com/effywhitedva-ops/uhi-web) presents the Unified Habitability Index.

> **Resumen en español:** Página web interactiva de **astro_hunt**, el filtro de triaje de código abierto para candidatos a exoplaneta de TESS. Permite elegir un objetivo real ya procesado por el pipeline congelado v3.6 y recorrer sus nueve etapas hasta la caja final, viendo en cada una los valores registrados, el umbral congelado y la decisión tomada. La página no ejecuta el pipeline: el navegador vuelve a aplicar solo la capa de decisión, con los umbrales de `config.yaml`, Muestra solo el conjunto de validación ciega preregistrada, de 30 TOIs inéditos, y reproduce la caja publicada en 30 de 30 objetivos.

## Screenshots

![Landing page of the astro_hunt web explorer](docs/screenshots/escritorio_portada.png)

![Pipeline explorer at the TPF centroid and Gaia stage for TOI-3644.01](docs/screenshots/escritorio_explorador_etapa2_tpf.png)

![Pipeline explorer on a phone, in Spanish](docs/screenshots/movil_explorador_es.png)

## Layout

- `index.html`, `css/style.css`, `js/app.js`: the page and its interface. The interface is bilingual, English by default; `?lang=es` opens it in Spanish.
- `js/decision.js`: the decision layer of astro_hunt v3.6 ported to JavaScript. It reads the thresholds from the exported configuration and does not change them.
- `data/astro_hunt_v36.json`: the recorded v3.6 results and thresholds, copied from the published files without recalculating or rounding, together with their SHA-256 hashes.
- `tools/exportar_datos.py`: rebuilds `data/astro_hunt_v36.json` from a checkout of the main repository.
- `tools/replay_decisiones.py`: independent Python replica of the decision layer, used to check the published boxes.
- `tools/verificar_js.js`: checks that the JavaScript decision layer gives the published box for every target.

## Reproduce the data and the check

Clone the main repository next to this one, or point `ASTRO_HUNT_SRC` at your checkout:

```bash
git clone https://github.com/effywhitedva-ops/astro-hunt.git
cd astro-hunt-web
python -m pip install pyyaml
ASTRO_HUNT_SRC=../astro-hunt python tools/exportar_datos.py
ASTRO_HUNT_SRC=../astro-hunt python tools/replay_decisiones.py
node tools/verificar_js.js
```

To view the page locally, serve this folder, for example with `python -m http.server`, and open the local address in a browser.

## License

MIT License, Copyright (c) 2026 Effy Viridis. See [LICENSE](LICENSE).
