// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/**
 * PAVE Kinetic Keystone Logo Web Component (`<pave-logo>`) & SVG generator.
 *
 * Usage:
 *   <pave-logo state="scanning" size="md"></pave-logo>
 *   logoEl.state = 'success';
 *   logoEl.paused = true;
 */

/** @typedef {'idle' | 'loading' | 'scanning' | 'success' | 'warning' | 'error' | 'maintenance' | 'ai'} PaveLogoState */

/** @type {readonly PaveLogoState[]} */
export const PAVE_LOGO_STATES = Object.freeze([
  'idle',
  'loading',
  'scanning',
  'success',
  'warning',
  'error',
  'maintenance',
  'ai',
]);

/** @type {Record<PaveLogoState, { label: string, aria: string, summary: string }>} */
export const PAVE_STATE_META = Object.freeze({
  idle: {
    label: 'Idle',
    aria: 'PAVE engine ready',
    summary: 'Poised architectural keystone with calm optical breath.',
  },
  loading: {
    label: 'Loading',
    aria: 'PAVE engine loading',
    summary: 'Orbital sweep with staggered slab assembly wave.',
  },
  scanning: {
    label: 'Scanning',
    aria: 'PAVE scanning document',
    summary: 'Viewfinder corners lock in while an optical beam audits each layer.',
  },
  success: {
    label: 'Passed',
    aria: 'PAVE check passed',
    summary: 'Slabs snap into emerald alignment with a spring-drawn checkmark.',
  },
  warning: {
    label: 'Warning',
    aria: 'PAVE found warnings',
    summary: 'Middle slab tilts off-level in amber with a poised caution glyph.',
  },
  error: {
    label: 'Error',
    aria: 'PAVE found accessibility errors',
    summary: 'Slabs shear along the fault line with a one-shot damped recoil and X emblem.',
  },
  maintenance: {
    label: 'Maintenance',
    aria: 'PAVE in maintenance mode',
    summary: 'Exploded blueprint strata reveal a steadily stepping calibration gear.',
  },
  ai: {
    label: 'AI Assist',
    aria: 'PAVE AI layout assist active',
    summary: 'Iridescent prism orbit with a 4-point neural keystone spark.',
  },
});

let uidCounter = 0;

/**
 * Normalizes any candidate string to a valid PaveLogoState.
 * @param {string | null | undefined} value
 * @returns {PaveLogoState}
 */
export function normalizeLogoState(value) {
  const s = String(value || 'idle').toLowerCase().trim();
  return /** @type {PaveLogoState} */ (
    PAVE_LOGO_STATES.includes(/** @type {PaveLogoState} */ (s)) ? s : 'idle'
  );
}

/**
 * Generates clean, self-contained inline SVG markup for the PAVE Kinetic Keystone mark.
 * Uses unique gradient IDs per instance so multiple logos on one page never collide.
 * @param {string} [idPrefix]
 * @returns {string}
 */
