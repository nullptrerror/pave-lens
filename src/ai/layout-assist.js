// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/**
 * Clean-room browser layout-assist tensor builder, coordinate transformer, and
 * anchor-free detection decoder for PAVE's 15-channel hybrid input:
 *   - Channels 0..2: letterboxed RGB page render in [0, 1] (black padding)
 *   - Channels 3..14: 12 rasterized geometric/typographic leaf channels from
 *                     `@nxf/pave-core`'s `extract_page_leaves`
 */

export const AI_INPUT_SIDE = 512;
export const AI_LEAF_CHANNELS = 12;
export const AI_TOTAL_CHANNELS = 3 + AI_LEAF_CHANNELS;

export const AI_LAYOUT_CLASSES = Object.freeze([
  'Caption',
  'TOC',
  'H',
  'P',
  'L',
  'Table',
  'Note',
  'Figure',
]);

/** @type {Record<string, { label: string, color: string, fill: string, dash: string }>} */
export const AI_CLASS_META = Object.freeze({
  H: {
    label: 'Heading',
    color: '#38bdf8',
    fill: 'rgba(56, 189, 248, 0.14)',
    dash: '',
  },
  P: {
    label: 'Paragraph',
    color: '#94a3b8',
    fill: 'rgba(148, 163, 184, 0.10)',
    dash: '4 3',
  },
  L: {
    label: 'List',
    color: '#34d399',
    fill: 'rgba(52, 211, 153, 0.14)',
    dash: '6 2',
  },
  Table: {
    label: 'Table',
    color: '#a78bfa',
    fill: 'rgba(167, 139, 250, 0.16)',
    dash: '',
  },
  Figure: {
    label: 'Figure',
    color: '#f472b6',
    fill: 'rgba(244, 114, 182, 0.15)',
    dash: '8 3',
  },
  Caption: {
    label: 'Caption',
    color: '#fbbf24',
    fill: 'rgba(251, 191, 36, 0.15)',
    dash: '3 2',
  },
  TOC: {
    label: 'TOC',
    color: '#2dd4bf',
    fill: 'rgba(45, 212, 191, 0.16)',
    dash: '5 2 2 2',
  },
  Note: {
    label: 'Footnote',
    color: '#fb923c',
    fill: 'rgba(251, 146, 60, 0.15)',
    dash: '2 2',
  },
});

/**
 * @typedef {{
 *   scale: number,
 *   resizedWidth: number,
 *   resizedHeight: number,
 *   padX: number,
 *   padY: number,
 *   side: number,
 * }} LetterboxSpec
 */

/**
 * @typedef {{
 *   classIndex: number,
 *   label: string,
 *   score: number,
 *   letterbox: [number, number, number, number],
 *   bounds?: { left: number, bottom: number, right: number, top: number },
 * }} AiLayoutDetection
 */

/**
 * Computes aspect-preserving letterbox geometry inside a square `side x side` canvas.
 * @param {number} width
 * @param {number} height
 * @param {number} [side]
 * @returns {LetterboxSpec}
 */
export function computeLetterbox(width, height, side = AI_INPUT_SIDE) {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const scale = Math.min(side / safeW, side / safeH);
  const resizedWidth = Math.max(1, Math.floor(safeW * scale));
  const resizedHeight = Math.max(1, Math.floor(safeH * scale));
  const padX = Math.floor((side - resizedWidth) / 2);
  const padY = Math.floor((side - resizedHeight) / 2);
  return { scale, resizedWidth, resizedHeight, padX, padY, side };
}

/**
 * Maps native PDF user-space box `[left, bottom, right, top]` to upright top-down
 * `[x1, y1, x2, y2]` normalized in `[0, 1]`.
 * @param {[number, number, number, number]} box
 * @param {[number, number, number, number]} cropBox
 * @param {number} rotation
 * @returns {[number, number, number, number]}
 */
