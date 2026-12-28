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
  return await page.evaluate(() => window.location.hash);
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

    // Extract verified #s=... hashes for all 3 built-in Starter Studies
    const hashes = {};
    hashes['starter-ladakh-masking'] = await loadStarterAndGetHash(page, 'starter-ladakh-masking');
    hashes['starter-arabian-sea-emcon'] = await loadStarterAndGetHash(
      page,
      'starter-arabian-sea-emcon',
    );
    hashes['starter-chabua-pincer'] = await loadStarterAndGetHash(page, 'starter-chabua-pincer');

    // Dismiss any active toast before capturing screenshots
    const toastClose = page.locator('#toast-banner button[aria-label="Dismiss notification"]');
    if (await toastClose.isVisible().catch(() => false)) {
      await toastClose.click();
    }
    await page.waitForTimeout(400);

    // 1. Hero desktop screenshot (1440x900): Chabua 3-Tier Pincer + 2D Profile open
    await page.click('#desktop-tab-attack');
    const drawerHidden = await page.locator('#profile-drawer').isHidden();
    if (drawerHidden) {
      await page.click('#desktop-attack-profile-btn');
    }
    await page.waitForSelector('#profile-drawer:not([hidden])', { timeout: 10_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({
      path: path.join(OUT_DIR, 'hero-pincer-desktop.png'),
      type: 'png',
    });

    // 2. Operations Research Workbench screenshot (1440x900): Sim tab with MC KPIs + Salvo Sweep SVG
    await page.click('#desktop-attack-profile-btn'); // hide profile drawer so map breathes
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

    // Scroll desktop panel cleanly to show Monte Carlo Results + Salvo Sensitivity Sweep SVG together
    await page.evaluate(() => {
      const panel = document.getElementById('desktop-panel-content');
      const sweepCard = document.getElementById('desktop-sweep-card');
      if (panel && sweepCard) {
        panel.scrollTop = Math.max(0, sweepCard.offsetTop - 340);
      }
    });
    await page.waitForTimeout(600);
    await page.screenshot({
      path: path.join(OUT_DIR, 'workbench-sim-desktop.png'),
      type: 'png',
    });
    await desktopCtx.close();

    // 3. Mobile screenshot (390x844): Chabua 3-Tier Pincer with mobile sheet at half snap
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(`${TARGET_URL}${hashes['starter-chabua-pincer']}`, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });
    await waitForDemReady(mobilePage);
    await mobilePage.click('#sheet-handle'); // collapsed -> half
    await mobilePage.click('#mobile-tab-attack');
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
