# BlindSpot Workspace Rules (`AGENTS.md`)

These rules are non-negotiable for all milestones and contributors:

- **100% client-side static web app:** Zero backend, zero database, zero paid API keys.
- **Basemap:** OpenFreeMap Dark (`https://tiles.openfreemap.org/styles/dark`).
- **Elevation DEM:** AWS Open Data Terrarium PNG tiles (`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`) fetched with CORS enabled (`fetch` + `createImageBitmap`) inside a dedicated Web Worker.
- **MapLibre GL JS v6 (ESM-only):**
  - Use named imports only (no default import).
  - Configure the Vite worker via `setWorkerUrl` using `import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'`.
  - Preserve the drawing buffer for PNG export via `canvasContextAttributes: { preserveDrawingBuffer: true }`.
- **Web Worker concurrency:** All elevation decoding and 360-degree terrain raycasting must run in a dedicated Web Worker with `requestId` cancellation to prevent UI jank.
- **Physics & TypeScript discipline:** Pure physics modules under `src/physics/` with full Vitest unit test coverage. Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), zero `any` types across the codebase.
- **Mobile-responsive tactical UI:** Collapsible 3-state bottom sheet on mobile (`100dvh`, `env(safe-area-inset-*)`, >= 44px touch targets) and collapsible sidebar on desktop so the app is fully playable on iPhone touchscreens as well as desktop browsers.
- **Milestone verification gate:** After every milestone, run `npm run typecheck`, `npm test`, and `npm run build`, and verify the live app preview has zero console errors before pausing for user review.