export function pdfBoxToUprightNorm(box, cropBox, rotation = 0) {
  const w = Math.max(1e-3, cropBox[2] - cropBox[0]);
  const h = Math.max(1e-3, cropBox[3] - cropBox[1]);
  const l = box[0] - cropBox[0];
  const b = box[1] - cropBox[1];
  const r = box[2] - cropBox[0];
  const t = box[3] - cropBox[1];

  const rot = ((Math.trunc(rotation) % 360) + 360) % 360;
  let lu;
  let ru;
  let bu;
  let tu;
  let dw;
  let dh;
  if (rot === 90) {
    // 90° clockwise: display width = h, display height = w
    lu = b;
    ru = t;
    bu = w - r;
    tu = w - l;
    dw = h;
    dh = w;
  } else if (rot === 180) {
    lu = w - r;
    ru = w - l;
    bu = h - t;
    tu = h - b;
    dw = w;
    dh = h;
  } else if (rot === 270) {
    // 270° clockwise (90° CCW): display width = h, display height = w
    lu = h - t;
    ru = h - b;
    bu = l;
    tu = r;
    dw = h;
    dh = w;
  } else {
    lu = l;
    ru = r;
    bu = b;
    tu = t;
    dw = w;
    dh = h;
  }

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const x1 = clamp01(Math.min(lu, ru) / dw);
  const x2 = clamp01(Math.max(lu, ru) / dw);
  const y1 = clamp01(1 - Math.max(bu, tu) / dh);
  const y2 = clamp01(1 - Math.min(bu, tu) / dh);
  return [x1, y1, x2, y2];
}

/**
 * Inverse of `pdfBoxToUprightNorm`: maps upright top-down `[x1, y1, x2, y2]` in `[0, 1]`
 * back to native PDF user-space `{ left, bottom, right, top }`.
 * @param {[number, number, number, number]} uBox
 * @param {[number, number, number, number]} cropBox
 * @param {number} rotation
 * @returns {{ left: number, bottom: number, right: number, top: number }}
 */
export function uprightNormToPdfBounds(uBox, cropBox, rotation = 0) {
  const w = Math.max(1e-3, cropBox[2] - cropBox[0]);
  const h = Math.max(1e-3, cropBox[3] - cropBox[1]);
  const rot = ((Math.trunc(rotation) % 360) + 360) % 360;
  const dw = rot === 90 || rot === 270 ? h : w;
  const dh = rot === 90 || rot === 270 ? w : h;

  const lu = uBox[0] * dw;
  const ru = uBox[2] * dw;
  const bu = (1 - uBox[3]) * dh;
  const tu = (1 - uBox[1]) * dh;

  let l;
  let r;
  let b;
  let t;
  if (rot === 90) {
    l = w - tu;
    r = w - bu;
    b = lu;
    t = ru;
  } else if (rot === 180) {
    l = w - ru;
    r = w - lu;
    b = h - tu;
    t = h - bu;
  } else if (rot === 270) {
    l = bu;
    r = tu;
    b = h - ru;
    t = h - lu;
  } else {
    l = lu;
    r = ru;
    b = bu;
    t = tu;
  }

  return {
    left: cropBox[0] + Math.min(l, r),
    bottom: cropBox[1] + Math.min(b, t),
    right: cropBox[0] + Math.max(l, r),
    top: cropBox[1] + Math.max(b, t),
  };
}

/**
 * Maps upright `[0, 1]^4` coords into normalized `[0, 1]^4` letterbox coords.
 * @param {[number, number, number, number]} uBox
 * @param {LetterboxSpec} lb
 * @returns {[number, number, number, number]}
 */
export function uprightToLetterbox(uBox, lb) {
  const rw = lb.resizedWidth / lb.side;
  const rh = lb.resizedHeight / lb.side;
  const px = lb.padX / lb.side;
  const py = lb.padY / lb.side;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  return [
    clamp01(px + uBox[0] * rw),
    clamp01(py + uBox[1] * rh),
    clamp01(px + uBox[2] * rw),
    clamp01(py + uBox[3] * rh),
  ];
}