export function createPaveLogoSvg(idPrefix) {
  const uid = idPrefix || `pave-logo-${++uidCounter}`;
  return `
<svg class="pave-logo-svg" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
  <defs>
    <radialGradient id="${uid}-aura" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="var(--pave-c2)" stop-opacity="0.55" />
      <stop offset="65%" stop-color="var(--pave-c1)" stop-opacity="0.16" />
      <stop offset="100%" stop-color="var(--pave-c1)" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="${uid}-g1" x1="12" y1="10" x2="52" y2="54" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="var(--pave-c1)" />
      <stop offset="100%" stop-color="var(--pave-c2)" />
    </linearGradient>
    <linearGradient id="${uid}-g2" x1="14" y1="22" x2="50" y2="48" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="var(--pave-c2)" />
      <stop offset="100%" stop-color="var(--pave-c3)" />
    </linearGradient>
    <linearGradient id="${uid}-beam" x1="12" y1="32" x2="52" y2="32" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="var(--pave-c2)" stop-opacity="0" />
      <stop offset="25%" stop-color="#ffffff" stop-opacity="0.95" />
      <stop offset="50%" stop-color="var(--pave-c2)" stop-opacity="1" />
      <stop offset="75%" stop-color="#ffffff" stop-opacity="0.95" />
      <stop offset="100%" stop-color="var(--pave-c2)" stop-opacity="0" />
    </linearGradient>
  </defs>

  <!-- Ambient optical aura -->
  <circle class="pave-aura" cx="32" cy="32" r="28" fill="url(#${uid}-aura)" />

  <!-- Architectural chamfered frame -->
  <path
    class="pave-frame-ring"
    d="M19 6 H45 L58 19 V45 L45 58 H19 L6 45 V19 Z"
    stroke-width="1.6"
    fill="var(--pave-frame-fill, rgba(15, 23, 42, 0.48))"
  />

  <!-- Orbital animated progress/activity arc -->
  <circle
    class="pave-orbit-arc"
    cx="32"
    cy="32"
    r="27.2"
    stroke-width="2.2"
    fill="none"
  />

  <!-- Precision optical viewfinder corner ticks -->
  <g class="pave-corner-ticks" stroke-width="1.8" stroke-linecap="round">
    <path d="M13 21 V15 L15 13 H21" />
    <path d="M43 13 H49 L51 15 V21" />
    <path d="M51 43 V49 L49 51 H43" />
    <path d="M21 51 H15 L13 49 V43" />
  </g>

  <!-- 3 Interlocking Keystone Paving Slabs forming an architectural P-pathway -->
  <g class="pave-layer pave-slab-top">
    <path
      d="M20 17 H38.5 C43.4 17 46.5 19.9 46.5 24 C46.5 25.3 46.1 26.5 45.4 27.5 H20 V17 Z"
      fill="url(#${uid}-g1)"
    />
  </g>

  <g class="pave-layer pave-slab-mid">
    <path
      d="M20 29.5 H44.2 C42.7 32.8 39.5 35 35.4 35 H20 V29.5 Z"
      fill="url(#${uid}-g2)"
    />
  </g>

  <g class="pave-layer pave-slab-bot">
    <path
      d="M20 37.5 H29.2 V47.5 H20 V37.5 Z"
      fill="url(#${uid}-g1)"
    />
    <!-- Ascending pathway step bar balancing the P monogram -->
    <path
      d="M32.5 41.5 H44.5 V47.5 H32.5 V41.5 Z"
      fill="url(#${uid}-g2)"
      opacity="0.88"
    />
  </g>

  <!-- Optical laser scan beam (active in scanning state) -->
  <g class="pave-scan-beam">
    <rect x="13" y="30.6" width="38" height="2.8" rx="1.4" fill="url(#${uid}-beam)" />
  </g>

  <!-- Idle keystone core dot inside the P aperture -->
  <circle class="pave-core-dot" cx="38.5" cy="22.5" r="2.6" />

  <!-- Semantic status glyphs (WCAG 1.4.1 shape distinction in addition to color) -->
  <!-- Success checkmark badge -->
  <g class="pave-glyph pave-glyph-success">
    <circle cx="43.5" cy="43.5" r="9.5" fill="#065f46" stroke="#34d399" stroke-width="1.8" />
    <path
      class="pave-check-path"
      d="M38.8 43.6 L42.1 46.9 L48.5 40.3"
      stroke="var(--pave-glyph-color)"
      stroke-width="2.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </g>

  <!-- Warning caution badge -->
  <g class="pave-glyph pave-glyph-warning">
    <path
      d="M43.5 34 L53 50.5 H34 Z"
      fill="#78350f"
      stroke="#fbbf24"
      stroke-width="1.8"
      stroke-linejoin="round"
    />
    <path d="M43.5 40 V45" stroke="var(--pave-glyph-color)" stroke-width="2.2" stroke-linecap="round" />
    <circle cx="43.5" cy="48" r="1.2" fill="var(--pave-glyph-color)" />
  </g>

  <!-- Error fracture X badge -->
  <g class="pave-glyph pave-glyph-error">
    <circle cx="43.5" cy="43.5" r="9.5" fill="#7f1d1d" stroke="#f87171" stroke-width="1.8" />
    <path
      d="M39.6 39.6 L47.4 47.4 M47.4 39.6 L39.6 47.4"
      stroke="var(--pave-glyph-color)"
      stroke-width="2.4"
      stroke-linecap="round"
    />
  </g>

  <!-- Maintenance calibration gear badge -->
  <g class="pave-glyph pave-glyph-maintenance">
    <circle cx="32" cy="32" r="9.2" fill="#1e1b4b" stroke="#c4b5fd" stroke-width="1.7" />
    <circle cx="32" cy="32" r="3.4" stroke="var(--pave-glyph-color)" stroke-width="2" />
    <path
      d="M32 25.5 V27.5 M32 36.5 V38.5 M25.5 32 H27.5 M36.5 32 H38.5 M27.4 27.4 L28.8 28.8 M35.2 35.2 L36.6 36.6 M36.6 27.4 L35.2 28.8 M28.8 35.2 L27.4 36.6"
      stroke="var(--pave-glyph-color)"
      stroke-width="1.8"
      stroke-linecap="round"
    />
  </g>

  <!-- AI 4-point neural spark badge -->
  <g class="pave-glyph pave-glyph-ai">
    <path
      d="M43.5 33.5 C44.2 39.2 47.8 42.8 53.5 43.5 C47.8 44.2 44.2 47.8 43.5 53.5 C42.8 47.8 39.2 44.2 33.5 43.5 C39.2 42.8 42.8 39.2 43.5 33.5 Z"
      fill="#ffffff"
      stroke="#e879f9"
      stroke-width="1.2"
      stroke-linejoin="round"
    />
  </g>
</svg>`.trim();
}

