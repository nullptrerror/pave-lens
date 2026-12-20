// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAiExportPayload,
  createWorkerClient,
  yieldToMain,
} from '../src/wasm/worker-client.js';

function createFakeWorker(handler) {
  /** @type {Record<string, Array<(e: any) => void>>} */
  const listeners = { message: [], error: [] };
  let terminated = false;
  return {
    get terminated() {
      return terminated;
    },
    addEventListener(type, fn) {
      (listeners[type] ??= []).push(fn);
    },
    postMessage(msg, transfer) {
      queueMicrotask(() => {
        handler(
          msg,
          transfer,
          (reply) => listeners.message.forEach((fn) => fn({ data: reply })),
          (err) => listeners.error.forEach((fn) => fn(err)),
        );
      });
    },
    terminate() {
      terminated = true;
    },
  };
}

test('createWorkerClient resolves correlated responses and passes transferables', async () => {
  /** @type {Transferable[] | undefined} */
  let seenTransfer;
  const fake = createFakeWorker((msg, transfer, reply) => {
    seenTransfer = transfer;
    reply({ id: msg.id, type: 'scan-result', ok: true, fileName: msg.fileName });
  });
  const client = createWorkerClient(() => fake);
  const buf = new ArrayBuffer(8);
  const res = await client.call({ type: 'scan', fileName: 'demo.pdf', buffer: buf }, [buf]);
  assert.equal(res.ok, true);
  assert.equal(res.fileName, 'demo.pdf');
  assert.equal(seenTransfer?.length, 1);
  client.terminate();
  assert.equal(fake.terminated, true);
});

test('createWorkerClient rejects cleanly on error reply and worker crash', async () => {
  let calls = 0;
  const client = createWorkerClient(() =>
    createFakeWorker((msg, _transfer, reply, fail) => {
      calls += 1;
      if (calls === 1) {
        reply({ id: msg.id, type: 'error', message: 'corrupt PDF stream' });
      } else {
        fail({ message: 'worker crashed' });
      }
    }),
  );

  await assert.rejects(() => client.call({ type: 'scan' }), /corrupt PDF stream/);
  await assert.rejects(() => client.call({ type: 'scan' }), /worker crashed/);
});

test('yieldToMain resolves cleanly without scheduler.yield', async () => {
  await yieldToMain();
  assert.ok(true);
});

test('buildAiExportPayload filters by confidence and class and summarizes counts', () => {
  const map = new Map([
    [
      2,
      [
        {
          label: 'H',
          score: 0.82345,
          bounds: { left: 10.126, bottom: 20.0, right: 200.4, top: 40.5 },
        },
        { label: 'P', score: 0.21, bounds: { left: 10, bottom: 50, right: 200, top: 90 } },
      ],
    ],
    [
      1,
      [
        { label: 'Table', score: 0.65, bounds: { left: 0, bottom: 0, right: 100, top: 100 } },
        { label: 'Figure', score: 0.91, bounds: { left: 5, bottom: 5, right: 50, top: 50 } },
      ],
    ],
  ]);

  const payload = buildAiExportPayload(
    {
      fileName: 'pave-ai-clean-v1-fp16w.onnx',
      bytes: 4073470,
      sha256: 'abc123',
      provider: 'wasm',
      wasmThreads: 4,
      loadMs: 420,
    },
    'sample.pdf',
    0.35,
    new Set(['H', 'P', 'Table']),
    map,
  );

  assert.equal(payload.schemaVersion, '1.0');
  assert.equal(payload.document.analyzedPages, 2);
  assert.equal(payload.summary.totalDetections, 2);
  assert.deepEqual(payload.summary.byClass, { Table: 1, H: 1 });
  assert.equal(payload.pages[0].pageNumber, 1);
  assert.equal(payload.pages[0].detections.length, 1);
  assert.equal(payload.pages[1].pageNumber, 2);
  assert.equal(payload.pages[1].detections[0].score, 0.8235);
  assert.deepEqual(payload.pages[1].detections[0].bounds, {
    left: 10.13,
    bottom: 20,
    right: 200.4,
    top: 40.5,
  });
});
