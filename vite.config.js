// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { ortWasmAssetsPlugin } from './build/ort-wasm-assets-plugin.mjs';
import { pdfjsFontNoticesPlugin } from './build/pdfjs-font-notices-plugin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

/**
 * Allows CI build verification before `@nxf/pave-core` is published to npm when
 * `PAVE_ALLOW_ENGINE_STUB=1` is explicitly set and the package is not linked locally.
 * Local builds without `@nxf/pave-core` linked still fail cleanly unless opted in.
 */
function optionalEngineStubPlugin() {
  const pkgPath = path.resolve(__dirname, 'node_modules/@nxf/pave-core/package.json');
  const stubId = '\0pave-core-ci-stub';
  return {
    name: 'pave-core-ci-stub',
    enforce: /** @type {'pre'} */ ('pre'),
    resolveId(source) {
      if (
        source === '@nxf/pave-core' &&
        process.env.PAVE_ALLOW_ENGINE_STUB === '1' &&
        !fs.existsSync(pkgPath)
      ) {
        return stubId;
      }
      return null;
    },
    load(id) {
      if (id === stubId) {
        return [
          'export default async function init() {}',
          'export function scan_pdf() { throw new Error("@nxf/pave-core WebAssembly package is not installed."); }',
          'export function scan_pdf_json() { throw new Error("@nxf/pave-core WebAssembly package is not installed."); }',
          'export function extract_page_leaves() { throw new Error("@nxf/pave-core WebAssembly package is not installed."); }',
          'export function extract_page_leaves_json() { throw new Error("@nxf/pave-core WebAssembly package is not installed."); }',
        ].join('\n');
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [optionalEngineStubPlugin(), pdfjsFontNoticesPlugin(), ortWasmAssetsPlugin()],
  worker: {
    format: 'es',
    plugins: () => [optionalEngineStubPlugin()],
  },
  server: {
    port: 6969,
    headers: isolationHeaders,
  },
  preview: {
    headers: isolationHeaders,
  },
  optimizeDeps: {
    exclude: ['@nxf/pave-core', 'onnxruntime-web'],
  },
});
