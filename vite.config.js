// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { findingPagesPlugin } from './build/finding-pages.mjs';
import { licensesPlugin } from './build/licenses-plugin.mjs';
import { ortWasmAssetsPlugin } from './build/ort-wasm-assets-plugin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

/** @param {string} file */
const versionIn = (file) => JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf8')).version;

// index.html shows them.
process.env.VITE_VIEWER_VERSION = versionIn('package.json');
process.env.VITE_ENGINE_VERSION = versionIn('node_modules/@nxf/pave-core/package.json');

export default defineConfig({
  plugins: [findingPagesPlugin(), licensesPlugin(), ortWasmAssetsPlugin()],
  worker: {
    format: 'es',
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
