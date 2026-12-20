// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const distribution = path.dirname(
  path.dirname(require.resolve('pdfjs-dist/build/pdf.worker.mjs')),
);

/** Preserve notices for PDF.js' bundled standard fonts. No library code is transformed. */
export function pdfjsFontNoticesPlugin() {
  return {
    name: 'pdfjs-font-notices',
    generateBundle() {
      for (const name of ['LICENSE_FOXIT', 'LICENSE_LIBERATION']) {
        this.emitFile({
          type: 'asset',
          fileName: `licenses/pdfjs/${name}`,
          source: fs.readFileSync(path.join(distribution, 'standard_fonts', name)),
        });
      }
    },
  };
}