/** @type {Record<PaveLogoState, { c1: string, c2: string, c3: string, frameFill: string, frameStroke: string, accent: string }>} */
const STANDALONE_PALETTES = Object.freeze({
  idle: { c1: '#6366f1', c2: '#38bdf8', c3: '#2dd4bf', frameFill: '#0f172a', frameStroke: '#475569', accent: '#38bdf8' },
  loading: { c1: '#6366f1', c2: '#22d3ee', c3: '#38bdf8', frameFill: '#0f172a', frameStroke: '#475569', accent: '#22d3ee' },
  scanning: { c1: '#06b6d4', c2: '#38bdf8', c3: '#818cf8', frameFill: '#0f172a', frameStroke: '#38bdf8', accent: '#22d3ee' },
  success: { c1: '#10b981', c2: '#34d399', c3: '#2dd4bf', frameFill: '#052e26', frameStroke: '#34d399', accent: '#34d399' },
  warning: { c1: '#f59e0b', c2: '#fbbf24', c3: '#fb923c', frameFill: '#291a05', frameStroke: '#fbbf24', accent: '#fbbf24' },
  error: { c1: '#ef4444', c2: '#f87171', c3: '#fb7185', frameFill: '#2c0b10', frameStroke: '#f87171', accent: '#f87171' },
  maintenance: { c1: '#8b5cf6', c2: '#c4b5fd', c3: '#818cf8', frameFill: '#1e1b4b', frameStroke: '#a78bfa', accent: '#c4b5fd' },
  ai: { c1: '#6366f1', c2: '#e879f9', c3: '#22d3ee', frameFill: '#170f2e', frameStroke: '#e879f9', accent: '#e879f9' },
});

/**
 * Generates a standalone downloadable SVG with resolved colors for the chosen brand state.
 * @param {string | null | undefined} state
 * @param {{ monochrome?: boolean }} [options]
 * @returns {string}
 */
export function buildStandaloneLogoSvg(state, options = {}) {
  const norm = normalizeLogoState(state);
  const mono = Boolean(options.monochrome);
  const p = mono
    ? { c1: '#f8fafc', c2: '#e2e8f0', c3: '#cbd5e1', frameFill: '#0f172a', frameStroke: '#cbd5e1', accent: '#f8fafc' }
    : STANDALONE_PALETTES[norm];
  const glyphClass =
    norm === 'success' || norm === 'warning' || norm === 'error' || norm === 'maintenance' || norm === 'ai'
      ? `.pave-glyph-${norm} { opacity: 1; }`
      : '';
  const styleBlock = `<style>
    :root { --pave-c1: ${p.c1}; --pave-c2: ${p.c2}; --pave-c3: ${p.c3}; --pave-frame-fill: ${p.frameFill}; --pave-glyph-color: #ffffff; }
    .pave-frame-ring { stroke: ${p.frameStroke}; }
    .pave-corner-ticks { stroke: ${p.accent}; opacity: 0.72; }
    .pave-orbit-arc { opacity: 0; }
    .pave-scan-beam { opacity: ${norm === 'scanning' ? '0.9' : '0'}; }
    .pave-core-dot { fill: ${p.c2}; opacity: ${norm === 'idle' || norm === 'loading' ? '1' : '0'}; }
    .pave-glyph { opacity: 0; }
    ${glyphClass}
  </style>`;
  return createPaveLogoSvg(`pave-${norm}`).replace('<defs>', `${styleBlock}\n  <defs>`);
}

/**
 * Builds a clean HTML embed snippet for the `<pave-logo>` custom element.
 * @param {string | null | undefined} state
 * @param {{ size?: string, paused?: boolean, monochrome?: boolean }} [options]
 * @returns {string}
 */
export function buildLogoUsageSnippet(state, options = {}) {
  const norm = normalizeLogoState(state);
  const attrs = [`state="${norm}"`, `size="${options.size || 'md'}"`];
  if (options.monochrome) attrs.push('monochrome');
  if (options.paused) attrs.push('paused');
  return `<pave-logo ${attrs.join(' ')}></pave-logo>`;
}

/**
 * Custom Element `<pave-logo>` wrapping the kinetic keystone SVG with accessible ARIA semantics.
 */
export function registerPaveLogoElement() {
  if (typeof customElements === 'undefined' || customElements.get('pave-logo')) return;

  class PaveLogoElement extends HTMLElement {
    static observedAttributes = ['state', 'paused', 'decorative'];

    connectedCallback() {
      if (!this.querySelector('.pave-logo-svg')) {
        this.innerHTML = createPaveLogoSvg();
      }
      this._syncAccessibility();
    }

    attributeChangedCallback() {
      this._syncAccessibility();
    }

    /** @returns {PaveLogoState} */
    get state() {
      return normalizeLogoState(this.getAttribute('state'));
    }

    /** @param {PaveLogoState} next */
    set state(next) {
      this.setAttribute('state', normalizeLogoState(next));
    }

    get paused() {
      return this.hasAttribute('paused');
    }

    set paused(val) {
      this.toggleAttribute('paused', Boolean(val));
    }

    _syncAccessibility() {
      const st = this.state;
      if (this.hasAttribute('decorative')) {
        this.setAttribute('aria-hidden', 'true');
        this.removeAttribute('role');
        this.removeAttribute('aria-label');
      } else {
        this.removeAttribute('aria-hidden');
        this.setAttribute('role', 'img');
        this.setAttribute('aria-label', PAVE_STATE_META[st].aria);
      }
    }
  }

  customElements.define('pave-logo', PaveLogoElement);
}
