// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const pdfjs = path.dirname(path.dirname(require.resolve('pdfjs-dist/build/pdf.worker.mjs')));
const engine = fileURLToPath(new URL('../node_modules/@nxf/pave-core', import.meta.url));
// The npm package of ONNX Runtime comes without them. They are those of the version in package.json.
const onnxruntime = fileURLToPath(new URL('./licenses/onnxruntime', import.meta.url));

/** The licences of what the website contains, by their names in the folder `licenses`. */
const LICENSES = {
  'pdfjs/LICENSE': path.join(pdfjs, 'LICENSE'),
  'pdfjs/LICENSE_FOXIT': path.join(pdfjs, 'standard_fonts/LICENSE_FOXIT'),
  'pdfjs/LICENSE_LIBERATION': path.join(pdfjs, 'standard_fonts/LICENSE_LIBERATION'),
  'onnxruntime/LICENSE': path.join(onnxruntime, 'LICENSE'),
  'onnxruntime/ThirdPartyNotices.txt': path.join(onnxruntime, 'ThirdPartyNotices.txt'),
  'pave-core/LICENSE': path.join(engine, 'LICENSE'),
  'pave-core/THIRD-PARTY-LICENSES.txt': path.join(engine, 'THIRD-PARTY-LICENSES.txt'),
};

/** Adds the licences of the libraries to the website. */
export function licensesPlugin() {
  return {
    name: 'licenses',
    generateBundle() {
      for (const [name, file] of Object.entries(LICENSES)) {
        this.emitFile({
          type: 'asset',
          fileName: `licenses/${name}`,
          source: fs.readFileSync(file),
        });
      }
    },
  };
}
