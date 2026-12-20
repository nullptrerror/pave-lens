// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ortDistDir = path.dirname(require.resolve('onnxruntime-web/wasm'));
const ortPkgDir = path.dirname(ortDistDir);

const ORT_WASM_FILES = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
];

const MIME = {
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};

/**
 * Serves and emits only the compact ONNX Runtime Web WASM SIMD runtime assets under `/ort/`
 * (keeping every emitted asset well under Cloudflare Pages' 25 MiB limit) and preserves the
 * MIT license notice under `licenses/onnxruntime-web/`. Loaded strictly on demand inside the
 * AI layout Web Worker.
 */
export function ortWasmAssetsPlugin() {
  return {
    name: 'pave-ort-wasm-assets',
    configureServer(server) {
      server.middlewares.use('/ort', (req, res, next) => {
        const clean = (req.url || '').split('?')[0].replace(/^\/+/, '');
        if (!ORT_WASM_FILES.includes(clean)) return next();
        const filePath = path.join(ortDistDir, clean);
        if (!fs.existsSync(filePath)) return next();
        const ext = path.extname(clean);
        res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        fs.createReadStream(filePath).pipe(res);
      });
    },
    generateBundle() {
      for (const name of ORT_WASM_FILES) {
        const filePath = path.join(ortDistDir, name);
        if (fs.existsSync(filePath)) {
          this.emitFile({
            type: 'asset',
            fileName: `ort/${name}`,
            source: fs.readFileSync(filePath),
          });
        }
      }
      const licensePath = path.join(ortPkgDir, 'LICENSE');
      if (fs.existsSync(licensePath)) {
        this.emitFile({
          type: 'asset',
          fileName: 'licenses/onnxruntime-web/LICENSE',
          source: fs.readFileSync(licensePath),
        });
      }
    },
  };
}
