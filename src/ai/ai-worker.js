// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/**
 * Dedicated module Web Worker for opt-in client-side PAVE AI layout detection.
 *
 * Follows Modern Web Guidance for custom in-browser ML inference:
 *  - Dynamically imports `onnxruntime-web/wasm` strictly on demand (zero default bundle cost).
 *  - Resolves compact SIMD WASM binaries from same-origin `/ort/` (cross-origin isolated).
 *  - Serializes inference calls via an internal promise queue to keep UI & animations at 60 fps.
 */

import { AI_INPUT_SIDE, AI_TOTAL_CHANNELS, decodeOnnxDetections } from './layout-assist.js';

/** @type {any} */
let ortModule = null;
/** @type {any} */
let session = null;
/** @type {'wasm' | null} */
let activeProvider = null;
/** @type {Promise<void>} */
let queue = Promise.resolve();

/**
 * Computes lowercase hex SHA-256 of an ArrayBuffer.
 * @param {ArrayBuffer} buf
 */
async function sha256Hex(buf) {
  if (!crypto?.subtle) return '';
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function ensureOrt() {
  if (!ortModule) {
    ortModule = await import('onnxruntime-web/wasm');
    if (ortModule?.env?.wasm) {
      const origin = self.location?.origin && self.location.origin !== 'null' ? self.location.origin : '';
      ortModule.env.wasm.wasmPaths = origin ? `${origin}/ort/` : '/ort/';
      ortModule.env.wasm.numThreads =
        typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated
          ? Math.min(4, navigator.hardwareConcurrency || 4)
          : 1;
    }
  }
  return ortModule;
}

/**
 * @param {{ id: number, buffer: ArrayBuffer, fileName: string }} msg
 */
async function handleLoad(msg) {
  const t0 = performance.now();
  if (session && typeof session.release === 'function') {
    try {
      await session.release();
    } catch {
      // ignore release failure
    }
  }
  session = null;
  const sha256 = await sha256Hex(msg.buffer);
  const ort = await ensureOrt();
  session = await ort.InferenceSession.create(new Uint8Array(msg.buffer), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  activeProvider = 'wasm';
  const loadMs = Number((performance.now() - t0).toFixed(1));
  self.postMessage({
    type: 'loaded',
    id: msg.id,
    fileName: msg.fileName,
    bytes: msg.buffer.byteLength,
    sha256,
    provider: activeProvider,
    wasmThreads: ort?.env?.wasm?.numThreads ?? 1,
    loadMs,
  });
}

/**
 * @param {{ id: number, pageNumber: number, tensor: Float32Array, scoreThresh?: number }} msg
 */
async function handleInfer(msg) {
  if (!session) throw new Error('No AI layout model loaded.');
  const ort = await ensureOrt();
  const inputName = session.inputNames?.[0] ?? 'input';
  const outputName = session.outputNames?.[0] ?? 'output';
  const tensor = new ort.Tensor('float32', msg.tensor, [
    1,
    AI_TOTAL_CHANNELS,
    AI_INPUT_SIDE,
    AI_INPUT_SIDE,
  ]);

  const t0 = performance.now();
  const outputs = await session.run({ [inputName]: tensor });
  const inferMs = Number((performance.now() - t0).toFixed(1));
  const outTensor = outputs[outputName];
  const dims = outTensor.dims;
  const nRows = dims[dims.length - 2];
  const nCols = dims[dims.length - 1];
  const detections = decodeOnnxDetections(outTensor.data, nRows, nCols, {
    scoreThresh: msg.scoreThresh ?? 0.15,
    nmsIou: 0.5,
    maxDets: 100,
  });

  self.postMessage({
    type: 'result',
    id: msg.id,
    pageNumber: msg.pageNumber,
    provider: activeProvider,
    inferMs,
    detections,
  });
}

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  queue = queue
    .then(async () => {
      if (msg.type === 'load') {
        await handleLoad(msg);
      } else if (msg.type === 'infer') {
        await handleInfer(msg);
      }
    })
    .catch((err) => {
      self.postMessage({
        type: 'error',
        id: msg.id,
        message: err instanceof Error ? err.message : String(err),
      });
    });
});
