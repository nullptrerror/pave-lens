// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_INPUT_SIDE,
  AI_LAYOUT_CLASSES,
  AI_TOTAL_CHANNELS,
  buildHybridInputTensor,
  computeLetterbox,
  decodeOnnxDetections,
  encodePageLeavesGrid,
  letterboxToPdfBounds,
  pdfBoxToUprightNorm,
  uprightNormToPdfBounds,
  uprightToLetterbox,
} from '../src/ai/layout-assist.js';

test('computeLetterbox preserves aspect ratio and centers padding', () => {
  const lb = computeLetterbox(612, 792, 512);
  assert.equal(lb.resizedHeight, 512);
  assert.equal(lb.padY, 0);
  assert.equal(lb.resizedWidth, Math.floor((612 / 792) * 512));
  assert.equal(lb.padX, Math.floor((512 - lb.resizedWidth) / 2));
});

test('pdfBoxToUprightNorm and uprightNormToPdfBounds round-trip across all rotations', () => {
  /** @type {[number, number, number, number]} */
  const cropBox = [10, 20, 622, 812];
  /** @type {[number, number, number, number]} */
  const pdfBox = [80, 140, 320, 480];

  for (const rot of [0, 90, 180, 270]) {
    const u = pdfBoxToUprightNorm(pdfBox, cropBox, rot);
    const back = uprightNormToPdfBounds(u, cropBox, rot);
    assert.ok(Math.abs(back.left - pdfBox[0]) < 1e-4, `rot=${rot} left mismatch`);
    assert.ok(Math.abs(back.bottom - pdfBox[1]) < 1e-4, `rot=${rot} bottom mismatch`);
    assert.ok(Math.abs(back.right - pdfBox[2]) < 1e-4, `rot=${rot} right mismatch`);
    assert.ok(Math.abs(back.top - pdfBox[3]) < 1e-4, `rot=${rot} top mismatch`);
  }
});

test('uprightToLetterbox and letterboxToPdfBounds round-trip accurately', () => {
  /** @type {[number, number, number, number]} */
  const cropBox = [0, 0, 612, 792];
  const lb = computeLetterbox(612, 792, 512);
  /** @type {[number, number, number, number]} */
  const box = [72, 600, 540, 720];
  const u = pdfBoxToUprightNorm(box, cropBox, 0);
  const lbBox = uprightToLetterbox(u, lb);
  const back = letterboxToPdfBounds(lbBox, lb, cropBox, 0);
  assert.ok(Math.abs(back.left - box[0]) < 0.05);
  assert.ok(Math.abs(back.bottom - box[1]) < 0.05);
  assert.ok(Math.abs(back.right - box[2]) < 0.05);
  assert.ok(Math.abs(back.top - box[3]) < 0.05);
});

test('encodePageLeavesGrid encodes text, path, image, and artifact channels', () => {
  const side = 64;
  /** @type {[number, number, number, number]} */
  const cropBox = [0, 0, 100, 100];
  const lb = computeLetterbox(100, 100, side);
  const grid = encodePageLeavesGrid(
    [
      {
        k: 0,
        b: [10, 70, 50, 90],
        ar: 1,
        c: [0.5, 0.5, 0.5],
        fs: 18,
        bd: 1,
        up: 1,
        bl: 1,
        dg: 2,
        len: 4,
      },
      { k: 1, b: [10, 10, 40, 30], ar: 0, c: [0, 0, 0], fl: 1, st: 1 },
      { k: 2, b: [60, 10, 90, 40], ar: 0, c: [0, 0, 0] },
    ],
    cropBox,
    0,
    lb,
    side,
  );
  const plane = side * side;
  const textIdx = 12 * side + 16; // inside y=[10..30]% top-down, x=[10..50]%
  assert.equal(grid[0 * plane + textIdx], 255); // text presence
  assert.equal(grid[1 * plane + textIdx], 128); // 18/36 * 255 -> 128
  assert.equal(grid[2 * plane + textIdx], 255); // bold
  assert.equal(grid[3 * plane + textIdx], 255); // uppercase
  assert.equal(grid[4 * plane + textIdx], 255); // bullet
  assert.equal(grid[5 * plane + textIdx], 128); // digit ratio 2/4
  assert.equal(grid[6 * plane + textIdx], 255); // artifact text
  assert.ok(grid[7 * plane + textIdx] >= 127); // luma

  const pathIdx = 50 * side + 16;
  assert.equal(grid[8 * plane + pathIdx], 255); // filled path
  assert.equal(grid[9 * plane + pathIdx], 255); // stroked path

  const imgIdx = 48 * side + 48;
  assert.equal(grid[10 * plane + imgIdx], 255); // image presence
});

test('buildHybridInputTensor packs RGB + 12 leaf channels into normalized NCHW Float32Array', () => {
  const side = 16;
  const plane = side * side;
  const rgba = new Uint8ClampedArray(plane * 4);
  for (let i = 0; i < plane; i++) {
    rgba[i * 4] = 255;
    rgba[i * 4 + 1] = 128;
    rgba[i * 4 + 2] = 0;
    rgba[i * 4 + 3] = 255;
  }
  const lb = computeLetterbox(100, 100, side);
  const tensor = buildHybridInputTensor(
    rgba,
    {
      page: 0,
      mediaBox: [0, 0, 100, 100],
      cropBox: [0, 0, 100, 100],
      rotation: 0,
      leafCount: 1,
      leavesLeftOut: 0,
      leaves: [{ k: 0, b: [0, 0, 100, 100], ar: 0, c: [0, 0, 0], fs: 12 }],
    },
    lb,
    side,
  );
  assert.equal(tensor.length, AI_TOTAL_CHANNELS * plane);
  assert.ok(Math.abs(tensor[0] - 1.0) < 1e-5);
  assert.ok(Math.abs(tensor[plane] - 128 / 255) < 1e-5);
  assert.equal(tensor[2 * plane], 0);
  assert.equal(tensor[3 * plane], 1.0); // text channel active
});

test('decodeOnnxDetections applies per-class NMS and sorts descending by confidence', () => {
  const nCols = AI_LAYOUT_CLASSES.length + 4;
  // Row 0: H (class 2) high score box [0.1, 0.1, 0.5, 0.2]
  // Row 1: H (class 2) overlapping lower score box -> suppressed
  // Row 2: P (class 3) overlapping same area -> kept (different class!)
  // Row 3: Table (class 5) below threshold -> dropped
  const flat = new Float32Array(4 * nCols);
  flat[0 * nCols + 2] = 0.91;
  flat.set([0.1, 0.1, 0.5, 0.2], 0 * nCols + 8);

  flat[1 * nCols + 2] = 0.65;
  flat.set([0.11, 0.1, 0.49, 0.2], 1 * nCols + 8);

  flat[2 * nCols + 3] = 0.78;
  flat.set([0.1, 0.1, 0.5, 0.2], 2 * nCols + 8);

  flat[3 * nCols + 5] = 0.12;
  flat.set([0.2, 0.3, 0.8, 0.7], 3 * nCols + 8);

  const dets = decodeOnnxDetections(flat, 4, nCols, { scoreThresh: 0.2, nmsIou: 0.5 });
  assert.equal(dets.length, 2);
  assert.equal(dets[0].label, 'H');
  assert.ok(Math.abs(dets[0].score - 0.91) < 1e-5);
  assert.equal(dets[1].label, 'P');
  assert.ok(Math.abs(dets[1].score - 0.78) < 1e-5);
  assert.equal(AI_INPUT_SIDE, 512);
});
