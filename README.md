# BlindSpot — Terrain-Masked Radar Coverage & Air-Defense OR Workbench

[![Live App](https://img.shields.io/badge/Live%20Demo-ansh100.github.io%2Fblindspot-10b981?style=for-the-badge)](https://ansh100.github.io/blindspot/)
[![Version](https://img.shields.io/badge/Release-v2.0.0-06b6d4?style=for-the-badge)](#)
[![Zero Backend](https://img.shields.io/badge/100%25%20Client--Side-Zero%20Backend%20%7C%20Zero%20API%20Keys-8b5cf6?style=for-the-badge)](#)

**BlindSpot** is a 100% client-side, zero-backend radar terrain-masking simulator and air-defense operations research (OR) workbench built in strict TypeScript, Web Workers, and MapLibre GL JS. It replaces flat-Earth "brochure circles" with real AWS Terrarium DEM terrain raycasting, atmospheric RF propagation, active 3D interceptor kinematics, electronic warfare (EW), SEAD/EMCON dynamics, IACCS C2 datalink survivability, and seeded Monte Carlo analysis—running at interactive speeds on both desktop and mobile Safari.

> **Launch Live App:** https://ansh100.github.io/blindspot/

![BlindSpot V2.0 — Chabua 3-Tier IADS vs. Supersonic Pincer with 2D DEM z11 Profile](docs/screenshots/hero-pincer-desktop.png)

---

## Try Live Scenarios (1-Click `#s=...` Links)

Every link below loads a complete, self-contained scenario directly in your browser (also available inside the in-app **Library** modal):

| Starter Study | Theater & Scenario Highlights | Launch |
| :--- | :--- | :---: |
| **1. Ladakh Himalayan Masking** | Leh AFS defended by S-400 + Akash-NG against low-altitude terrain-hugging Cruise Missiles exploiting Indus Valley ridges. | [Open Live →](https://ansh100.github.io/blindspot/#s=N4IgbiBcCMA0IAsogDYEMAmaDWT4DtkAZTHBAAgAkBLAWzXQE819yBZNAZ22vwHMQ8AMZQA2gHZxAOgCsAFgBsAJlgBmOVOiqZq2NLmwADEaMBdeACMocEABcx0GcZBpBhzeZAAnMaJCc5Q0NBSSkFeRlxNQ1oSUMFWDglJ1gADnhXE2NVBWNnAGUAWkDDciIAUyRzPxwuBAB9fhDpGQBOaFaE9U1DbUS9GVgElzcTHLz4AEFsOsKAOQBxMsqQU08AByhQWyRIECEvAFdqTnL62hPOahRywRAAd03IUQlWqT7uuVTq8VSpVJUqlUUk6Pz+SkBwIBP2kymimiUawAvkigA) |
| **2. Chabua 3-Tier vs. Supersonic Pincer** | Chabua AFS defended by Kusha-M2 + Barak-8 + QRSAM + VHF EWR + IACCS C2 Node facing a 2-Axis 180° Supersonic Cruise pincer with Standoff Jammer (SOJ) & SEAD ARMs. | [Open Live →](https://ansh100.github.io/blindspot/#s=N4IgbiBcCMA0IAsogDYEMAmaDWT4DtkBhBNAIwFc0ACAZgFoAVASwFMAnasAZwDpqAyhQAOHbgHt8zAMbUACs3zSOIeNKgBtAJwBWXtGgB2HbABMh3gBYdh2rEOwADE6cBdeGShwQzL-FYA7ppwWpa8AGy0ABwOplG8OrqWlrDQjjqOztCmWeHOtDruINxoUKbwaAAemhogAIKVzNzUptQAFNBRjgANAJSqGtp6hpaOhlpmelq0tu5DVrTZ5abhEVqG4ZZzuvpGJuZWNrSuJ0UALpoZFaqO+oXw7DUg2BTcpAD6ALamqjuO4dkomYLIlTHFUrBaDlUs4QKUXPk8i4QABpV6kegAWVaJHIVBAcxAZDQ7Bw7yivz00FCUSBBx00B0KTg2WcQLhNxctCRsIAQiScPQotRcZRSoSAI7sEqfSm8f7hKJ2A7WQyOCYszKwcLXBGQnnwACKACUBHVMSLSGKCbBaoF2O8wAgAGZyxmGRnA3grFYs-VZdnw5yI4PwABqAAkAGLUACiAHVjdQACLMMjsCgAcxJSEJzDQ0mk3He0h+sD+OiinS9tEsplCEKyJg5eu5oZAAEk6kQiAIRa1Y2huGcOIQTvBhFBQGckJBiiIxJIZCWM01WKoQAFJ5BBqFeLQCsqtPvHAftmFDPW6fFoo4ouFtlS9l7VcdXABfd9AA) |
| **3. Arabian Sea Ducting & EMCON Ambush** | INS Kadamba Karwar under Maritime Ducting (`k = 2.0`), pitting Stealth Jets + SPJ + SEAD ARMs against EMCON Ambush SAMs cued by VHF EWR & IACCS C2. | [Open Live →](https://ansh100.github.io/blindspot/#s=N4IgbiBcCMA0IAsogDYEMAmaDWT4DtkBBAJzQCMBLNfAAgGUBTNWgEQFcBjAF0vwHNaAMloBRALIBhAPIA5WkQC25dgGc8ITlADaAdgAsAOmgAmABz7Y0I7oBs+k7F2wADK9cBdeOShwQlX3g0bmQMEHhVAAdAkEZFHTg4NxcvEFU0KABmeBDIbVMXNxB410NCgFZUkh1tEHI0MmwAfTNwgzKzQudrQ10ATmhobqsTNzMg8OTYTNspkAAhBpwAWjNaAGkGgHcGkC9a7DUENCbFEzajIZM+2ysjMzMTcsTp0asijPc3Gbn1o7RluITLRJAB7NCqbhoFB7WC1RhbEhNMAIABmF0M10yJksPV0P2ycB+VnGIE+U2JRQAagAJABiYgA6gAlWiMxiQxgkQj7fxoTicVRNTjnJxGEzQTJmbpGWx9fSPKzuaDlCZfaazdwgACSREkknoIOBsjQYGhe1S0UgoG4SEgaW4zBQtqaACtGCF4Fsrdo9CZDPpbJl9IlyoZg08+vt8Zi+roXLiwy5yvoBtHLuZcTZ7CYPB4AL75oA) |

---

## Core Capabilities

### 1. Terrain Viewsheds & RF Propagation
- **Real Elevation DEM:** Fetches AWS Open Data Mapzen Terrarium PNG tiles via CORS inside a dedicated Web Worker with an LRU tile cache and adaptive `z8–z10` polar viewsheds plus a hybrid **`z11` (~75 m)** 1D route strip sampler.
- **Myth vs. Reality:** Overlays flat-Earth brochure range circles against multi-radar terrain-masked coverage (`1×` emerald, `2×` cyan, `3+` amber) with exact area & percentage efficiency metrics.
- **Atmospheric & Diffraction Physics:** Standard `4/3`-Earth (`8,495 km`), Maritime Evaporation Ducting (`k = 2.0`, `12,742 km`), Monsoon Rain band attenuation (`VHF/S/C/X`), ITU-R P.526 Bullington knife-edge ridge diffraction, and ground-radar overhead Cone of Silence (`75°–82°`).
- **Aspect RCS & Doppler Clutter:** Fourth-root RCS scaling combined with $C^1$-smooth 3-zone aspect RCS (nose/beam/tail), VHF stealth resonance (`25×` on stealth jets), and overland `25 m/s` Pulse-Doppler ground-clutter notching.

### 2. Active 3D ENU Kill Chain & Multi-Axis Pincer Raids
- **3D Interceptor Kinematics:** `4.0 s` scan revisit with `2-of-3` firm track initiation, `12 s` Kalman coasting behind ridges, TEWA allocation, boost-coast drag ($\rho(h)=e^{-h/8500}$) with dual-pulse sustain, stratospheric lofting (`>35 km`), Pure 3D Proportional Navigation (`30 G` clamp), and analytic sub-step CPA.
- **Guidance Modes & NEZ:** Models ARH "Pitbull" handover vs. TVM/SARH `ballistic_lost` on illumination drop, high-G fighter maneuvering No-Escape Zone (NEZ) penalties, and Threat-Aware Keep-Out rings (`2.5 km` terminal blast/debris vs. `15–30 km` manned aircraft standoff).
- **1–4 Axis Coordinated Pincers:** Manual axis plotting or 1-tap **2-Axis 180°** / **3-Axis 120°** pincers with Time-on-Target (TOT) synchronization against the shared SAM battery pool, live 2D Terrain/LOS cross-section, and synchronized playback.

### 3. Electronic Warfare, EMCON Ambush, SEAD & IACCS C2
- **Standoff & Self-Protection Jamming:** Draggable Standoff Jammer (SOJ) with `35°` strobe wedge, DEM mountain-ridge shielding, strictly monotonic $S/J$ mainlobe (`±12°`) vs. sidelobe burn-through carved directly into polar viewsheds, plus manned-aircraft SPJ.
- **Skynet-Style EMCON & SEAD ARMs:** Per-SAM `emconMode: 'always_on' | 'ambush'` stays RF-silent outside `65%` engagement range when cued by EWR/AWACS, resists SEAD lock until pop-up, and executes `45 s` EMCON Blinks (`0.35×` ARM Pk) against TOT-synchronized `RudraM-II` class SEAD ARM escort waves.
- **Explicit IACCS C2 Survivability:** Deployable `IACCS C2 / Relay Nodes` (`280 km` multi-hop datalink graph) visualized as dashed indigo datalinks; mid-trial C2 suppression forces dependent SAMs back to autonomous organic operation.

### 4. Operations Research Workbench & Research Exports
- **Seeded Monte Carlo & Sensitivity Sweeps:** Mulberry32 deterministic PRNG (`100–1,000` trials), 95% Wilson score confidence intervals, common-mode failure caps, `8%` BDA error, 360° Threat-Axis Vulnerability Rose, Terrain Gap-Filler Site Optimizer, and Common Random Numbers (CRN) sensitivity sweeps across **Altitude (AGL)**, **Salvo Size**, and **Target RCS**.
- **Same-Seed A/B Diff & Exports:** Pin Baseline (A), modify defense/EW/C2, and run **Compare B (Same Seed)** for a 5-metric signed delta table; export tidy **CSV** (per-trial or sweep), reproducible **JSON** study bundles, **RFC 7946 GeoJSON** (QGIS-ready), **16:9 PNG Tactical Cards**, `#s=...` compressed share URLs, and a zero-backend **Local Scenario Library**.

<p align="center">
  <img src="docs/screenshots/workbench-sim-desktop.png" alt="Operations Research Workbench — Monte Carlo KPIs and Salvo Sensitivity Sweep" width="71%" />
  &nbsp;
  <img src="docs/screenshots/mobile-view.png" alt="Mobile Responsive 390x844 Layout" width="24%" />
</p>

---

## System Architecture

```text
src/
├── physics/          # 100% pure TypeScript math & OR engines (zero DOM / MapLibre imports, zero `any`)
│   ├── terrarium.ts          # Terrarium RGB decoding, bilinear sampling, hybrid z11 + base-zoom DEM
│   ├── radarMath.ts          # 4/3-Earth, ducting, aspect RCS, Doppler notch, Bullington diffraction
│   ├── ewMath.ts             # Monotonic S/J burn-through, DEM ridge shielding, SPJ & EMCON constants
│   ├── c2Network.ts          # Multi-hop IACCS C2 datalink connectivity graph & survivability
│   ├── viewshed.ts           # 360° polar raycasting, mainlobe jammer notch, multi-radar compositing
│   ├── intercept.ts          # Deterministic route LOS, IACCS remote cueing, Threat-Aware Keep-Out
│   ├── engagementEngine.ts   # 3D ENU kinematics, 2-of-3 tracking, Pure 3D PN, Pitbull vs TVM, NEZ
│   ├── monteCarlo.ts         # Seeded multi-axis TOT contention, SEAD ARMs, EMCON Blink, Wilson CI
│   ├── sensitivitySweep.ts   # CRN parametric sweeps (Altitude AGL / Salvo / RCS) & A/B delta calc
│   ├── vulnerabilityRose.ts  # 36-bearing 360° inbound corridor scanner
│   └── siteOptimizer.ts      # Terrain-aware ridge gap-filler candidate scorer
├── workers/          # Dedicated Web Worker + LRU Terrarium tile cache + per-channel requestId cancel
├── data/             # 14 radar/C2 presets, 6 threat profiles, 34-site defended target catalog, hotspots
├── map/              # MapLibre GL JS v6 layers (ESM named imports, preserveDrawingBuffer)
├── state/            # Pure immutable ScenarioStore reducers & active-axis selectors
├── ui/               # Responsive desktop drawer + 3-state mobile bottom sheet + lazy modals/exporters
└── utils/            # lz-string `#s=` URL codec, CSV/JSON/GeoJSON exporters, localStorage library
```

---

## Physics & OR Model Reference

| Subsystem | Model / Formula | Key Constants |
| :--- | :--- | :--- |
| **RF Refraction** | $\Delta h \approx d^2 / (2 R_{\text{eff}})$ | Standard $k = 4/3$ (`8,495 km`); Maritime Duct $k = 2.0$ (`12,742 km`) |
| **Ridge Diffraction** | ITU-R P.526 Bullington single knife-edge | $\lambda$: VHF `1.5 m`, S `0.10 m`, C `0.05 m`, X `0.03 m`; shadow cutoff $\nu > 2.5$ |
| **RCS & Clutter** | $R_{\text{eff}} = R_{\text{ref}} (\sigma(\theta,\text{band})/1.0)^{0.25}$ | 3-zone $C^1$ aspect RCS, VHF stealth resonance `25×`, overland MDV `25 m/s` |
| **3D Kill Chain** | $\rho(h)=e^{-h/8500}$, Pure 3D PN ($a_{\text{cmd}} \le 30g$) | `4.0 s` scan, `2-of-3` track init, `12 s` Kalman coast, `>35 km` loft |
| **EW / EMCON / C2** | Terrain-shielded $S/J$ + BFS C2 graph | Mainlobe `±12°` (`0.32–0.58×`), EMCON `≤65%` + `45 s` Blink, C2 `280 km` |
| **Monte Carlo OR** | Mulberry32 PRNG + 95% Wilson CI + CRN | `100–1,000` trials, `8%` BDA error, `1–4` TOT axes, `2.5 km` vs. `15–30 km` Keep-Out |

---

## Local Development & Verification

```bash
npm install
npm run dev          # Local dev server on http://localhost:5173
npm run typecheck    # Strict TypeScript (strict: true, noUncheckedIndexedAccess: true)
npm test             # 158 Vitest unit tests across 19 suites
npm run build        # Production static bundle (dist/)
npm run qa:live      # Headless Playwright end-to-end QA suite (desktop + 390×844 mobile)
```

To verify a local `/blindspot/` preview build with Playwright:
```bash
VITE_BASE_PATH=/blindspot/ npm run build
npx vite preview --port 4173 --host 127.0.0.1 --base /blindspot/
npm run qa:live -- http://127.0.0.1:4173/blindspot/
```

---

## Data Sources & Educational Disclaimer

- **Elevation DEM:** AWS Open Data Terrain Tiles (Mapzen Terrarium PNG format).
- **Basemap & Geocoding:** OpenFreeMap Dark, OpenStreetMap contributors, and Nominatim search.
- **Disclaimer:** BlindSpot is an unclassified, open-source educational physics and operations research model using nominal publicly discussed parameters and public terrain data. It is built for brochure-vs.-terrain intuition and quantitative methodology exploration—not for operational military use.