/**
 * Maps normalized `[0, 1]^4` letterbox coords back to PDF user-space bounds.
 * @param {[number, number, number, number]} lbBox
 * @param {LetterboxSpec} lb
 * @param {[number, number, number, number]} cropBox
 * @param {number} rotation
 * @returns {{ left: number, bottom: number, right: number, top: number }}
 */
export function letterboxToPdfBounds(lbBox, lb, cropBox, rotation = 0) {
  const rw = Math.max(1e-6, lb.resizedWidth / lb.side);
  const rh = Math.max(1e-6, lb.resizedHeight / lb.side);
  const px = lb.padX / lb.side;
  const py = lb.padY / lb.side;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  /** @type {[number, number, number, number]} */
  const uBox = [
    clamp01((lbBox[0] - px) / rw),
    clamp01((lbBox[1] - py) / rh),
    clamp01((lbBox[2] - px) / rw),
    clamp01((lbBox[3] - py) / rh),
  ];
  return uprightNormToPdfBounds(uBox, cropBox, rotation);
}

/**
 * Fills a rectangle `[x1, x2) x [y1, y2)` on one channel plane with `val` (or max).
 * @param {Uint8Array} grid
 * @param {number} chOffset
 * @param {number} side
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {number} val
 * @param {boolean} useMax
 */
function paintPlane(grid, chOffset, side, x1, y1, x2, y2, val, useMax) {
  if (!useMax) {
    for (let y = y1; y < y2; y++) {
      const row = chOffset + y * side;
      grid.fill(val, row + x1, row + x2);
    }
    return;
  }
  for (let y = y1; y < y2; y++) {
    const row = chOffset + y * side;
    for (let x = x1; x < x2; x++) {
      const idx = row + x;
      if (val > grid[idx]) grid[idx] = val;
    }
  }
}

/**
 * Encodes `@nxf/pave-core` `PageLeaf[]` into the 12-channel `[12, side, side]` uint8 grid
 * matching PAVE's training representation.
 * @param {import('@nxf/pave-core').PageLeaf[]} leaves
 * @param {[number, number, number, number]} cropBox
 * @param {number} rotation
 * @param {LetterboxSpec} lb
 * @param {number} [side]
 * @returns {Uint8Array}
 */
