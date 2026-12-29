# BlindSpot — Terrain-Masked Radar Coverage & Air-Defense OR Workbench

[![Live App](https://img.shields.io/badge/Live%20Demo-ansh100.github.io%2Fblindspot-10b981?style=for-the-badge)](https://ansh100.github.io/blindspot/)
[![Version](https://img.shields.io/badge/Release-v2.1.0-06b6d4?style=for-the-badge)](#)
[![Zero Backend](https://img.shields.io/badge/100%25%20Client--Side-Zero%20Backend%20%7C%20Zero%20API%20Keys-8b5cf6?style=for-the-badge)](#)

**BlindSpot** is a 100% client-side, zero-backend radar terrain-masking simulator and air-defense operations research (OR) workbench built in strict TypeScript, Web Workers, and MapLibre GL JS. It replaces flat-Earth "brochure circles" with real AWS Terrarium DEM terrain raycasting, atmospheric RF propagation, live multi-payload 3D interceptor salvo playback, electronic warfare (EW), SEAD/EMCON dynamics, IACCS C2 datalink survivability, global faction-locked IADS across 11 theaters, and seeded Monte Carlo analysis—running at interactive speeds on both desktop and mobile Safari.

> **Launch Live App:** https://ansh100.github.io/blindspot/

![BlindSpot V2.1 — India Strike on PAF Sargodha in Cinematic Mode with Live Multi-Payload Salvo Playback](docs/screenshots/hero-pincer-desktop.png)

---

## Try Live Scenarios (1-Click `#s=...` Links)

Every link below loads a complete, self-contained scenario directly in your browser (also available inside the in-app **Library** modal):

| Starter Study | Theater & Scenario Highlights | Launch |
| :--- | :--- | :---: |
| **1. Ladakh Himalayan Masking** | Leh AFS (`INDIAN IADS`) defended by S-400 + Akash-NG against low-altitude terrain-hugging Cruise Missiles exploiting Indus Valley ridges. | [Open Live →](https://ansh100.github.io/blindspot/#s=N4IgbiBcCMA0IAsogDYEMAmaDWT4DtkAZTHBAAgAkBLAWzXQE819yBZNAZ22vwHMQ8AMZQA2gHZxAOgCsAFgBsAJlgBmOVOiqZq2NLmwADEaMBdeACMocEABcx0GcZBpBhzeZAAnMaJCc5Q0NBSSkFeRlxNQ1oSUMFWDglJ1gADnhXE2NVBWNnAGUAWkDDciIAUyRzPxwuBAB9fhDpGQBOaFaE9U1DbUS9GVgElzcTHLz4AEFsOsKAOQBxMsqQU08AByhQWyRIECEvAFdqTnL62hPOahRywRAAd03IUQlWqT7uuVTq8VSpVJUqlUUk6Pz+SkBwIBP2kymimiUawAvkigA) |
| **2. Chabua 3-Tier vs. Supersonic Pincer** | Chabua AFS (`INDIAN IADS`) defended by Kusha-M2 + Barak-8 + QRSAM + VHF EWR + IACCS C2 Node facing a 2-Axis 180° Supersonic Cruise pincer with Standoff Jammer (SOJ) & SEAD ARMs. | [Open Live →](https://ansh100.github.io/blindspot/#s=N4IgbiBcCMA0IAsogDYEMAmaDWT4DtkBhBNAIwFc0ACAZgFoAVASwFMAnasAZwDpqAyhQAOHbgHt8zAMbUACs3zSOIeNKgBtAJwBWXtGgB2HbABMh3gBYdh2rEOwADE6cBdeGShwQzL-FYA7ppwWpa8AGy0ABwOplG8OrqWlrDQjjqOztCmWeHOtDruINxoUKbwaAAemhogAIKVzNzUptQAFNBRjgANAJSqGtp6hpaOhlpmelq0tu5DVrTZ5abhEVqG4ZZzuvpGJuZWNrSuJ0UALpoZFaqO+oXw7DUg2BTcpAD6ALamqjuO4dkomYLIlTHFUrBaDlUs4QKUXPk8i4QABpV6kegAWVaJHIVBAcxAZDQ7Bw7yivz00FCUSBBx00B0KTg2WcQLhNxctCRsIAQiScPQotRcZRSoSAI7sEqfSm8f7hKJ2A7WQyOCYszKwcLXBGQnnwACKACUBHVMSLSGKCbBaoF2O8wAgAGZyxmGRnA3grFYs-VZdnw5yI4PwABqAAkAGLUACiAHVjdQACLMMjsCgAcxJSEJzDQ0mk3He0h+sD+OiinS9tEsplCEKyJg5eu5oZAAEk6kQiAIRa1Y2huGcOIQTvBhFBQGckJBiiIxJIZCWM01WKoQAFJ5BBqFeLQCsqtPvHAftmFDPW6fFoo4ouFtlS9l7VcdXABfd9AA) |
| **3. Arabian Sea Ducting & EMCON Ambush** | INS Kadamba Karwar (`INDIAN IADS`) under Maritime Ducting (`k = 2.0`), pitting Stealth Jets + SPJ + SEAD ARMs against EMCON Ambush SAMs cued by VHF EWR & IACCS C2. | [Open Live →](https://ansh100.github.io/blindspot/#s=N4IgbiBcCMA0IAsogDYEMAmaDWT4DtkBBAJzQCMBLNfAAgGUBTNWgEQFcBjAF0vwHNaAMloBRALIBhAPIA5WkQC25dgGc8ITlADaAdgAsAOmgAmABz7Y0I7oBs+k7F2wADK9cBdeOShwQlX3g0bmQMEHhVAAdAkEZFHTg4NxcvEFU0KABmeBDIbVMXNxB410NCgFZUkh1tEHI0MmwAfTNwgzKzQudrQ10ATmhobqsTNzMg8OTYTNspkAAhBpwAWjNaAGkGgHcGkC9a7DUENCbFEzajIZM+2ysjMzMTcsTp0asijPc3Gbn1o7RluITLRJAB7NCqbhoFB7WC1RhbEhNMAIABmF0M10yJksPV0P2ycB+VnGIE+U2JRQAagAJABiYgA6gAlWiMxiQxgkQj7fxoTicVRNTjnJxGEzQTJmbpGWx9fSPKzuaDlCZfaazdwgACSREkknoIOBsjQYGhe1S0UgoG4SEgaW4zBQtqaACtGCF4Fsrdo9CZDPpbJl9IlyoZg08+vt8Zi+roXLiwy5yvoBtHLuZcTZ7CYPB4AL75oA) |
| **4. India Strike on PAF Sargodha** | Reversed offensive strike from Adampur & Ambala AFS against PAF Mushaf Sargodha defended by faction-locked `PAKISTAN IADS` (`HQ-9BE + HQ-9/P + LY-80 + FM-90`). | [Open Live →](https://ansh100.github.io/blindspot/#s=N4IgbiBcCMA0IAsogM4BcBOBLA1gUwH0UBDDAcwHsATBYkeAO2QEkGqtiACAZU1z04UGnAAoBBAGI9SlGnXgBjKAG0A7AGYAdAE5Y66JoAcAVlgA2HbAAM16wF14AIyhwQWF-BJQATPGIAPFWUQMX8sFE5vTgAKMQBbR2IAG2IASnplNWNNK2NtMwAWPQNoK29tYwc1LUMzEyL9TWNDaHUzKtVvTTMzY3U9LqsC2rtRhxA0FWMbEHkrTWhK+AwgxABHbUc8ek6m6DNVMwGc4eM4OG8zG1K-ehsbNvv4AAkARQBabQAhAFFpcmotBAVXW2gADjsuqpjJ1+upBtp1H1YOdvKZDLdbA8rrYQG9PgB6EScADSWAwxAYdBBSQAnoYrJDNKorGZfPCclZOkc4AUbKpMU9HriADIATXeDM4AFkAK4oWgAM2BsGCiri2kZsF2BwK6gFHNZ2g0KJRplMszutmFMwk0s+VlEFCwDDQnAA4rLSFRgeMIZBQGgkJBULKwXgMCghFgFAQFBhZeFtvAAO7+zLQzTeAqXI6NYw5xYdLQVaFwRoM6CGVQdLo9ZGG4btOwAXxbQA) |
| **5. Eastern Europe Layered Shield** | Kyiv Metro (`NATO IADS`) protected by `Patriot PAC-3 + SAMP/T NG + NASAMS-3 + C2 Relay` against a 2-Axis Cruise Missile pincer from Bryansk & Kursk. | [Open Live →](https://ansh100.github.io/blindspot/#s=N4IgbiBcCMA0IAsogKYEMDOAXFAnAdgPooCuuA9gA4ojz7ICimOBABA2VSqwDJoCeeFABNWAZQQBLFABthtEAGMoAbQDM0AHQBWbbG0AGTQA49ANk0B2WAZs2AuvABGUOCEmv4aAB6qVIAEFvSQxWACZWAAoAaTIMAGsASloVdTUTXWhrbS0wgBY8sO1HdTDNLJz9I1MATgM1ErUjbTC1PKrNPMNoe17HECwAd1cw+CxVaANbEDRaIx74XD8QSjQsXElyLEJVxTVaJs7obTaOtRqw-Ng4aCbYMy856+uw2y74AAU1ja3WD4CAMIAWjUrGi-EkEBKIAwaAAtpRtvgAOYHIxmW7nDqGSxqZ7HWzGR52WxqMy2aZiAIAWQ+AHoACqsAByAHFWAARfDSahLaH4TDwjD7WCHbSWSx5B6GTphaDQIlwQz3YkU0XkuwgZkBKnUsQg1jUlDrcggaGSNCKRQYQiKMJozRkvIGJVGPLGMw1Z62Y6quxktVagIMgDyrABEQASrIBGb+pQoKAsEhIEpcCQQihCHCQhhJDIaPBBgnIKk1GUJWEzO0WppXi1irB1FozFW8l6co61E0zI1mq0a27ur0AL4joA) |

---

## Core Capabilities

### 1. Global Theaters, Reversed Strikes & Faction-Locked IADS
- **11 Global & Regional Theaters (54 Verified Sites):** Grouped across **Defending India** (`Ladakh / Leh`, `Arunachal / Chabua`, `Western / Ambala`, `Karwar Coast`, `Delhi NCR`), **India Striking Pakistan** (`PAF Sargodha`, `Nur Khan`, `Masroor / Karachi`, `Multan`), **India Striking China / Tibet** (`PLAAF Lhasa Gonggar`, `Hotan`, `Nyingchi`, `Ngari Gunsa`), and **Global Theaters** (`Taiwan Strait`, `Eastern Europe / Kyiv`, `Black Sea / Sevastopol`, `Persian Gulf / Al Udeid`).
- **22 SAM & Sensor Presets Across 5 Factions:** Operator-tagged arsenals for **India** (`S-400`, `Kusha-M1/M2/M3`, `Barak-8`, `Akash-NG`, `QRSAM`), **Pakistan** (`HQ-9BE`, `HQ-9/P`, `LY-80`, `FM-90`), **China / PLA** (`S-400`, `HQ-9B`, `HQ-22`, `HQ-16B`), **NATO** (`Patriot PAC-3`, `SAMP/T NG`, `NASAMS-3`), and **Russia** (`S-400`, `Pantsir-S1`), plus universal support assets (`VHF EWR`, `AWACS`, `IACCS C2`, `Custom`).
- **Strict Faction Lock + Sandbox Unlock:** Enforced in both UI pickers and store reducers (preventing cross-border arsenal mismatches across manual placement, re-enabling, Quick-Deploy templates, and Gap-Filler optimization), with a 1-tap **Sandbox Unlock** toggle and **22 contextual `?` info popovers** across all 4 tabs.

### 2. Terrain Viewsheds & RF Propagation
- **Real Elevation DEM:** Fetches AWS Open Data Mapzen Terrarium PNG tiles via CORS inside a dedicated Web Worker with an LRU tile cache and adaptive `z8–z10` polar viewsheds plus a hybrid **`z11` (~75 m)** 1D route strip sampler.
- **Myth vs. Reality:** Overlays flat-Earth brochure range circles against multi-radar terrain-masked coverage (`1×` emerald, `2×` cyan, `3+` amber) with exact area & percentage efficiency metrics.
- **Atmospheric & Diffraction Physics:** Standard `4/3`-Earth (`8,495 km`), Maritime Evaporation Ducting (`k = 2.0`, `12,742 km`), Monsoon Rain band attenuation (`VHF/S/C/X`), ITU-R P.526 Bullington knife-edge ridge diffraction, and ground-radar overhead Cone of Silence (`75°–82°`).
- **Aspect RCS & Doppler Clutter:** Fourth-root RCS scaling combined with $C^1$-smooth 3-zone aspect RCS (nose/beam/tail), VHF stealth resonance (`25×` on stealth jets), and overland `25 m/s` Pulse-Doppler ground-clutter notching.

### 3. Active 3D ENU Kill Chain & Live Multi-Payload Salvo Playback
- **3D Interceptor Kinematics:** `4.0 s` scan revisit with `2-of-3` firm track initiation, `12 s` Kalman coasting behind ridges, TEWA allocation, boost-coast drag ($\rho(h)=e^{-h/8500}$) with dual-pulse sustain, stratospheric lofting (`>35 km`), Pure 3D Proportional Navigation (`30 G` clamp), and continuous sub-step CPA.
- **Live Multi-Payload Salvo Playback:** Animate `1–12` real strike payloads + `0–4` decoys across `1–4` TOT-synchronized axes (`3s Wave` or `8s Stagger`) at `dt = 0.5 s` against the shared SAM pool with real ARH Pitbull channel release, chronological outer-to-inner tier fallback, Mulberry32 seeded `Pk` + common-mode failure, moving SAM trails & interceptor heads, on-route intercept bursts (`emerald` / `amber`), and aggregated `IMPACT ×N` leaker markers.
- **Clean Map & Cinematic HUD Modes:** Cycle `Full HUD` → `Clean Map` (hides all map/basemap text labels) → `Cinematic` (dims viewsheds & hides brochure clutter so multi-payload strikes and 3D SAM arcs pop cleanly).

### 4. Electronic Warfare, EMCON Ambush, SEAD & IACCS C2
- **Standoff & Self-Protection Jamming:** Draggable Standoff Jammer (SOJ) with `35°` strobe wedge, DEM mountain-ridge shielding, strictly monotonic $S/J$ mainlobe (`±12°`) vs. sidelobe burn-through carved directly into polar viewsheds, plus manned-aircraft SPJ.
- **Skynet-Style EMCON & SEAD ARMs:** Per-SAM `emconMode: 'always_on' | 'ambush'` stays RF-silent outside `65%` engagement range when cued by EWR/AWACS, resists SEAD lock until pop-up, and executes `45 s` EMCON Blinks (`0.35×` ARM Pk) against TOT-synchronized `RudraM-II` class SEAD ARM escort waves.
- **Explicit IACCS C2 Survivability:** Deployable `IACCS C2 / Relay Nodes` (`280 km` multi-hop datalink graph) visualized as dashed indigo datalinks; mid-trial C2 suppression forces dependent SAMs back to autonomous organic operation.

### 5. Operations Research Workbench & Research Exports
- **Seeded Monte Carlo & Sensitivity Sweeps:** Mulberry32 deterministic PRNG (`100–1,000` trials), 95% Wilson score confidence intervals, common-mode failure caps, `8%` BDA error, 360° Threat-Axis Vulnerability Rose, Terrain Gap-Filler Site Optimizer, and Common Random Numbers (CRN) sensitivity sweeps across **Altitude (AGL)**, **Salvo Size**, and **Target RCS**.
- **Same-Seed A/B Diff & Exports:** Pin Baseline (A), modify defense/EW/C2, and run **Compare B (Same Seed)** for a 5-metric signed delta table; export tidy **CSV** (per-trial or sweep), reproducible **JSON** study bundles, **RFC 7946 GeoJSON** (QGIS-ready), **16:9 PNG Tactical Cards**, `#s=...` compressed share URLs, and a zero-backend **Local Scenario Library**.

<p align="center">
  <img src="docs/screenshots/workbench-sim-desktop.png" alt="Operations Research Workbench — Monte Carlo KPIs and Salvo Sensitivity Sweep" width="71%" />
  &nbsp;
  <img src="docs/screenshots/mobile-view.png" alt="Mobile Responsive 390x844 Layout — PAF Sargodha Faction Lock" width="24%" />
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
│   ├── factions.ts           # Pure operator-faction eligibility & optimizer preset helpers
│   ├── viewshed.ts           # 360° polar raycasting, mainlobe jammer notch, multi-radar compositing
│   ├── intercept.ts          # Deterministic route LOS, IACCS remote cueing, Threat-Aware Keep-Out
│   ├── engagementEngine.ts   # 3D ENU kinematics, 2-of-3 tracking, Pure 3D PN, Pitbull vs TVM, NEZ
│   ├── salvoPlayback.ts      # Multi-payload TOT salvo engine (dt=0.5s, Pitbull release, seeded Pk)
│   ├── monteCarlo.ts         # Seeded multi-axis TOT contention, SEAD ARMs, EMCON Blink, Wilson CI
│   ├── sensitivitySweep.ts   # CRN parametric sweeps (Altitude AGL / Salvo / RCS) & A/B delta calc
│   ├── vulnerabilityRose.ts  # 36-bearing 360° inbound corridor scanner
│   └── siteOptimizer.ts      # Terrain-aware ridge gap-filler candidate scorer
├── workers/          # Dedicated Web Worker + LRU Terrarium tile cache + per-channel requestId cancel
├── data/             # 22 radar/C2 presets, 6 threat profiles, 54-site global catalog, 11 theaters, 9 IADS templates, 22 help topics
├── map/              # MapLibre GL JS v6 layers (ESM named imports, preserveDrawingBuffer, Clean/Cinematic modes)
├── state/            # Pure immutable ScenarioStore reducers, active-axis selectors & strict faction locking
├── ui/               # Responsive desktop drawer + 3-state mobile bottom sheet + `?` popovers + lazy modals/exporters
└── utils/            # lz-string `#s=` URL codec, CSV/JSON/GeoJSON exporters, localStorage library (5 Starter Studies)
```

---

## Physics & OR Model Reference

| Subsystem | Model / Formula | Key Constants |
| :--- | :--- | :--- |
| **RF Refraction** | $\Delta h \approx d^2 / (2 R_{\text{eff}})$ | Standard $k = 4/3$ (`8,495 km`); Maritime Duct $k = 2.0$ (`12,742 km`) |
| **Ridge Diffraction** | ITU-R P.526 Bullington single knife-edge | $\lambda$: VHF `1.5 m`, S `0.10 m`, C `0.05 m`, X `0.03 m`; shadow cutoff $\nu > 2.5$ |
| **RCS & Clutter** | $R_{\text{eff}} = R_{\text{ref}} (\sigma(\theta,\text{band})/1.0)^{0.25}$ | 3-zone $C^1$ aspect RCS, VHF stealth resonance `25×`, overland MDV `25 m/s` |
| **3D Kill Chain** | $\rho(h)=e^{-h/8500}$, Pure 3D PN ($a_{\text{cmd}} \le 30g$) | `4.0 s` scan, `2-of-3` track init, `12 s` Kalman coast, `>35 km` loft |
| **Salvo Playback** | `dt = 0.5 s` 3D PN + ARH Pitbull release + seeded `Pk` | `1–12` payloads + `0–4` decoys, `3s`/`8s` spacing, multi-tier fallback |
| **EW / EMCON / C2** | Terrain-shielded $S/J$ + BFS C2 graph | Mainlobe `±12°` (`0.32–0.58×`), EMCON `≤65%` + `45 s` Blink, C2 `280 km` |
| **Monte Carlo OR** | Mulberry32 PRNG + 95% Wilson CI + CRN | `100–1,000` trials, `8%` BDA error, `1–4` TOT axes, `2.5 km` vs. `15–30 km` Keep-Out |

---

## Local Development & Verification

```bash
npm install
npm run dev          # Local dev server on http://localhost:5173
npm run typecheck    # Strict TypeScript (strict: true, noUncheckedIndexedAccess: true)
npm test             # 173 Vitest unit tests across 21 suites
npm run build        # Production static bundle (dist/)
npm run qa:live      # 12-check headless Playwright QA suite (desktop + 390×844 mobile)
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
