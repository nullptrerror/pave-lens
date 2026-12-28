// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

const levels = [0.25, 0.5, 1, 2, 4, 8, 16];

/**
 * Use the PDF.js rectangle at scale 1 so rotation and the page's user unit
 * are already accounted for. Reserve one sixth for context such as list labels.
 * @param {number[]} rect
 * @param {number} width
 * @param {number} height
 */
export function fittedInspectorZoom([x1, y1, x2, y2], width, height) {
  const fit = Math.min(width / Math.abs(x2 - x1), height / Math.abs(y2 - y1));
  return Math.min(4, fit * 5 / 6);
}

/** @param {number} current @param {number} delta */
export function nextInspectorZoom(current, delta) {
  const next = delta > 0 ? levels.find((level) => level > current) : levels.filter((level) => level < current).at(-1);
  return next ?? current;
}