export function encodePageLeavesGrid(leaves, cropBox, rotation, lb, side = AI_INPUT_SIDE) {
  const plane = side * side;
  const grid = new Uint8Array(AI_LEAF_CHANNELS * plane);

  for (const lv of leaves) {
    const uBox = pdfBoxToUprightNorm(lv.b, cropBox, rotation);
    const lbBox = uprightToLetterbox(uBox, lb);
    let x1 = Math.max(0, Math.min(side, Math.floor(lbBox[0] * side)));
    let y1 = Math.max(0, Math.min(side, Math.floor(lbBox[1] * side)));
    let x2 = Math.max(0, Math.min(side, Math.ceil(lbBox[2] * side)));
    let y2 = Math.max(0, Math.min(side, Math.ceil(lbBox[3] * side)));
    if (x2 <= x1) x2 = Math.min(side, x1 + 1);
    if (y2 <= y1) y2 = Math.min(side, y1 + 1);
    if (x2 <= x1 || y2 <= y1) continue;

    const k = lv.k | 0;
    const ar = lv.ar ? 1 : 0;
    if (k === 0) {
      paintPlane(grid, 0 * plane, side, x1, y1, x2, y2, 255, false);
      const fs = typeof lv.fs === 'number' ? lv.fs : 12.0;
      const fsU8 = Math.min(255, Math.max(1, Math.round(Math.min(1.0, fs / 36.0) * 255.0)));
      paintPlane(grid, 1 * plane, side, x1, y1, x2, y2, fsU8, true);
      if (lv.bd) paintPlane(grid, 2 * plane, side, x1, y1, x2, y2, 255, false);
      if (lv.up) paintPlane(grid, 3 * plane, side, x1, y1, x2, y2, 255, false);
      if (lv.bl) paintPlane(grid, 4 * plane, side, x1, y1, x2, y2, 255, false);
      const dg = lv.dg ?? 0;
      const ln = Math.max(1, lv.len ?? 1);
      if (dg > 0) {
        const dgU8 = Math.min(255, Math.round(Math.min(1.0, dg / ln) * 255.0));
        if (dgU8 > 0) paintPlane(grid, 5 * plane, side, x1, y1, x2, y2, dgU8, true);
      }
      if (ar) paintPlane(grid, 6 * plane, side, x1, y1, x2, y2, 255, false);
      const col = lv.c ?? [0, 0, 0];
      const luma = Math.min(
        255,
        Math.max(0, Math.round((0.2126 * col[0] + 0.7152 * col[1] + 0.0722 * col[2]) * 255.0)),
      );
      if (luma > 0) paintPlane(grid, 7 * plane, side, x1, y1, x2, y2, luma, true);
    } else if (k === 1) {
      if (lv.fl) paintPlane(grid, 8 * plane, side, x1, y1, x2, y2, 255, false);
      if (lv.st || !lv.fl) paintPlane(grid, 9 * plane, side, x1, y1, x2, y2, 255, false);
      if (ar) paintPlane(grid, 11 * plane, side, x1, y1, x2, y2, 255, false);
    } else if (k === 2) {
      paintPlane(grid, 10 * plane, side, x1, y1, x2, y2, 255, false);
      if (ar) paintPlane(grid, 11 * plane, side, x1, y1, x2, y2, 255, false);
    } else {
      paintPlane(grid, 11 * plane, side, x1, y1, x2, y2, 255, false);
    }
  }
  return grid;
}

/**
 * Builds the `[1, 15, side, side]` float32 hybrid input tensor from an RGBA letterboxed
 * canvas pixel buffer (`side * side * 4`) and `@nxf/pave-core` `PageLeaves`.
 * @param {Uint8ClampedArray | Uint8Array} letterboxedRgba
 * @param {import('@nxf/pave-core').PageLeaves} pageLeaves
 * @param {LetterboxSpec} lb
 * @param {number} [side]
 * @returns {Float32Array}
 */
export function buildHybridInputTensor(letterboxedRgba, pageLeaves, lb, side = AI_INPUT_SIDE) {
  const plane = side * side;
  const tensor = new Float32Array(AI_TOTAL_CHANNELS * plane);
  const inv255 = 1.0 / 255.0;

  // Channels 0, 1, 2: R, G, B in NCHW layout
  for (let i = 0; i < plane; i++) {
    const off = i * 4;
    tensor[i] = letterboxedRgba[off] * inv255;
    tensor[plane + i] = letterboxedRgba[off + 1] * inv255;
    tensor[2 * plane + i] = letterboxedRgba[off + 2] * inv255;
  }

  // Channels 3..14: 12 leaf feature maps
  const leafU8 = encodePageLeavesGrid(
    pageLeaves.leaves ?? [],
    pageLeaves.cropBox,
    pageLeaves.rotation ?? 0,
    lb,
    side,
  );
  const leafOffset = 3 * plane;
  for (let i = 0; i < leafU8.length; i++) {
    tensor[leafOffset + i] = leafU8[i] * inv255;
  }
  return tensor;
}

/**
 * Renders a source `<canvas>` into a black-padded `side x side` RGBA pixel buffer.
 * @param {HTMLCanvasElement} sourceCanvas
 * @param {number} [side]
 * @returns {{ rgba: Uint8ClampedArray, letterbox: LetterboxSpec }}
 */
