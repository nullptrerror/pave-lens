// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PAVE_LOGO_STATES,
  PAVE_STATE_META,
  buildLogoUsageSnippet,
  buildStandaloneLogoSvg,
  createPaveLogoSvg,
  normalizeLogoState,
} from '../src/brand/pave-logo.js';

test('PAVE logo exposes all 8 core lifecycle states with complete metadata', () => {
  assert.deepEqual(PAVE_LOGO_STATES, [
    'idle',
    'loading',
    'scanning',
    'success',
    'warning',
    'error',
    'maintenance',
    'ai',
  ]);
  for (const state of PAVE_LOGO_STATES) {
    const meta = PAVE_STATE_META[state];
    assert.ok(meta, `missing metadata for ${state}`);
    assert.ok(meta.label.length > 0);
    assert.ok(meta.aria.length > 0);
    assert.ok(meta.summary.length > 0);
  }
});

test('normalizeLogoState handles valid, case-varied, and unknown values safely', () => {
  assert.equal(normalizeLogoState('SCANNING'), 'scanning');
  assert.equal(normalizeLogoState('  maintenance '), 'maintenance');
  assert.equal(normalizeLogoState('unknown-state'), 'idle');
  assert.equal(normalizeLogoState(null), 'idle');
  assert.equal(normalizeLogoState(undefined), 'idle');
});

test('createPaveLogoSvg emits distinct gradient IDs and all animatable structural layers', () => {
  const svgA = createPaveLogoSvg();
  const svgB = createPaveLogoSvg();
  assert.notEqual(svgA, svgB, 'consecutive SVG instances should use distinct gradient IDs');

  for (const className of [
    'pave-logo-svg',
    'pave-aura',
    'pave-frame-ring',
    'pave-orbit-arc',
    'pave-corner-ticks',
    'pave-slab-top',
    'pave-slab-mid',
    'pave-slab-bot',
    'pave-scan-beam',
    'pave-core-dot',
    'pave-glyph-success',
    'pave-glyph-warning',
    'pave-glyph-error',
    'pave-glyph-maintenance',
    'pave-glyph-ai',
  ]) {
    assert.ok(svgA.includes(className), `missing SVG class ${className}`);
  }
});

test('buildStandaloneLogoSvg embeds resolved palette and active state glyph styles', () => {
  const errSvg = buildStandaloneLogoSvg('error');
  assert.ok(errSvg.includes('<style>'));
  assert.ok(errSvg.includes('#ef4444'));
  assert.ok(errSvg.includes('.pave-glyph-error { opacity: 1; }'));

  const monoSvg = buildStandaloneLogoSvg('ai', { monochrome: true });
  assert.ok(monoSvg.includes('#f8fafc'));
  assert.ok(monoSvg.includes('.pave-glyph-ai { opacity: 1; }'));
});

test('buildLogoUsageSnippet formats custom element attributes cleanly', () => {
  assert.equal(buildLogoUsageSnippet('scanning'), '<pave-logo state="scanning" size="md"></pave-logo>');
  assert.equal(
    buildLogoUsageSnippet('maintenance', { size: 'lg', paused: true, monochrome: true }),
    '<pave-logo state="maintenance" size="lg" monochrome paused></pave-logo>',
  );
});
