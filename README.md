# pave-lens

Browser viewer for PAVE PDF/UA and WCAG 2.2 accessibility reports (`https://pave.nxf.ai`).

`pave-lens` opens a PDF entirely client-side in the browser, scans it with the PAVE WebAssembly engine (`@nxf/pave-core`) inside a dedicated module Web Worker, renders each page with PDF.js, overlays bounding boxes for located findings, and provides a native element inspector, compliance scorecard, opt-in clean-room AI layout assistance, and downloadable JSON reports.

## Key Capabilities

- **Off-Main-Thread WASM Engine Worker (`src/wasm/pave-worker.js`):** Runs `@nxf/pave-core` PDF parsing, validation, and geometric leaf extraction in a dedicated ES module Web Worker with in-worker PDF byte caching so scrolling, zooming, and animations stay at 60 FPS.
- **Executive Compliance Scorecard, Page Map & Report Exports:** Semantic `<progress class="progress-ring">` pass-rate visualization across the `PDF/UA-1` or `PDF/UA-2`, `WCAG 2.2 AA`, and `Quality` profiles, with the criteria that a person still has to check, a horizontally scrollable Page Compliance Map strip with per-page pass/warning/fail counts, inline WCAG contrast ratio pills (`AA`/`AAA`), one-click standalone HTML (print-ready, light/dark) and RFC 4180 CSV report exports (`src/report-export.js`), an accessible `role="toolbar"` viewer bar, and keyboard shortcuts (`[` / `]` step occurrences, `/` filter findings, `+` / `-` / `0` zoom, `Escape` clear selection).
- **PAVE Kinetic Keystone Brand & `<pave-logo>` Web Component (`src/brand/`):** Self-contained animatable SVG brand mark with 8 semantic lifecycle states (`idle`, `loading`, `scanning`, `success`, `warning`, `error`, `maintenance`, `ai`), WCAG 1.4.1 shape + color distinction, WCAG 2.2.2 pause control, `prefers-reduced-motion`, Forced Colors Mode, and an interactive showcase modal with standalone SVG export and live HTML embed snippets.
- **Opt-In Clean-Room AI Layout Assist (`src/ai/`):** Zero bundled model weights and zero network uploads; users can download the opt-in clean-room ONNX weights (`pave-ai-clean-v1-fp16w.onnx` / `int8w.onnx`) from [`pave-core` Releases (`models-v1`)](https://github.com/nullptrerror/pave-core/releases/tag/models-v1) and load any compatible local `.onnx` model on demand in a dedicated ONNX Runtime WebAssembly worker (`onnxruntime-web/wasm` served same-origin from `/ort/`), inspect color+dash overlays across 8 layout classes, and export detections as JSON.

## Development

```sh
npm ci
npm run dev
```

`@nxf/pave-core` is installed directly from npm. To test unreleased local `pave-core` changes, run `npm link @nxf/pave-core` after building the local WebAssembly package.

## Verification

```sh
npm run typecheck
npm test
npm run build
```

## Deployment (Cloudflare Pages — `pave.nxf.ai`)

- Static bundle outputs to `dist/`, including `public/_headers` (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`) and PDF.js font licence notices (`dist/licenses/pdfjs/`).
- Cloudflare Pages config lives in `wrangler.toml`, and the gated deployment workflow lives in `.github/workflows/deploy-pages.yml` (requires `@nxf/pave-core` installed and `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` secrets when ready to deploy).

## Licence

Copyright 2026 Matias Miranda Noriega (NullPtrError). Licensed under the [Mozilla Public License 2.0](LICENSE) (`MPL-2.0`).
