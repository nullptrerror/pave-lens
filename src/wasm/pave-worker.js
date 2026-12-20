// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/**
 * Dedicated ES module Web Worker for `@nxf/pave-core` WebAssembly execution.
 *
 * Offloads heavy PDF parsing, ISO 14289-1 / WCAG 2.x accessibility scanning, and
 * geometric page-leaf extraction off the main UI thread so the viewer and its
 * animated brand logo stay smooth at 60 FPS even on multi-hundred-page PDFs.
 */

import initWasm, { extract_page_leaves, scan_pdf } from '@nxf/pave-core';

let initialized = false;
/** @type {Uint8Array | null} */
let cachedPdfBytes = null;

/**
 * @param {any} message
 */
function postSafe(message) {
  self.postMessage(message);
}

self.addEventListener('message', async (event) => {
  const msg = event.data;
  if (!msg || typeof msg.id !== 'number') return;
  const { id, type } = msg;

  try {
    if (type === 'init') {
      if (!initialized) {
        await initWasm();
        initialized = true;
      }
      postSafe({ id, type: 'ready' });
      return;
    }

    if (type === 'scan') {
      if (!initialized) {
        await initWasm();
        initialized = true;
      }
      const bytes =
        msg.buffer instanceof ArrayBuffer
          ? new Uint8Array(msg.buffer)
          : new Uint8Array(msg.bytes ?? []);
      cachedPdfBytes = bytes;
      const t0 = performance.now();
      const report = scan_pdf(bytes, msg.fileName);
      const durationMs = performance.now() - t0;
      postSafe({ id, type: 'scan-result', report, durationMs });
      return;
    }

    if (type === 'extract-leaves') {
      if (!initialized) {
        await initWasm();
        initialized = true;
      }
      const bytes =
        msg.buffer instanceof ArrayBuffer ? new Uint8Array(msg.buffer) : cachedPdfBytes;
      if (!bytes) {
        throw new Error('No PDF loaded in engine worker.');
      }
      const t0 = performance.now();
      const leavesDoc = extract_page_leaves(bytes, msg.pageIndex, msg.maxPages);
      const durationMs = performance.now() - t0;
      postSafe({ id, type: 'leaves-result', leavesDoc, durationMs });
      return;
    }

    throw new Error(`Unknown engine worker message type: ${String(type)}`);
  } catch (err) {
    postSafe({
      id,
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
});
