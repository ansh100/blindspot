#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:4173/blindspot/';
const OUT_DIR = path.resolve(process.cwd(), 'docs/screenshots');

function findFallbackChromiumExecutable() {
  const candidates = [];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'ms-playwright'));
  }
  candidates.push(path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright'));
  candidates.push(path.join(os.homedir(), '.cache', 'ms-playwright'));
  candidates.push(path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'));

  for (const root of candidates) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs
      .readdirSync(root)
      .filter((name) => name.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const dir of dirs) {
      for (const exe of [
        path.join(root, dir, 'chrome-win64', 'chrome.exe'),
        path.join(root, dir, 'chrome-win', 'chrome.exe'),
        path.join(root, dir, 'chrome-linux', 'chrome'),
        path.join(root, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      ]) {
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  return undefined;
}

async function launchBrowser() {
  const args = [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ];
  try {
    return await chromium.launch({ headless: true, args });
  } catch (err) {
    const exe = findFallbackChromiumExecutable();
    if (!exe) throw err;
    return await chromium.launch({ headless: true, executablePath: exe, args });
  }
}

async function waitForDemReady(page) {
  await page.waitForSelector('#map-container canvas', { timeout: 30_000 });
  await page.waitForFunction(
    () => {
      const txt = document.getElementById('viewshed-status')?.textContent || '';
      return txt.includes('DEM z') || txt.includes('DEM READY') || txt.includes('PARTIAL DEM');
    },
    { timeout: 35_000 },
  );
  await page.waitForTimeout(1400);
}

async function dismissToast(page) {
  const toastClose = page.locator('#toast-banner button[aria-label="Dismiss notification"]');
  if (await toastClose.isVisible().catch(() => false)) {
    await toastClose.click();
    await page.waitForTimeout(200);
  }
}

async function loadStarterAndGetHash(page, starterId) {
  await page.click('#open-library-btn');
  await page.waitForSelector('#library-modal:not([hidden])', { timeout: 10_000 });
  await page.click(`#library-load-${starterId}`);
  await page.waitForSelector('#library-modal[hidden]', { state: 'attached', timeout: 10_000 });
  await waitForDemReady(page);
  await page.click('#share-scenario-btn');
  await page.waitForFunction(
    () => window.location.hash.startsWith('#s=') && window.location.hash.length > 20,
    { timeout: 10_000 },
  );
  const hash = await page.evaluate(() => window.location.hash);
  await dismissToast(page);
  return hash;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await launchBrowser();

  try {
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await desktopCtx.newPage();
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await waitForDemReady(page);

    // Extract verified #s=... hashes for all 5 built-in Starter Studies
    const hashes = {};
    hashes['starter-ladakh-masking'] = await loadStarterAndGetHash(page, 'starter-ladakh-masking');
    hashes['starter-arabian-sea-emcon'] = await loadStarterAndGetHash(
      page,
      'starter-arabian-sea-emcon',
    );
    hashes['starter-eastern-europe-shield'] = await loadStarterAndGetHash(
      page,
      'starter-eastern-europe-shield',
    );
    hashes['starter-chabua-pincer'] = await loadStarterAndGetHash(page, 'starter-chabua-pincer');
    hashes['starter-india-strike-sargodha'] = await loadStarterAndGetHash(
      page,
      'starter-india-strike-sargodha',
    );

    // 1. Hero desktop screenshot (1440x900):
    //    India Strike on PAF Sargodha, Payloads = 6, Decoys = 2 (8s Stagger),
    //    Cinematic display mode, scrubbed mid-flight (~0.62) with active SAM trails & on-route bursts.
    await page.click('#desktop-tab-attack');
    await page.waitForSelector('#desktop-salvo-payloads-inc', { state: 'visible', timeout: 10_000 });
    await page.click('#desktop-salvo-spacing-staggered_8s');
    for (let i = 0; i < 5; i++) {
      await page.click('#desktop-salvo-payloads-inc');
    }
    for (let i = 0; i < 2; i++) {
      await page.click('#desktop-salvo-decoys-inc');
    }
    await page.waitForFunction(
      () => {
        const el = document.getElementById('desktop-salvo-telemetry');
        const txt = el?.textContent || '';
        return Boolean(el && !el.hidden && txt.includes('Intercepted') && txt.includes('SAMs Fired'));
      },
      { timeout: 25_000 },
    );

    // Cycle Full HUD -> Clean Map -> Cinematic
    await page.click('#map-display-btn');
    await page.click('#map-display-btn');
    await page.waitForFunction(
      () => document.getElementById('app')?.dataset?.mapDisplay === 'cinematic',
      { timeout: 5_000 },
    );

    // Scrub into active terminal engagement (~86%) so SAM trails, Pitbull arcs, on-route bursts & incoming payloads are all live
    await page.evaluate(() => {
      const slider = document.getElementById('desktop-attack-scrub-slider');
      if (slider instanceof HTMLInputElement) {
        slider.value = '860';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await dismissToast(page);
    await page.waitForTimeout(1000);
    await page.screenshot({
      path: path.join(OUT_DIR, 'hero-pincer-desktop.png'),
      type: 'png',
    });

    // Restore Full HUD before workbench screenshot
    await page.click('#map-display-btn');

    // 2. Operations Research Workbench screenshot (1440x900):
    //    Chabua 3-Tier IADS vs. Supersonic Pincer — Sim tab showing MC KPIs, Per-Axis breakdown & Salvo Sweep SVG
    await page.click('#open-library-btn');
    await page.waitForSelector('#library-modal:not([hidden])', { timeout: 10_000 });
    await page.click('#library-load-starter-chabua-pincer');
    await page.waitForSelector('#library-modal[hidden]', { state: 'attached', timeout: 10_000 });
    await waitForDemReady(page);
    await dismissToast(page);

    await page.click('#desktop-tab-simulate');
    await page.click('#desktop-sim-run-btn');
    await page.waitForSelector('#desktop-sim-penetration-banner', { timeout: 35_000 });
    await page.waitForFunction(
      () => {
        const b = document.getElementById('desktop-sim-run-btn');
        return b instanceof HTMLButtonElement && !b.disabled;
      },
      { timeout: 35_000 },
    );

    await page.click('#desktop-sweep-axis-salvo');
    await page.click('#desktop-sweep-run-btn');
    await page.waitForSelector('#desktop-sweep-svg', { state: 'visible', timeout: 35_000 });

    // Scroll desktop panel cleanly to show Monte Carlo Results + Per-Axis Breakdown + Salvo Sweep SVG
    await page.evaluate(() => {
      const panel = document.getElementById('desktop-panel-content');
      const sweepCard = document.getElementById('desktop-sweep-card');
      if (panel && sweepCard) {
        panel.scrollTop = Math.max(0, sweepCard.offsetTop - 360);
      }
    });
    await page.waitForTimeout(700);
    await page.screenshot({
      path: path.join(OUT_DIR, 'workbench-sim-desktop.png'),
      type: 'png',
    });
    await desktopCtx.close();

    // 3. Mobile screenshot (390x844): India Strike on PAF Sargodha with mobile sheet at half snap
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(`${TARGET_URL}${hashes['starter-india-strike-sargodha']}`, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });
    await waitForDemReady(mobilePage);
    await mobilePage.click('#sheet-handle'); // collapsed -> half
    await mobilePage.click('#mobile-tab-radars');
    await mobilePage.waitForTimeout(1000);
    await mobilePage.screenshot({
      path: path.join(OUT_DIR, 'mobile-view.png'),
      type: 'png',
    });
    await mobileCtx.close();

    console.log('CAPTURED_SCREENSHOTS_OK');
    console.log(JSON.stringify(hashes, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('Failed to capture screenshots:', err);
  process.exit(1);
});