export function rasterizeCanvasToLetterbox(sourceCanvas, side = AI_INPUT_SIDE) {
  const letterbox = computeLetterbox(sourceCanvas.width, sourceCanvas.height, side);
  const off = document.createElement('canvas');
  off.width = side;
  off.height = side;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Unable to acquire 2D context for AI layout tensor.');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, side, side);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(
    sourceCanvas,
    0,
    0,
    sourceCanvas.width,
    sourceCanvas.height,
    letterbox.padX,
    letterbox.padY,
    letterbox.resizedWidth,
    letterbox.resizedHeight,
  );
  const rgba = ctx.getImageData(0, 0, side, side).data;
  return { rgba, letterbox };
}

/**
 * Per-class Non-Maximum Suppression matching PAVE's reference decoder.
 * @param {Array<[number, number, number, number]>} boxes
 * @param {number[]} scores
 * @param {number} iouThresh
 * @param {number} maxDets
 * @returns {number[]}
 */
export function nmsBoxes(boxes, scores, iouThresh = 0.5, maxDets = 100) {
  const order = scores.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  /** @type {number[]} */
  const keep = [];
  for (const i of order) {
    if (keep.length >= maxDets) break;
    const bi = boxes[i];
    const ai = Math.max(0, bi[2] - bi[0]) * Math.max(0, bi[3] - bi[1]);
    let suppressed = false;
    for (const k of keep) {
      const bk = boxes[k];
      const xx1 = Math.max(bi[0], bk[0]);
      const yy1 = Math.max(bi[1], bk[1]);
      const xx2 = Math.min(bi[2], bk[2]);
      const yy2 = Math.min(bi[3], bk[3]);
      const inter = Math.max(0, xx2 - xx1) * Math.max(0, yy2 - yy1);
      const ak = Math.max(0, bk[2] - bk[0]) * Math.max(0, bk[3] - bk[1]);
      const iou = inter / Math.max(1e-6, ai + ak - inter);
      if (iou > iouThresh) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) keep.push(i);
  }
  return keep;
}

/**
 * Decodes static ONNX output `[1, nRows, 12]` (`[scores(8), xyxy(4)]`) into sorted detections.
 * @param {Float32Array | number[]} flatData
 * @param {number} nRows
 * @param {number} nCols
 * @param {{ scoreThresh?: number, nmsIou?: number, maxDets?: number }} [opts]
 * @returns {AiLayoutDetection[]}
 */
export function decodeOnnxDetections(
  flatData,
  nRows,
  nCols,
  { scoreThresh = 0.15, nmsIou = 0.5, maxDets = 100 } = {},
) {
  const numClasses = AI_LAYOUT_CLASSES.length;
  if (nCols < numClasses + 4) {
    throw new Error(`Unexpected ONNX output width ${nCols}; expected >= ${numClasses + 4}.`);
  }

  /** @type {AiLayoutDetection[]} */
  const out = [];
  for (let c = 0; c < numClasses; c++) {
    /** @type {Array<[number, number, number, number]>} */
    const boxes = [];
    /** @type {number[]} */
    const scores = [];
    for (let r = 0; r < nRows; r++) {
      const base = r * nCols;
      const sc = flatData[base + c];
      if (sc >= scoreThresh) {
        const off = base + numClasses;
        boxes.push([flatData[off], flatData[off + 1], flatData[off + 2], flatData[off + 3]]);
        scores.push(sc);
      }
    }
    if (scores.length === 0) continue;
    const kept = nmsBoxes(boxes, scores, nmsIou, maxDets);
    for (const k of kept) {
      out.push({
        classIndex: c,
        label: AI_LAYOUT_CLASSES[c],
        score: scores[k],
        letterbox: boxes[k],
      });
    }
  }

  out.sort((a, b) => b.score - a.score || a.classIndex - b.classIndex);
  return out.slice(0, maxDets);
}
