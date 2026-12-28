// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fittedInspectorZoom, nextInspectorZoom } from '../src/inspector-zoom.js';

test('page context keeps a margin around a wide line, tall area or rotated target', () => {
  const fit = (rect) => fittedInspectorZoom(rect, 620, 420);
  const line = fit([106.8, 690.5, 362, 674.6]);
  assert.ok(line > 2 && line * 255.2 + 2 * 18 * line < 620, 'room for a list number on either side');
  assert.equal(fit([362, 674.6, 106.8, 690.5]), line);
  assert.ok(fit([690.5, 106.8, 674.6, 362]) * 255.2 < 420);
  assert.ok(fit([0, 0, 3600, 4000]) * 4000 < 420);
  assert.equal(fit([1, 1, 10, 15]), 4);
  assert.equal(fit([0, 0, 0, 0]), 4);
});

test('zoom steps start from the fitted scale and never reverse direction at a limit', () => {
  assert.equal(nextInspectorZoom(2.3, 1), 4);
  assert.equal(nextInspectorZoom(2.3, -1), 2);
  assert.equal(nextInspectorZoom(4, 1), 8);
  assert.equal(nextInspectorZoom(4, -1), 2);
  assert.equal(nextInspectorZoom(16, 1), 16);
  assert.equal(nextInspectorZoom(0.25, -1), 0.25);
  assert.equal(nextInspectorZoom(0.1, -1), 0.1);
  assert.equal(nextInspectorZoom(0.1, 1), 0.25);
});
