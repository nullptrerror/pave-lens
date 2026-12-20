# PAVE Brand & Kinetic Keystone Logo System

## 1. Brand Concept — *Kinetic Keystone*

**PAVE** stands for paving clear, deterministic, accessible paths through documents (`PDF/UA-1`, Matterhorn Protocol, and `WCAG 2.x`).

The visual identity centers on the **PAVE Kinetic Keystone** (`public/brand/pave-mark.svg`, `<pave-logo>`):
- **Chamfered Optical Octagon (`pave-frame-ring` + `pave-corner-ticks`):** evokes a precision architectural loupe and document viewfinder.
- **Three Modular Paving Slabs (`pave-slab-top`, `pave-slab-mid`, `pave-slab-bot`):** interlocked geometric strata forming both an unmistakable **`P` monogram** and an ascending layered document pathway. Each slab is an independent compositor layer so states choreograph directly through geometry — not color alone.
- **Semantic Status Glyph Layer (`pave-glyph-*`):** enforces **WCAG 1.4.1 (Use of Color)** by pairing every state's chromatic shift with a distinct silhouette and glyph (`check`, `caution triangle`, `fracture X`, `calibration gear`, `4-point neural spark`).

## 2. State Choreography (`<pave-logo state="...">`)

| State | Visual & Kinetic Behavior | Palette (`--pave-c1` → `--pave-c3`) | Reduced-Motion Behavior |
| --- | --- | --- | --- |
| `idle` | Calm architectural balance with `4.4s` optical aura & core breath | `#6366f1` → `#38bdf8` → `#2dd4bf` | Crisp static prism |
| `loading` | Orbital progress ring sweep + staggered harmonic slab assembly wave | `#6366f1` → `#22d3ee` → `#818cf8` | Slow `6s` calm orbit, static slabs |
| `scanning` | Viewfinder ticks lock inward + luminous laser beam sweeps top-to-bottom | `#3b82f6` → `#22d3ee` → `#34d399` | Slow `6s` calm scan sweep |
| `success` | Physics-spring lock-in (`linear()`) + emerald halo bloom + stroke-drawn check | `#10b981` → `#34d399` → `#2dd4bf` | Instant crisp emerald checkmark |
| `warning` | Middle slab tilts off-level (`-3.5deg`) + poised amber caution triangle | `#f59e0b` → `#fbbf24` → `#f97316` | Static tilted slab + caution emblem |
| `error` | Slabs shear apart along diagonal fault line + one-shot damped recoil + X badge | `#ef4444` → `#fb7185` → `#dc2626` | Static fractured slabs + X emblem |
| `maintenance` | Exploded blueprint strata + stepping mechanical calibration gear | `#a78bfa` → `#38bdf8` → `#818cf8` | Static blueprint strata + gear |
| `ai` | Iridescent prism orbit + floating 4-point neural spark core | `#22d3ee` → `#818cf8` → `#e879f9` | Static prism + neural spark |

## 3. Accessibility & Motion Engineering

- **Compositor-only motion:** All animations operate exclusively on `transform`, `opacity`, and SVG `stroke-dashoffset` (`contain: layout style`) for jank-free 60/120 fps rendering.
- **Physics-based spring easing:** Uses CSS `linear()` spring curves with a `cubic-bezier(0.34, 1.56, 0.64, 1)` fallback.
- **Seizure safety (WCAG 2.3.1):** Zero rapid flashes; all periodic cycles stay well below `1 Hz` (`1.5s–12s`).
- **Pause/Stop control (WCAG 2.2.2):** `<pave-logo paused>` freezes all internal animations instantaneously, exposed via a keyboard-accessible Pause/Play button in the Brand Showcase dialog.
- **Forced Colors Mode:** `@media (forced-colors: active)` remaps all brand strokes and glyphs to `CanvasText`, `Highlight`, and `Canvas`.
- **Contrast (WCAG 1.4.3 & 1.4.11):** Primary text `#f8fafc` on `#0b1120` exceeds `17:1` (AAA); secondary text `#94a3b8` exceeds `6.7:1` (AA+); all state strokes exceed `3:1` non-text contrast.

## 4. Usage

```html
<pave-logo state="scanning" size="lg"></pave-logo>
```

```js
import { registerPaveLogoElement } from './brand/pave-logo.js';
registerPaveLogoElement();

const logo = document.querySelector('pave-logo');
logo.state = 'success';
logo.paused = false;
```

Static vector lockups are exported in `public/brand/pave-mark.svg` and `public/brand/pave-wordmark.svg`.
