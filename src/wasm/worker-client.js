// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/**
 * Pure worker RPC helper, main-thread yielding utility (`scheduler.yield()` with
 * `setTimeout` fallback), and AI layout JSON export builder.
 */

/**
 * @typedef {{
 *   postMessage: (message: any, transfer?: Transferable[]) => void,
 *   addEventListener: (type: string, listener: (event: any) => void) => void,
 *   terminate?: () => void,
 * }} WorkerLike
 */

/**
 * Creates a lazy request/response RPC client around a dedicated Web Worker.
 * @param {() => WorkerLike} createWorker
 */
export function createWorkerClient(createWorker) {
  /** @type {WorkerLike | null} */
  let worker = null;
  let seq = 0;
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
  const pending = new Map();

  function ensureWorker() {
    if (!worker) {
      worker = createWorker();
      worker.addEventListener('message', (event) => {
        const msg = event?.data;
        if (!msg || typeof msg.id !== 'number') return;
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (msg.type === 'error') {
          entry.reject(new Error(msg.message || 'Worker error'));
        } else {
          entry.resolve(msg);
        }
      });
      worker.addEventListener('error', (err) => {
        const error = new Error(err?.message || 'Worker crashed');
        for (const [, entry] of pending) {
          entry.reject(error);
        }
        pending.clear();
        worker = null;
      });
    }
    return worker;
  }

  /**
   * Sends a typed message to the worker and awaits its correlated reply.
   * @param {Record<string, any>} payload
   * @param {Transferable[]} [transfer]
   * @returns {Promise<any>}
   */
  function call(payload, transfer = []) {
    const w = ensureWorker();
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ ...payload, id }, transfer);
    });
  }

  function terminate() {
    if (worker && typeof worker.terminate === 'function') {
      worker.terminate();
    }
    worker = null;
    const error = new Error('Worker terminated');
    for (const [, entry] of pending) {
      entry.reject(error);
    }
    pending.clear();
  }

  return { call, terminate };
}

/**
 * Yields control back to the browser event loop so pending user interactions and
 * animations paint smoothly (uses `scheduler.yield()` with a `setTimeout` fallback).
 * @returns {Promise<void>}
 */
export async function yieldToMain() {
  const g = /** @type {any} */ (globalThis);
  if (g.scheduler && typeof g.scheduler.yield === 'function') {
    await g.scheduler.yield();
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Builds a clean-room JSON export object for client-side AI Layout Assist results.
 * @param {{ fileName: string, bytes: number, sha256: string, provider: string, wasmThreads: number, loadMs: number }} modelInfo
 * @param {string} pdfFileName
 * @param {number} confidenceThreshold
 * @param {Set<string>} enabledClasses
 * @param {Map<number, Array<{ label: string, score: number, bounds?: { left: number, bottom: number, right: number, top: number } }>>} pageDetections
 */
export function buildAiExportPayload(
  modelInfo,
  pdfFileName,
  confidenceThreshold,
  enabledClasses,
  pageDetections,
) {
  const pages = [...pageDetections.keys()].sort((a, b) => a - b);
  /** @type {Record<string, number>} */
  const classCounts = {};
  let totalVisible = 0;

  const pageResults = pages.map((pageNumber) => {
    const raw = pageDetections.get(pageNumber) ?? [];
    const detections = raw
      .filter((d) => d.score >= confidenceThreshold && enabledClasses.has(d.label))
      .map((d) => {
        classCounts[d.label] = (classCounts[d.label] ?? 0) + 1;
        totalVisible += 1;
        return {
          label: d.label,
          score: Number(d.score.toFixed(4)),
          bounds: d.bounds
            ? {
                left: Number(d.bounds.left.toFixed(2)),
                bottom: Number(d.bounds.bottom.toFixed(2)),
                right: Number(d.bounds.right.toFixed(2)),
                top: Number(d.bounds.top.toFixed(2)),
              }
            : null,
        };
      });
    return { pageNumber, count: detections.length, detections };
  });

  return {
    schemaVersion: '1.0',
    kind: 'pave-lens-ai-layout-assist',
    document: { fileName: pdfFileName, analyzedPages: pages.length },
    model: {
      fileName: modelInfo.fileName,
      bytes: modelInfo.bytes,
      sha256: modelInfo.sha256,
      provider: modelInfo.provider,
      wasmThreads: modelInfo.wasmThreads,
    },
    filter: {
      minConfidence: Number(confidenceThreshold.toFixed(2)),
      enabledClasses: [...enabledClasses],
    },
    summary: {
      totalDetections: totalVisible,
      byClass: classCounts,
    },
    pages: pageResults,
  };
}
