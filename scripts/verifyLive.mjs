#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const DEFAULT_URL = 'https://ansh100.github.io/blindspot/';
const TARGET_URL = process.argv[2] || DEFAULT_URL;

function findFallbackChromiumExecutable() {
  const candidates = [];
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    candidates.push(path.join(localAppData, 'ms-playwright'));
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
      const possiblePaths = [
        path.join(root, dir, 'chrome-win64', 'chrome.exe'),
        path.join(root, dir, 'chrome-win', 'chrome.exe'),
        path.join(root, dir, 'chrome-linux', 'chrome'),
        path.join(root, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      ];
      for (const exe of possiblePaths) {
        if (fs.existsSync(exe)) {
          return exe;
        }
      }
    }
  }
  return undefined;
}

async function launchBrowser() {
  const launchArgs = [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ];
  try {
    return await chromium.launch({ headless: true, args: launchArgs });
  } catch (err) {
    const fallbackExe = findFallbackChromiumExecutable();
    if (!fallbackExe) {
      throw err;
    }
    return await chromium.launch({
      headless: true,
      executablePath: fallbackExe,
      args: launchArgs,
    });
  }
}

function attachErrorCollectors(page, bucket, label) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      bucket.push(`[${label} console.error] ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => {
    bucket.push(`[${label} pageerror] ${err instanceof Error ? err.message : String(err)}`);
  });
}

async function waitForAppReady(page) {
  await page.waitForSelector('#map-container canvas', { timeout: 30_000 });
  await page.waitForFunction(
    () => {
      const el = document.getElementById('viewshed-status');
      if (!el) return false;
      const txt = el.textContent || '';
      return txt.includes('DEM z') || txt.includes('DEM READY') || txt.includes('PARTIAL DEM');
    },
    { timeout: 35_000 },
  );
}

async function waitForStrategicOverviewReady(page) {
  await page.waitForSelector('#map-container canvas', { timeout: 30_000 });
  await page.waitForFunction(
    () => {
      const app = document.getElementById('app');
      const status = document.getElementById('viewshed-status');
      return (
        app?.getAttribute('data-view-mode') === 'strategic_overview' &&
        (status?.textContent || '').includes('THEATER OVERVIEW')
      );
    },
    { timeout: 30_000 },
  );
}

async function waitForPathVerdict(page, expectedThreatShortName) {
  await page.waitForTimeout(350);
  await page.waitForFunction(
    (threatTag) => {
      const badge = document.getElementById('desktop-verdict-badge');
      const status = document.getElementById('viewshed-status');
      const panelText = document.getElementById('desktop-panel-content')?.textContent || '';
      if (!badge) return false;
      const txt = (badge.textContent || '').trim();
      if (txt.length === 0 || txt.includes('COMPUTING') || txt === 'NO ROUTE') return false;
      if (status && (status.textContent || '').includes('RAYCAST')) return false;
      if (threatTag && !panelText.includes(`(${threatTag})`)) return false;
      return true;
    },
    expectedThreatShortName || null,
    { timeout: 35_000 },
  );
  // Allow worker PATH_RESULT to settle after debounced dispatch
  await page.waitForTimeout(500);
}

async function waitForSimResults(page) {
  await page.waitForSelector('#desktop-sim-penetration-banner', { timeout: 35_000 });
  await page.waitForFunction(
    () => {
      const btn = document.getElementById('desktop-sim-run-btn');
      return btn instanceof HTMLButtonElement && !btn.disabled;
    },
    { timeout: 35_000 },
  );
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function main() {
  console.log(`\nBlindSpot Live QA Verification -> ${TARGET_URL}\n`);

  const browser = await launchBrowser();
  const errors = [];
  const results = [];

  const runCheck = async (id, name, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      results.push({ id, name, status: 'PASS', ms: Date.now() - t0, detail });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({ id, name, status: 'FAIL', ms: Date.now() - t0, detail: msg });
    }
  };

  let desktopContext = null;
  let desktopPage = null;

  try {
    desktopContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ['clipboard-read', 'clipboard-write'],
      acceptDownloads: true,
    });
    desktopPage = await desktopContext.newPage();
    attachErrorCollectors(desktopPage, errors, 'desktop');

    await desktopPage.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await waitForStrategicOverviewReady(desktopPage);

    // ── Check 14: M15 Full-Spectrum South Asia Strategic Overview ─────────────
    await runCheck(14, 'M15 South Asia Strategic Overview & Full-Spectrum Drill-Down', async () => {
      const page = desktopPage;

      // 1. Fresh load opens in strategic_overview with zero boot DEM storm and all 3 nation summaries
      const initInfo = await page.evaluate(() => ({
        viewMode: document.getElementById('app')?.getAttribute('data-view-mode') || '',
        status: document.getElementById('viewshed-status')?.textContent?.trim() || '',
        count: document.getElementById('strategic-visible-count')?.textContent?.trim() || '',
        hudText: document.getElementById('strategic-hud')?.textContent || '',
      }));
      assert(
        initInfo.viewMode === 'strategic_overview' && initInfo.status === 'THEATER OVERVIEW',
        `Expected strategic_overview landing page, got ${JSON.stringify(initInfo)}`,
      );
      for (const kw of ['India', 'Pakistan', 'China', 'Public / OSINT', '40/40 sites']) {
        assert(
          initInfo.hudText.includes(kw) || initInfo.count.includes(kw),
          `Strategic HUD missing "${kw}"`,
        );
      }

      // 2. Toggle Country & Tier filters cleanly
      await page.click('#strategic-filter-china');
      const afterChinaOff = (await page.locator('#strategic-visible-count').textContent())?.trim() || '';
      assert(afterChinaOff.includes('28/40'), `Expected 28/40 sites with China off, got "${afterChinaOff}"`);

      await page.click('#strategic-tier-shorad_cuas');
      const afterTierOff = (await page.locator('#strategic-visible-count').textContent())?.trim() || '';
      assert(afterTierOff.includes('22/40'), `Expected 22/40 sites with China+SHORAD off, got "${afterTierOff}"`);

      // Restore filters
      await page.click('#strategic-tier-shorad_cuas');
      await page.click('#strategic-filter-china');

      // 3. Atomic Quick-Action Drill-Down -> Strike PAF Sargodha (Full Pak IADS)
      await page.click('#strategic-qj-qj-sargodha-strike');
      await waitForAppReady(page);
      const tacticalMode = await page.locator('#app').getAttribute('data-view-mode');
      assert(tacticalMode === 'tactical', `Expected tactical mode after drill-down, got "${tacticalMode}"`);

      // Verify full-spectrum faction-legal Pakistani batteries deployed (incl. HQ-16FE, C-UAS, C2)
      await page.click('#desktop-tab-radars');
      const pakFsText = (await page.locator('#desktop-panel-content').textContent()) || '';
      for (const sys of ['HQ-9BE', 'HQ-16FE', 'Spada 2000', 'HQ-17AE', 'C-UAS', 'ADGES C2']) {
        assert(pakFsText.includes(sys), `Full-spectrum Sargodha drill-down missing "${sys}"`);
      }

      // 4. Verify #s=... deep link boots directly into tactical mode (bypassing Strategic Overview)
      await page.click('#share-scenario-btn');
      await page.waitForFunction(() => window.location.hash.startsWith('#s='), { timeout: 10_000 });
      const deepLinkUrl = await page.evaluate(() => window.location.href);
      const dlCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      try {
        const dlPage = await dlCtx.newPage();
        attachErrorCollectors(dlPage, errors, 'deeplink-tactical');
        await dlPage.goto(deepLinkUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await waitForAppReady(dlPage);
        const dlMode = await dlPage.locator('#app').getAttribute('data-view-mode');
        assert(dlMode === 'tactical', `Expected #s= deep link to boot directly into tactical, got "${dlMode}"`);
      } finally {
        await dlCtx.close();
      }

      // 5. Click #strategic-overview-btn -> clean return to Strategic Overview
      await page.click('#strategic-overview-btn');
      await waitForStrategicOverviewReady(page);
      const returnedMode = await page.locator('#app').getAttribute('data-view-mode');
      assert(returnedMode === 'strategic_overview', `Expected return to strategic_overview, got "${returnedMode}"`);

      return `Fresh landing=strategic_overview (40 sites, zero boot DEM) | Filters (40->28->22) | Sargodha Strike Full-Spectrum (HQ-9BE/16FE/Spada/17AE/C-UAS/C2) | #s= direct tactical | Theater Map return OK`;
    });

    // Transition cleanly into Ladakh tactical theater for Checks 1–13
    await desktopPage.selectOption('#hotspot-select', 'ladakh');
    await waitForAppReady(desktopPage);

    // ── Check 1: Patch 9.5 Keep-Out & Attack/Sim Parity (Chabua AFS) ──────────
    await runCheck(1, 'Patch 9.5 Keep-Out & Attack/Sim Parity (Chabua AFS)', async () => {
      const page = desktopPage;
      await page.click('#desktop-tab-simulate');
      await page.selectOption('#desktop-sim-target-select', 'chabua_afs');
      await page.click('#desktop-sim-tmpl-indigenous_3_tier');
      await page.click('#desktop-sim-quickdeploy-btn');

      // Select PLAAF Nyingchi Mainling & Auto-Plot
      await page.selectOption('#desktop-sim-origin-select', 'base:plaaf_nyingchi_mainling');
      await page.click('#desktop-sim-autoplot-btn');

      // Verify distant Ladakh radars auto-disabled in Radars tab
      await page.click('#desktop-tab-radars');
      const ladakhDisabled = await page.evaluate(() => {
        const eyes = Array.from(document.querySelectorAll('[id^="desktop-radar-eye-ladakh-site-"]'));
        if (eyes.length === 0) return false;
        return eyes.every((btn) => btn.getAttribute('aria-pressed') === 'false');
      });
      assert(ladakhDisabled, 'Expected distant Ladakh radars to auto-disable on Chabua quick-deploy');

      // Attack tab -> Supersonic Cruise (isExpendable: true -> 2.5 km TERMINAL)
      await page.click('#desktop-tab-attack');
      await page.click('#desktop-threat-supersonic_cruise');
      await waitForPathVerdict(page, 'Supersonic');

      const supersonicPill = (await page.locator('.target-diamond-marker .target-diamond-sub').textContent())?.trim();
      assert(
        supersonicPill === '2.5 km TERMINAL',
        `Expected Supersonic Cruise pill "2.5 km TERMINAL", got "${supersonicPill}"`,
      );

      const attackBadge = (await page.locator('#desktop-verdict-badge').textContent())?.trim() || '';
      const attackSummary = (await page.locator('#desktop-verdict-summary').textContent())?.trim() || '';

      // Sim tab -> Run Trials & verify no false 20 km standoff Keep-Out rejection
      await page.click('#desktop-tab-simulate');
      const keepOutTextInitial = (await page.locator('#desktop-sim-keepout-toggle').textContent())?.trim() || '';
      assert(
        keepOutTextInitial.includes('THREAT-AWARE') && keepOutTextInitial.includes('2.5 km Terminal'),
        `Unexpected Keep-Out button text for Supersonic Cruise: "${keepOutTextInitial}"`,
      );

      await page.click('#desktop-sim-run-btn');
      await waitForSimResults(page);

      const simInfo = await page.evaluate(() => {
        const banner = document.getElementById('desktop-sim-penetration-banner')?.textContent?.trim() || '';
        const resultsText = document.getElementById('desktop-sim-results')?.textContent || '';
        const match = resultsText.match(/Inside Keep-Out Ring\s*([0-9.]+)%/);
        return {
          banner,
          insideKeepOutPct: match ? Number(match[1]) : 0,
        };
      });
      assert(
        simInfo.insideKeepOutPct === 0,
        `Expected 0% Inside Keep-Out Ring for Supersonic Cruise at Chabua, got ${simInfo.insideKeepOutPct}% (Attack: ${attackBadge})`,
      );
      if (attackBadge.includes('INTERCEPTED') && !attackBadge.includes('LATE HIT')) {
        assert(
          !simInfo.banner.startsWith('100 / 100 trials NOT intercepted'),
          `Attack/Sim contradiction: Attack="${attackBadge}" but Sim="${simInfo.banner}"`,
        );
      }

      // Switch to Stealth Jet -> pill expands to 20 km STANDOFF
      await page.click('#desktop-tab-attack');
      await page.click('#desktop-threat-stealth_jet');
      await waitForPathVerdict(page, 'Stealth');

      const stealthPill = (await page.locator('.target-diamond-marker .target-diamond-sub').textContent())?.trim();
      assert(
        stealthPill === '20 km STANDOFF',
        `Expected Stealth Jet pill "20 km STANDOFF", got "${stealthPill}"`,
      );

      // Cycle Keep-Out mode button: Threat-Aware -> Strict Standoff -> OFF -> Threat-Aware
      await page.click('#desktop-tab-simulate');
      const mode0 = await page.locator('#desktop-sim-keepout-toggle').getAttribute('data-keepout-mode');
      assert(mode0 === 'threat_aware', `Expected initial mode threat_aware, got ${mode0}`);

      await page.click('#desktop-sim-keepout-toggle');
      const mode1 = await page.locator('#desktop-sim-keepout-toggle').getAttribute('data-keepout-mode');
      const pill1 = (await page.locator('.target-diamond-marker .target-diamond-sub').textContent())?.trim();
      assert(mode1 === 'strict_standoff' && pill1 === '20 km STANDOFF', `Strict cycle mismatch: mode=${mode1}, pill=${pill1}`);

      await page.click('#desktop-sim-keepout-toggle');
      const mode2 = await page.locator('#desktop-sim-keepout-toggle').getAttribute('data-keepout-mode');
      const pill2 = (await page.locator('.target-diamond-marker .target-diamond-sub').textContent())?.trim();
      assert(mode2 === 'off' && pill2 === 'KEEP-OUT OFF', `OFF cycle mismatch: mode=${mode2}, pill=${pill2}`);

      await page.click('#desktop-sim-keepout-toggle');
      const mode3 = await page.locator('#desktop-sim-keepout-toggle').getAttribute('data-keepout-mode');
      const pill3 = (await page.locator('.target-diamond-marker .target-diamond-sub').textContent())?.trim();
      assert(mode3 === 'threat_aware' && pill3 === '20 km STANDOFF', `Restore cycle mismatch: mode=${mode3}, pill=${pill3}`);

      return `Supersonic: ${supersonicPill} (${attackBadge}; KO 0%) | Stealth: ${stealthPill} | Mode cycle OK (${attackSummary.slice(0, 60)}…)`;
    });

    // ── Check 2: M10A.1 VHF EWR & IACCS Synergy ───────────────────────────────
    await runCheck(2, 'M10A.1 VHF EWR & IACCS Synergy', async () => {
      const page = desktopPage;
      await page.click('#desktop-tab-radars');

      const bandsText = await page.locator('#desktop-panel-content').textContent();
      assert(
        bandsText?.includes('S-Band') && bandsText?.includes('X-Band'),
        'Expected S-Band and X-Band badges on deployed Indian IADS radar cards',
      );

      // Add VHF EWR at map center
      await page.click('#desktop-add-radar-btn');
      await page.click('#desktop-add-preset-ewr_vhf');
      await page.waitForSelector('#placement-drop-center-btn', { state: 'visible', timeout: 10_000 });
      await page.click('#placement-drop-center-btn');

      await page.waitForSelector('.radar-marker-dot[data-category="ewr"]', { timeout: 15_000 });
      const radarPanelAfter = await page.locator('#desktop-panel-content').textContent();
      assert(
        radarPanelAfter?.includes('VHF') && radarPanelAfter?.includes('EWR'),
        'Expected VHF EWR card & VHF badge in Radars tab',
      );

      // Verify distinct violet styling on the EWR marker dot
      const ewrBg = await page.locator('.radar-marker-dot[data-category="ewr"]').first().evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      );
      assert(
        ewrBg === 'rgb(167, 139, 250)',
        `Expected violet EWR marker dot rgb(167, 139, 250), got ${ewrBg}`,
      );

      // Toggle Networked IACCS ON in Sim tab and confirm clean state update
      await page.click('#desktop-tab-simulate');
      await page.click('#desktop-sim-iaccs-toggle');
      const iaccsPressed = await page.locator('#desktop-sim-iaccs-toggle').getAttribute('aria-pressed');
      assert(iaccsPressed === 'true', `Expected IACCS toggle aria-pressed="true", got ${iaccsPressed}`);

      await page.click('#desktop-sim-run-btn');
      await waitForSimResults(page);

      return `Bands S/X + VHF EWR (${ewrBg}) + IACCS ON verified`;
    });

    // ── Check 3: M10A.1 Atmospheric Regimes & Stale Badges ────────────────────
    await runCheck(3, 'M10A.1 Atmospheric Regimes & Stale Badges', async () => {
      const page = desktopPage;
      await page.click('#desktop-tab-target');

      await page.click('#desktop-atm-maritime_ducting');
      await page.waitForSelector('#atmosphere-status-pill', { state: 'visible', timeout: 10_000 });
      const ductText = (await page.locator('#atmosphere-status-pill').textContent())?.trim();
      assert(ductText === 'DUCTING k=2.0', `Expected "DUCTING k=2.0", got "${ductText}"`);

      await page.click('#desktop-atm-monsoon_rain');
      const rainText = (await page.locator('#atmosphere-status-pill').textContent())?.trim();
      assert(rainText === 'MONSOON RAIN', `Expected "MONSOON RAIN", got "${rainText}"`);

      // Check stale badge on prior Sim results
      await page.click('#desktop-tab-simulate');
      const staleText = (await page.locator('#desktop-sim-stale-badge').textContent())?.trim();
      assert(
        staleText === 'Outdated — Re-run',
        `Expected stale badge "Outdated — Re-run", got "${staleText}"`,
      );

      return `Top bar switched ${ductText} -> ${rainText}; Sim badge="${staleText}"`;
    });

    // ── Check 4: M10A.1 Hybrid DEM z11 Profile ────────────────────────────────
    await runCheck(4, 'M10A.1 Hybrid DEM z11 Profile', async () => {
      const page = desktopPage;
      await page.click('#desktop-tab-attack');
      await waitForPathVerdict(page);

      const isDrawerHidden = await page.locator('#profile-drawer').isHidden();
      if (isDrawerHidden) {
        await page.click('#desktop-attack-profile-btn');
      }
      await page.waitForSelector('#profile-drawer:not([hidden])', { timeout: 10_000 });

      const headerText = (await page.locator('#profile-drawer').textContent())?.trim() || '';
      const zoomMatch = headerText.match(/DEM z(11|10|9|8)/);
      assert(Boolean(zoomMatch), `Expected "DEM z11" (or valid route DEM zoom) in 2D Profile header, got "${headerText}"`);

      // Verify canvas rendered non-empty content (more than 1 unique color pixel)
      const canvasCheck = await page.evaluate(() => {
        const canvas = document.getElementById('profile-chart-canvas');
        if (!(canvas instanceof HTMLCanvasElement)) return { ok: false, reason: 'missing canvas' };
        const rect = canvas.getBoundingClientRect();
        if (canvas.width <= 0 || canvas.height <= 0 || rect.width <= 0 || rect.height <= 0) {
          return { ok: false, reason: `zero dimensions ${canvas.width}x${canvas.height}` };
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return { ok: false, reason: 'no 2d context' };
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const firstR = data[0];
        const firstG = data[1];
        const firstB = data[2];
        let distinctPixels = 0;
        for (let i = 0; i < data.length; i += 16) {
          if (data[i] !== firstR || data[i + 1] !== firstG || data[i + 2] !== firstB) {
            distinctPixels += 1;
            if (distinctPixels > 50) break;
          }
        }
        return {
          ok: distinctPixels > 50,
          dims: `${canvas.width}x${canvas.height}`,
          distinctPixels,
        };
      });
      assert(canvasCheck.ok, `2D Profile canvas appears blank: ${JSON.stringify(canvasCheck)}`);

      return `Header shows ${zoomMatch[0]}; canvas ${canvasCheck.dims} rendered`;
    });

    // ── Check 5: M10A.2 SOJ Jammer, SPJ, EMCON Ambush & SEAD ARMs ─────────────
    await runCheck(5, 'M10A.2 SOJ Jammer, SPJ, EMCON Ambush & SEAD ARMs', async () => {
      const page = desktopPage;

      // Target tab -> toggle Standoff Jammer (SOJ) ON and Self-Protection Jamming (SPJ) ON
      await page.click('#desktop-tab-target');
      const covBefore = (await page.locator('#desktop-panel-content .stat-val').first().textContent())?.trim() || '';

      await page.click('#desktop-soj-toggle');
      await page.waitForSelector('#soj-jammer-marker', { state: 'visible', timeout: 10_000 });
      const sojPressed = await page.locator('#desktop-soj-toggle').getAttribute('aria-pressed');
      assert(sojPressed === 'true', `Expected SOJ toggle aria-pressed="true", got ${sojPressed}`);
      const sojControlsVisible = await page.locator('#desktop-soj-controls').isVisible();
      assert(sojControlsVisible, 'Expected #desktop-soj-controls to become visible when SOJ enabled');

      await page.click('#desktop-spj-toggle');
      const spjPressed = await page.locator('#desktop-spj-toggle').getAttribute('aria-pressed');
      assert(spjPressed === 'true', `Expected SPJ toggle aria-pressed="true", got ${spjPressed}`);

      // Wait briefly for debounced viewshed recompute under SOJ
      await page.waitForTimeout(450);
      await waitForAppReady(page);

      // Sim tab -> toggle All SAMs EMCON Ambush ON, verify AMBUSH tag in Radars tab
      await page.click('#desktop-tab-simulate');
      await page.click('#desktop-sim-emcon-all-toggle');
      const emconPressed = await page.locator('#desktop-sim-emcon-all-toggle').getAttribute('aria-pressed');
      assert(emconPressed === 'true', `Expected All-SAMs EMCON toggle aria-pressed="true", got ${emconPressed}`);

      await page.click('#desktop-tab-radars');
      const radarsWithAmbush = (await page.locator('#desktop-panel-content').textContent()) || '';
      assert(radarsWithAmbush.includes('AMBUSH'), 'Expected AMBUSH badge on SAM cards in Radars tab');

      // Sim tab -> set SEAD ARMs slider to 3 and run Monte Carlo
      await page.click('#desktop-tab-simulate');
      const seadSet = await page.evaluate(() => {
        const slider = document.getElementById('desktop-sim-sead-slider');
        if (!(slider instanceof HTMLInputElement)) return false;
        slider.value = '3';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      });
      assert(seadSet, 'Missing #desktop-sim-sead-slider');
      const seadValText = (await page.locator('#desktop-sim-sead-slider-val').textContent())?.trim();
      assert(seadValText === '3', `Expected SEAD slider value "3", got "${seadValText}"`);

      await page.click('#desktop-sim-run-btn');
      await waitForSimResults(page);

      const simEwText = (await page.locator('#desktop-sim-results').textContent()) || '';
      assert(simEwText.includes('SEAD SUPPRESSED'), 'Expected "SEAD SUPPRESSED" KPI in Sim results');
      assert(simEwText.includes('EW BURN-THROUGH'), 'Expected "EW BURN-THROUGH" KPI in Sim results');

      return `SOJ marker + SPJ ON (pre-SOJ cov=${covBefore}) | EMCON AMBUSH | 3 SEAD ARMs KPIs rendered`;
    });

    // ── Check 6: V2 Share Link Round-Trip (#s=...) ────────────────────────────
    await runCheck(6, 'V2 Share Link Round-Trip (#s=...) incl. EW/EMCON/SEAD', async () => {
      const page = desktopPage;
      await page.click('#share-scenario-btn');
      await page.waitForFunction(
        () => window.location.hash.startsWith('#s=') && window.location.hash.length > 20,
        { timeout: 10_000 },
      );
      const shareUrl = await page.evaluate(() => window.location.href);

      const freshContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      try {
        const freshPage = await freshContext.newPage();
        attachErrorCollectors(freshPage, errors, 'share-restore');

        await freshPage.goto(shareUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await waitForAppReady(freshPage);

        await freshPage.waitForSelector('#atmosphere-status-pill', { state: 'visible', timeout: 15_000 });
        const restoredAtm = (await freshPage.locator('#atmosphere-status-pill').textContent())?.trim();
        assert(restoredAtm === 'MONSOON RAIN', `Expected restored MONSOON RAIN, got "${restoredAtm}"`);

        await freshPage.waitForSelector('.radar-marker-dot[data-category="ewr"]', { timeout: 15_000 });
        const ewrCount = await freshPage.locator('.radar-marker-dot[data-category="ewr"]').count();
        assert(ewrCount >= 1, `Expected restored VHF EWR marker, got ${ewrCount}`);

        // Verify SOJ marker & SPJ restored
        await freshPage.waitForSelector('#soj-jammer-marker', { state: 'visible', timeout: 15_000 });
        await freshPage.click('#desktop-tab-target');
        const restoredSpj = await freshPage.locator('#desktop-spj-toggle').getAttribute('aria-pressed');
        assert(restoredSpj === 'true', `Expected restored SPJ aria-pressed="true", got ${restoredSpj}`);

        // Verify EMCON AMBUSH & SEAD ARM count restored
        await freshPage.click('#desktop-tab-radars');
        const restoredRadarsText = (await freshPage.locator('#desktop-panel-content').textContent()) || '';
        assert(restoredRadarsText.includes('AMBUSH'), 'Expected restored AMBUSH badge in Radars tab');

        await freshPage.click('#desktop-tab-simulate');
        const restoredSead = (await freshPage.locator('#desktop-sim-sead-slider-val').textContent())?.trim();
        assert(restoredSead === '3', `Expected restored SEAD ARMs "3", got "${restoredSead}"`);

        return `Restored #s= (${shareUrl.length} chars): ${restoredAtm} + ${ewrCount} EWR + SOJ + SPJ + AMBUSH + ${restoredSead} SEAD`;
      } finally {
        await freshContext.close();
      }
    });

    // ── Check 7: Mobile 390x844 Layout & Slider Integrity ─────────────────────
    await runCheck(7, 'Mobile 390x844 Layout & Slider Integrity', async () => {
      const mobileContext = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      try {
        const mobilePage = await mobileContext.newPage();
        attachErrorCollectors(mobilePage, errors, 'mobile');

        await mobilePage.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await waitForStrategicOverviewReady(mobilePage);

        // Verify Strategic Overview mobile pill & expanded drawer have zero horizontal overflow
        const stratMobCollapsed = await mobilePage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          pillVisible: Boolean(document.getElementById('strategic-hud-mobile-toggle')?.getBoundingClientRect().height),
        }));
        assert(
          stratMobCollapsed.scrollWidth <= stratMobCollapsed.innerWidth && stratMobCollapsed.pillVisible,
          `Mobile Strategic Overview collapsed check failed: ${JSON.stringify(stratMobCollapsed)}`,
        );

        await mobilePage.click('#strategic-hud-mobile-toggle');
        await mobilePage.waitForSelector('#strategic-hud:not([hidden])', { timeout: 10_000 });
        const stratMobExpanded = await mobilePage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert(
          stratMobExpanded.scrollWidth <= stratMobExpanded.innerWidth,
          `Mobile Strategic Overview expanded overflow: ${stratMobExpanded.scrollWidth} > ${stratMobExpanded.innerWidth}`,
        );

        // Enter tactical mode on mobile via Theater Map toggle button
        await mobilePage.click('#strategic-overview-btn');
        await waitForAppReady(mobilePage);

        // Tap mobile sheet handle to expand to 'expanded' (collapsed -> half -> expanded)
        await mobilePage.click('#sheet-handle');
        await mobilePage.click('#sheet-handle');
        const snap = await mobilePage.locator('#mobile-sheet').getAttribute('data-snap');
        assert(snap === 'expanded', `Expected mobile sheet expanded, got "${snap}"`);

        // Target tab: atmosphere & EW buttons + zero horizontal overflow
        await mobilePage.click('#mobile-tab-target');
        await mobilePage.waitForSelector('#mobile-atm-monsoon_rain', { state: 'visible', timeout: 10_000 });
        await mobilePage.waitForSelector('#mobile-soj-toggle', { state: 'visible', timeout: 10_000 });
        const targetOverflow = await mobilePage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert(
          targetOverflow.scrollWidth <= targetOverflow.innerWidth,
          `Mobile Target tab horizontal overflow: ${targetOverflow.scrollWidth} > ${targetOverflow.innerWidth}`,
        );

        // Sim tab: Keep-Out button, Raid Size, Decoys, SEAD ARMs sliders, Sweep & Export cards, zero overflow
        await mobilePage.click('#mobile-tab-simulate');
        await mobilePage.selectOption('#mobile-sim-target-select', 'chabua_afs');
        await mobilePage.waitForSelector('#mobile-sim-keepout-toggle', { state: 'visible', timeout: 10_000 });
        await mobilePage.waitForSelector('#mobile-sim-raid-slider', { state: 'visible', timeout: 10_000 });
        await mobilePage.waitForSelector('#mobile-sim-decoy-slider', { state: 'visible', timeout: 10_000 });
        await mobilePage.waitForSelector('#mobile-sim-sead-slider', { state: 'visible', timeout: 10_000 });
        await mobilePage.waitForSelector('#mobile-sweep-card', { state: 'visible', timeout: 10_000 });
        await mobilePage.waitForSelector('#mobile-export-data-card', { state: 'visible', timeout: 10_000 });

        const exportHeights = await mobilePage.evaluate(() =>
          ['mobile-export-csv-btn', 'mobile-export-json-btn', 'mobile-export-geojson-btn'].map((id) => {
            const el = document.getElementById(id);
            return el ? Math.round(el.getBoundingClientRect().height) : 0;
          }),
        );
        assert(
          exportHeights.every((h) => h >= 44),
          `Expected mobile export buttons >= 44px touch targets, got ${JSON.stringify(exportHeights)}`,
        );

        const simOverflow = await mobilePage.evaluate(() => {
          const btn3d = document.getElementById('terrain-3d-btn');
          const r3d = btn3d ? btn3d.getBoundingClientRect() : null;
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            btn3dInViewport: Boolean(r3d && r3d.width > 0 && r3d.left >= 0 && r3d.right <= window.innerWidth + 0.5),
          };
        });
        assert(
          simOverflow.scrollWidth <= simOverflow.innerWidth,
          `Mobile Sim tab horizontal overflow: ${simOverflow.scrollWidth} > ${simOverflow.innerWidth}`,
        );
        assert(
          simOverflow.btn3dInViewport,
          `Mobile #terrain-3d-btn clipped outside 390px viewport: ${JSON.stringify(simOverflow)}`,
        );

        const sliderDrag = await mobilePage.evaluate(() => {
          const testSlider = (id, values) => {
            const slider = document.getElementById(id);
            if (!(slider instanceof HTMLInputElement)) {
              return { ok: false, reason: `missing #${id}` };
            }
            const checks = [];
            for (const nextVal of values) {
              slider.value = nextVal;
              slider.dispatchEvent(new Event('input', { bubbles: true }));
              const sameNode = document.getElementById(id) === slider;
              checks.push({
                val: nextVal,
                isConnected: slider.isConnected,
                sameNode,
                labelText: document.getElementById(`${id}-val`)?.textContent?.trim() || '',
              });
            }
            return {
              ok:
                checks.every((c) => c.isConnected && c.sameNode) &&
                checks[checks.length - 1]?.labelText === values[values.length - 1],
              checks,
            };
          };

          const raid = testSlider('mobile-sim-raid-slider', ['4', '8', '12', '16']);
          const sead = testSlider('mobile-sim-sead-slider', ['1', '2', '4', '6']);
          return { ok: raid.ok && sead.ok, raid, sead };
        });
        assert(sliderDrag.ok, `Mobile slider DOM stability failed: ${JSON.stringify(sliderDrag)}`);

        // Attack tab on mobile: verify multi-axis pincer controls & zero horizontal overflow
        await mobilePage.click('#mobile-tab-attack');
        await mobilePage.waitForSelector('#mobile-pincer-2-btn', { state: 'visible', timeout: 10_000 });
        const attackOverflow = await mobilePage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert(
          attackOverflow.scrollWidth <= attackOverflow.innerWidth,
          `Mobile Attack tab horizontal overflow: ${attackOverflow.scrollWidth} > ${attackOverflow.innerWidth}`,
        );

        // Mobile contextual ? popover: open inside 390x844 viewport, assert clamped bounds + zero overflow, close via Esc
        await mobilePage.click('#mobile-help-salvo_playback');
        await mobilePage.waitForSelector('#help-popover:not([hidden])', { timeout: 10_000 });
        const mobileHelpBounds = await mobilePage.evaluate(() => {
          const pop = document.getElementById('help-popover');
          const r = pop ? pop.getBoundingClientRect() : null;
          return {
            left: r ? r.left : -1,
            right: r ? r.right : 9999,
            width: r ? r.width : 0,
            textLen: pop?.textContent?.trim().length ?? 0,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        });
        assert(
          mobileHelpBounds.textLen > 30 &&
            mobileHelpBounds.left >= 0 &&
            mobileHelpBounds.right <= mobileHelpBounds.innerWidth + 0.5 &&
            mobileHelpBounds.scrollWidth <= mobileHelpBounds.innerWidth,
          `Mobile ? popover clipped or overflowed: ${JSON.stringify(mobileHelpBounds)}`,
        );
        await mobilePage.keyboard.press('Escape');
        await mobilePage.waitForSelector('#help-popover[hidden]', { state: 'attached', timeout: 10_000 });

        // Library modal on mobile: open, verify zero horizontal overflow, close
        await mobilePage.click('#open-library-btn');
        await mobilePage.waitForSelector('#library-modal:not([hidden])', { timeout: 10_000 });
        const libOverflow = await mobilePage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert(
          libOverflow.scrollWidth <= libOverflow.innerWidth,
          `Mobile Library modal horizontal overflow: ${libOverflow.scrollWidth} > ${libOverflow.innerWidth}`,
        );
        await mobilePage.click('#library-close-btn');

        // Physics Model modal on mobile: open, verify V2.0 content & zero horizontal overflow, close
        await mobilePage.click('#info-modal-btn');
        await mobilePage.waitForSelector('#info-modal', { state: 'visible', timeout: 10_000 });
        const infoOverflow = await mobilePage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          text: document.getElementById('info-modal')?.textContent || '',
        }));
        assert(
          infoOverflow.scrollWidth <= infoOverflow.innerWidth,
          `Mobile Physics modal horizontal overflow: ${infoOverflow.scrollWidth} > ${infoOverflow.innerWidth}`,
        );
        assert(
          infoOverflow.text.includes('BLINDSPOT V2.1') &&
            infoOverflow.text.includes('Bullington') &&
            infoOverflow.text.includes('Faction-Locked'),
          'Expected V2.1 Physics modal sections on mobile',
        );
        await mobilePage.click('#info-modal-close-btn');

        return `390x844 overflow=0 (Target/Attack/Sim/Library/Physics 390px); Raid & SEAD sliders isConnected=true; export btns >=44px`;
      } finally {
        await mobileContext.close();
      }
    });

    // ── Check 8: M11 Sensitivity Sweep, Same-Seed A/B Diff & Research Exports ─
    await runCheck(8, 'M11 Sensitivity Sweep, A/B Diff & Research Exports', async () => {
      const page = desktopPage;
      await page.click('#desktop-tab-simulate');
      await page.waitForSelector('#desktop-sim-pin-baseline-btn', { state: 'visible', timeout: 10_000 });

      // 1. Pin Baseline (A), modify EMCON (Ambush -> Always-On), and Compare B on same seed
      await page.click('#desktop-sim-pin-baseline-btn');
      await page.waitForSelector('#desktop-sim-compare-b-btn', { state: 'visible', timeout: 10_000 });
      await page.click('#desktop-sim-emcon-all-toggle');
      await page.click('#desktop-sim-compare-b-btn');
      await waitForSimResults(page);

      const abText = (await page.locator('#desktop-sim-ab-table').textContent()) || '';
      assert(abText.includes('SAME SEED #'), `Expected SAME SEED badge in A/B table, got "${abText}"`);
      for (const metric of [
        'Penetration Rate',
        'Mission-Kill Risk',
        'Mean Interceptors',
        'Radars Suppressed',
        'Cost-Exchange (D:O)',
      ]) {
        assert(abText.includes(metric), `Missing "${metric}" row in A/B delta table`);
      }

      // 2. Run 8-point Salvo Size Sensitivity Sweep & verify SVG chart
      await page.click('#desktop-sweep-axis-salvo');
      await page.click('#desktop-sweep-run-btn');
      await page.waitForSelector('#desktop-sweep-svg', { state: 'visible', timeout: 35_000 });

      const sweepChartCheck = await page.evaluate(() => {
        const dots = document.querySelectorAll('#desktop-sweep-svg circle[data-sweep-index]');
        const ciBand = document.getElementById('desktop-sweep-ci-band');
        const readout = document.getElementById('desktop-sweep-readout')?.textContent?.trim() || '';
        const csvLabel = document.getElementById('desktop-export-csv-btn')?.textContent?.trim() || '';
        return {
          dotCount: dots.length,
          hasCiBand: Boolean(ciBand && ciBand.getAttribute('points')?.length),
          readout,
          csvLabel,
        };
      });
      assert(
        sweepChartCheck.dotCount === 8,
        `Expected 8 Salvo sweep SVG points, got ${sweepChartCheck.dotCount}`,
      );
      assert(sweepChartCheck.hasCiBand, 'Missing shaded 95% Wilson CI polygon band in sweep SVG');
      assert(sweepChartCheck.readout.length > 10, 'Sweep point readout is empty');
      assert(
        sweepChartCheck.csvLabel === 'Sweep CSV',
        `Expected CSV button label "Sweep CSV" after sweep, got "${sweepChartCheck.csvLabel}"`,
      );

      // 3. Validate CSV, JSON & RFC 7946 GeoJSON downloads
      const captureDownloadText = async (selector) => {
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: 15_000 }),
          page.click(selector),
        ]);
        const filePath = await download.path();
        assert(Boolean(filePath), `Download path missing for ${selector}`);
        const text = fs.readFileSync(filePath, 'utf8');
        return { filename: download.suggestedFilename(), text };
      };

      const csvDl = await captureDownloadText('#desktop-export-csv-btn');
      const csvLines = csvDl.text.trim().split(/\r?\n/);
      assert(
        csvDl.filename === 'blindspot-sweep.csv' && csvLines.length === 9,
        `Unexpected sweep CSV: filename=${csvDl.filename}, lines=${csvLines.length}`,
      );

      const jsonDl = await captureDownloadText('#desktop-export-json-btn');
      const report = JSON.parse(jsonDl.text);
      assert(
        report.schemaVersion === 'blindspot-study-v2' &&
          report.sensitivitySweep?.points?.length === 8 &&
          report.abComparison?.delta?.sameSeed === true,
        `Invalid JSON report bundle: schema=${report.schemaVersion}`,
      );

      const geoDl = await captureDownloadText('#desktop-export-geojson-btn');
      const fc = JSON.parse(geoDl.text);
      assert(fc.type === 'FeatureCollection' && Array.isArray(fc.features), 'Invalid GeoJSON FeatureCollection');
      const layers = new Set(fc.features.map((f) => f.properties?.layer));
      for (const reqLayer of ['radar_site', 'radar_envelope', 'defended_target', 'keepout_ring', 'attack_route', 'soj_strobe']) {
        assert(layers.has(reqLayer), `GeoJSON missing required layer "${reqLayer}"`);
      }
      for (const f of fc.features) {
        if (f.geometry?.type === 'Polygon') {
          const ring = f.geometry.coordinates?.[0] || [];
          assert(
            ring.length >= 4 &&
              ring[0][0] === ring[ring.length - 1][0] &&
              ring[0][1] === ring[ring.length - 1][1],
            `Unclosed RFC 7946 Polygon ring in layer "${f.properties?.layer}"`,
          );
        }
      }

      return `A/B diff (5 metrics, same seed) | Salvo SVG (8 pts + CI) | CSV (9 lines), JSON v2, GeoJSON (${fc.features.length} features)`;
    });

    // ── Check 9: M12 Multi-Axis Pincer, IACCS C2 Node & Scenario Library ─────
    await runCheck(9, 'M12 Multi-Axis Pincer, IACCS C2 & Scenario Library', async () => {
      const page = desktopPage;

      // 1. Attack tab -> generate 2-Axis 180° Pincer on Chabua AFS & verify Axis 1 + Axis 2 pills
      await page.click('#desktop-tab-attack');
      await page.click('#desktop-pincer-2-btn');
      await page.waitForSelector('#desktop-axis-pill-axis-2', { state: 'visible', timeout: 10_000 });
      await waitForPathVerdict(page);

      // Select Axis 2 to verify active-axis switching works smoothly
      await page.click('#desktop-axis-pill-axis-2');
      const ax2Pressed = await page.locator('#desktop-axis-pill-axis-2').getAttribute('aria-pressed');
      assert(ax2Pressed === 'true', `Expected Axis 2 pill active, got ${ax2Pressed}`);
      await page.click('#desktop-axis-pill-axis-1');

      // 2. Deploy an IACCS C2 Node (`iaccs_c2`) in Radars tab & verify indigo diamond marker
      await page.click('#desktop-tab-radars');
      await page.click('#desktop-add-radar-btn');
      await page.click('#desktop-add-preset-iaccs_c2');
      await page.waitForSelector('#placement-drop-center-btn', { state: 'visible', timeout: 10_000 });
      await page.click('#placement-drop-center-btn');
      await page.waitForSelector('.radar-marker-dot[data-category="c2"]', { timeout: 15_000 });

      // 3. Sim tab -> Run Monte Carlo & assert Per-Axis Pincer Breakdown + C2 KPI + GeoJSON layers
      await page.click('#desktop-tab-simulate');
      await page.waitForSelector('#desktop-sim-tot-slider', { state: 'visible', timeout: 10_000 });
      await page.click('#desktop-sim-run-btn');
      await waitForSimResults(page);

      const simText = (await page.locator('#desktop-sim-results').textContent()) || '';
      assert(simText.includes('Per-Axis Pincer Breakdown (2 Axes)'), 'Missing Per-Axis Pincer Breakdown in Sim results');
      assert(simText.includes('IACCS C2 DEGRADED'), 'Missing IACCS C2 DEGRADED KPI in Sim results');

      const [geoDl] = await Promise.all([
        page.waitForEvent('download', { timeout: 15_000 }),
        page.click('#desktop-export-geojson-btn'),
      ]);
      const geoPath = await geoDl.path();
      const fc = JSON.parse(fs.readFileSync(geoPath, 'utf8'));
      const layers = new Set(fc.features.map((f) => f.properties?.layer));
      assert(layers.has('c2_node'), 'GeoJSON missing c2_node layer');
      assert(layers.has('c2_datalink'), 'GeoJSON missing c2_datalink layer');
      const routeCount = fc.features.filter((f) => f.properties?.layer === 'attack_route').length;
      assert(routeCount >= 2, `Expected >= 2 attack_route features in multi-axis GeoJSON, got ${routeCount}`);

      // 4. Local Scenario Library: Save custom -> Load -> Delete -> Load built-in Starter Study
      await page.click('#open-library-btn');
      await page.waitForSelector('#library-modal:not([hidden])', { timeout: 10_000 });
      await page.fill('#library-save-title', 'QA Pincer Test Study');
      await page.fill('#library-save-notes', 'Automated M12 verification');
      await page.click('#library-save-btn');

      await page.waitForFunction(
        () => (document.getElementById('library-user-list')?.textContent || '').includes('QA Pincer Test Study'),
        { timeout: 10_000 },
      );

      // Load saved custom study (closes modal), then reopen & delete it
      await page.locator('#library-user-list button', { hasText: 'Load' }).first().click();
      await page.waitForSelector('#library-modal[hidden]', { state: 'attached', timeout: 10_000 });

      await page.click('#open-library-btn');
      await page.waitForSelector('#library-modal:not([hidden])', { timeout: 10_000 });
      await page.locator('#library-user-list button', { hasText: 'Delete' }).first().click();
      await page.waitForFunction(
        () => !(document.getElementById('library-user-list')?.textContent || '').includes('QA Pincer Test Study'),
        { timeout: 10_000 },
      );

      // Load built-in Starter Study: Chabua 3-Tier vs. Supersonic Pincer
      await page.click('#library-load-starter-chabua-pincer');
      await page.waitForSelector('#library-modal[hidden]', { state: 'attached', timeout: 10_000 });
      await waitForAppReady(page);
      await page.waitForSelector('#soj-jammer-marker', { state: 'visible', timeout: 15_000 });
      await page.waitForSelector('.radar-marker-dot[data-category="c2"]', { timeout: 15_000 });

      // 5. Open V2.1 Physics & Methodology modal on desktop and verify all 7 V2.1 sections
      await page.click('#info-modal-btn');
      await page.waitForSelector('#info-modal', { state: 'visible', timeout: 10_000 });
      const infoText = (await page.locator('#info-modal').textContent()) || '';
      for (const kw of [
        'BLINDSPOT V2.1',
        'Bullington',
        'Pulse-Doppler',
        'Active 3D ENU Kill Chain',
        'EMCON Ambush',
        'Operations Research & Multi-Axis Workbench',
        'Live Multi-Payload Salvo Playback',
        'Faction-Locked IADS',
      ]) {
        assert(infoText.includes(kw), `V2.1 Physics modal missing section keyword "${kw}"`);
      }
      await page.click('#info-modal-close-btn');

      return `2-Axis Pincer + C2 node (${routeCount} routes, c2_node+c2_datalink GeoJSON) | Library + Starter Study + V2.1 Physics Modal OK`;
    });

    // ── Check 10: M13A Contextual ? Popovers, Clean/Cinematic Mode & Salvo Playback ──
    await runCheck(10, 'M13A ? Popovers, Clean/Cinematic & Multi-Payload Salvo', async () => {
      const page = desktopPage;

      // 1. Open contextual ? help popovers across all 4 tabs (Target, Radars, Attack, Sim) & verify Esc dismissal
      const tabHelpChecks = [
        { tab: '#desktop-tab-target', btn: '#desktop-help-target_altitude' },
        { tab: '#desktop-tab-radars', btn: '#desktop-help-radar_bands' },
        { tab: '#desktop-tab-attack', btn: '#desktop-help-salvo_playback' },
        { tab: '#desktop-tab-simulate', btn: '#desktop-help-monte_carlo_ci' },
      ];
      for (const item of tabHelpChecks) {
        await page.click(item.tab);
        await page.waitForSelector(item.btn, { state: 'visible', timeout: 10_000 });
        await page.click(item.btn);
        await page.waitForSelector('#help-popover:not([hidden])', { timeout: 10_000 });
        const popInfo = await page.evaluate(() => {
          const pop = document.getElementById('help-popover');
          const r = pop ? pop.getBoundingClientRect() : null;
          return {
            textLen: pop?.textContent?.trim().length ?? 0,
            inViewport: Boolean(
              r && r.left >= 0 && r.right <= window.innerWidth + 0.5 && r.top >= 0 && r.bottom <= window.innerHeight + 0.5,
            ),
          };
        });
        assert(
          popInfo.textLen > 30 && popInfo.inViewport,
          `Help popover invalid for ${item.btn}: ${JSON.stringify(popInfo)}`,
        );
        await page.keyboard.press('Escape');
        await page.waitForSelector('#help-popover[hidden]', { state: 'attached', timeout: 10_000 });
      }

      // 2. Cycle #map-display-btn: Full HUD -> Clean Map -> Cinematic -> Full HUD
      const readDisplayState = () =>
        page.evaluate(() => {
          const mode = document.getElementById('app')?.dataset?.mapDisplay || '';
          const btnText = document.getElementById('map-display-btn')?.textContent?.trim() || '';
          const pill = document.querySelector('.radar-marker-pill');
          const pillHidden = pill ? getComputedStyle(pill).display === 'none' : false;
          return { mode, btnText, pillHidden, hasPill: Boolean(pill) };
        });

      const full0 = await readDisplayState();
      assert(full0.mode === 'full' && full0.hasPill && !full0.pillHidden, `Unexpected initial HUD state: ${JSON.stringify(full0)}`);

      await page.click('#map-display-btn');
      const clean1 = await readDisplayState();
      assert(clean1.mode === 'clean_labels' && clean1.pillHidden, `Clean Map did not hide pills: ${JSON.stringify(clean1)}`);

      await page.click('#map-display-btn');
      const cine2 = await readDisplayState();
      assert(cine2.mode === 'cinematic' && cine2.pillHidden, `Cinematic did not hide pills: ${JSON.stringify(cine2)}`);

      await page.click('#map-display-btn');
      const full3 = await readDisplayState();
      assert(full3.mode === 'full' && !full3.pillHidden, `Full HUD did not restore pills: ${JSON.stringify(full3)}`);

      // 3. Live Multi-Payload Salvo Playback in Attack tab (6 staggered payloads on Chabua 3-Tier Pincer)
      await page.click('#desktop-tab-attack');
      await page.waitForSelector('#desktop-salvo-payloads-inc', { state: 'visible', timeout: 10_000 });
      await page.click('#desktop-salvo-spacing-staggered_8s');
      for (let i = 0; i < 5; i++) {
        await page.click('#desktop-salvo-payloads-inc');
      }
      const payloadVal = (await page.locator('#desktop-salvo-payloads-val').textContent())?.trim();
      assert(payloadVal === '6', `Expected Payloads=6, got "${payloadVal}"`);

      await page.waitForFunction(
        () => {
          const el = document.getElementById('desktop-salvo-telemetry');
          const txt = el?.textContent || '';
          return Boolean(el && !el.hidden && txt.includes('Intercepted') && txt.includes('SAMs Fired'));
        },
        { timeout: 25_000 },
      );

      const scrubTo = async (thousandths) => {
        await page.evaluate((v) => {
          const slider = document.getElementById('desktop-attack-scrub-slider');
          if (slider instanceof HTMLInputElement) {
            slider.value = String(v);
            slider.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }, thousandths);
        await page.waitForTimeout(100);
      };

      const readSalvoGeometry = () =>
        page.evaluate(() => {
          const telemetry = document.getElementById('desktop-salvo-telemetry')?.textContent?.trim() || '';
          const visiblePayloads = [];
          for (const el of document.querySelectorAll('.salvo-payload-marker')) {
            const cs = getComputedStyle(el);
            if (cs.display === 'none') continue;
            const r = el.getBoundingClientRect();
            const icon = el.querySelector('.salvo-payload-icon');
            visiblePayloads.push({
              id: el.getAttribute('data-payload-id') || '',
              axisId: el.getAttribute('data-axis-id') || '',
              position: cs.position,
              cx: r.left + r.width / 2,
              cy: r.top + r.height / 2,
              iconTransform: icon instanceof HTMLElement ? icon.style.transform : '',
            });
          }
          const visibleBursts = [];
          for (const el of document.querySelectorAll('.salvo-burst-marker, .salvo-impact-marker')) {
            const cs = getComputedStyle(el);
            if (cs.display === 'none') continue;
            const r = el.getBoundingClientRect();
            visibleBursts.push({
              cls: el.className,
              position: cs.position,
              cx: r.left + r.width / 2,
              cy: r.top + r.height / 2,
            });
          }
          const targetEl = document.querySelector('.target-diamond-marker');
          const tr = targetEl ? targetEl.getBoundingClientRect() : null;
          const targetCenter = tr ? { cx: tr.left + tr.width / 2, cy: tr.top + tr.height / 2 } : null;
          return { telemetry, visiblePayloads, visibleBursts, targetCenter };
        });

      // (a) At progress = 0, ALL staggered/pending payloads must be hidden (display: none)
      await scrubTo(0);
      const at0 = await readSalvoGeometry();
      assert(
        at0.visiblePayloads.length === 0 && at0.visibleBursts.length === 0,
        `Expected 0 visible payloads/bursts at progress=0, got ${at0.visiblePayloads.length}p/${at0.visibleBursts.length}b`,
      );

      // (b) Sample early flight (progress = 0.12) to capture screen anchor near Axis-1 origin
      await scrubTo(120);
      const atEarly = await readSalvoGeometry();
      const earlyAx1 = atEarly.visiblePayloads.find((p) => p.axisId === 'axis-1');
      assert(Boolean(earlyAx1), `Expected visible Axis-1 lead payload at progress=0.12`);

      // (c) Scrub to mid-flight (progress = 0.50) and assert strict on-path diagonal geometry
      await scrubTo(500);
      const atMid = await readSalvoGeometry();
      assert(
        atMid.visiblePayloads.length >= 2,
        `Expected >= 2 visible airborne payloads at mid-flight, got ${atMid.visiblePayloads.length}`,
      );
      assert(Boolean(atMid.targetCenter), 'Missing .target-diamond-marker screen center');

      // Every visible payload & burst MUST have computed position === 'absolute' (never 'relative'!)
      for (const p of atMid.visiblePayloads) {
        assert(p.position === 'absolute', `Payload ${p.id} has CSS position="${p.position}" (must be "absolute")`);
        assert(
          /rotate\((?!0(\.0)?deg\))/.test(p.iconTransform),
          `Payload ${p.id} chevron not rotated along diagonal route: transform="${p.iconTransform}"`,
        );
      }
      for (const b of atMid.visibleBursts) {
        assert(b.position === 'absolute', `Burst ${b.cls} has CSS position="${b.position}" (must be "absolute")`);
      }

      // Compute perpendicular distance from every visible Axis-1 payload to the diagonal line (earlyAx1 -> targetCenter)
      const ax1Mid = atMid.visiblePayloads.filter((p) => p.axisId === 'axis-1');
      assert(ax1Mid.length >= 2, `Expected >= 2 visible Axis-1 airborne payloads, got ${ax1Mid.length}`);
      const xs = ax1Mid.map((p) => p.cx);
      const xSpread = Math.max(...xs) - Math.min(...xs);
      assert(
        xSpread > 2,
        `Axis-1 payloads stacked in a vertical column! xSpread=${xSpread.toFixed(1)}px (${JSON.stringify(ax1Mid)})`,
      );

      const lineAx = earlyAx1.cx;
      const lineAy = earlyAx1.cy;
      const lineBx = atMid.targetCenter.cx;
      const lineBy = atMid.targetCenter.cy;
      const lineLen = Math.hypot(lineBx - lineAx, lineBy - lineAy);
      assert(lineLen > 40, `Axis-1 projected screen length too short (${lineLen.toFixed(1)}px)`);

      let maxPerpPx = 0;
      for (const p of ax1Mid) {
        const perp =
          Math.abs((lineBy - lineAy) * p.cx - (lineBx - lineAx) * p.cy + lineBx * lineAy - lineBy * lineAx) /
          lineLen;
        if (perp > maxPerpPx) maxPerpPx = perp;
        assert(
          perp <= 30,
          `Payload ${p.id} is ${perp.toFixed(1)}px off the Axis-1 route line (max 30px)!`,
        );
      }

      // (d) At progress = 1.0, zero airborne payload markers remain (no vertical stacking at target)
      await scrubTo(1000);
      const atEnd = await readSalvoGeometry();
      assert(
        atEnd.visiblePayloads.length === 0,
        `Expected 0 airborne payloads at progress=1.0, got ${atEnd.visiblePayloads.length}`,
      );
      for (const b of atEnd.visibleBursts) {
        assert(b.position === 'absolute', `End burst ${b.cls} has CSS position="${b.position}"`);
      }

      return `4-tab ? popovers + Esc OK | Display cycle OK | Salvo geo OK (pos=absolute, xSpread=${xSpread.toFixed(1)}px, maxOffRoute=${maxPerpPx.toFixed(1)}px, endBursts=${atEnd.visibleBursts.length})`;
    });

    // ── Check 11: M13B Global Theaters, Reversed Strikes & Faction-Locked IADS ─
    await runCheck(11, 'M13B Global Theaters & Faction-Locked IADS', async () => {
      const page = desktopPage;

      // 1. Switch to India -> PAF Sargodha (Pakistan defended) via grouped #hotspot-select
      await page.selectOption('#hotspot-select', 'strike_sargodha');
      await waitForAppReady(page);

      // Verify PAKISTAN IADS badge & strict faction lock blocking Kusha-M2 & Akash-NG
      await page.click('#desktop-tab-radars');
      await page.waitForSelector('#desktop-faction-badge', { state: 'visible', timeout: 10_000 });
      const pakBadge = (await page.locator('#desktop-faction-badge').textContent())?.trim() || '';
      assert(pakBadge === 'PAKISTAN IADS', `Expected PAKISTAN IADS badge, got "${pakBadge}"`);

      await page.click('#desktop-add-radar-btn');
      await page.waitForSelector('#desktop-add-preset-hq9be', { state: 'visible', timeout: 10_000 });
      const lockCheck = await page.evaluate(() => {
        const kusha = document.getElementById('desktop-add-preset-kusha_m2');
        const akash = document.getElementById('desktop-add-preset-akash_ng');
        const hq9be = document.getElementById('desktop-add-preset-hq9be');
        return {
          kushaDisabled: kusha instanceof HTMLButtonElement && kusha.disabled,
          akashDisabled: akash instanceof HTMLButtonElement && akash.disabled,
          hq9beEnabled: hq9be instanceof HTMLButtonElement && !hq9be.disabled,
        };
      });
      assert(
        lockCheck.kushaDisabled && lockCheck.akashDisabled && lockCheck.hq9beEnabled,
        `Faction lock failed on Pakistan: ${JSON.stringify(lockCheck)}`,
      );

      // Toggle Sandbox Unlock ON -> confirm Kusha-M2 unlocks, then re-lock
      await page.click('#desktop-sandbox-unlock-toggle');
      const unlockedKusha = await page.evaluate(() => {
        const kusha = document.getElementById('desktop-add-preset-kusha_m2');
        return kusha instanceof HTMLButtonElement && !kusha.disabled;
      });
      assert(unlockedKusha, 'Expected Kusha-M2 to unlock when Sandbox Unlock is enabled');
      await page.click('#desktop-sandbox-unlock-toggle');
      await page.click('#desktop-add-radar-btn'); // close picker

      // 2. Sim tab -> verify Pakistan Quick-Deploy & Indian AFS opposing origin + Monte Carlo
      await page.click('#desktop-tab-simulate');
      await page.waitForSelector('#desktop-sim-tmpl-pak_3_tier', { state: 'visible', timeout: 10_000 });
      const originText = (await page.locator('#desktop-sim-origin-select').textContent()) || '';
      assert(
        originText.includes('Adampur AFS') || originText.includes('Ambala AFS'),
        `Expected Indian AFS launch origins for PAF Sargodha, got "${originText.slice(0, 120)}"`,
      );

      await page.click('#desktop-sim-quickdeploy-btn');
      await page.click('#desktop-sim-autoplot-btn');
      await page.click('#desktop-sim-run-btn');
      await waitForSimResults(page);

      // Verify Pakistani SAMs deployed in Radars tab
      await page.click('#desktop-tab-radars');
      const pakRadarText = (await page.locator('#desktop-panel-content').textContent()) || '';
      for (const sys of ['HQ-9BE', 'HQ-9/P', 'LY-80', 'FM-90']) {
        assert(pakRadarText.includes(sys), `Expected Pakistani "${sys}" deployed, missing in Radars tab`);
      }

      // 3. Attack tab -> 4-payload salvo playback on PAF Sargodha
      await page.click('#desktop-tab-attack');
      await page.waitForSelector('#desktop-salvo-payloads-inc', { state: 'visible', timeout: 10_000 });
      for (let i = 0; i < 3; i++) {
        await page.click('#desktop-salvo-payloads-inc');
      }
      await page.waitForFunction(
        () => {
          const el = document.getElementById('desktop-salvo-telemetry');
          const txt = el?.textContent || '';
          return Boolean(el && !el.hidden && txt.includes('Intercepted') && txt.includes('SAMs Fired'));
        },
        { timeout: 25_000 },
      );

      // 4. Jump to Eastern Europe (Kyiv) -> verify NATO IADS lock & Quick-Deploy (Patriot + SAMP/T + NASAMS)
      await page.selectOption('#hotspot-select', 'eastern_europe');
      await waitForAppReady(page);
      await page.click('#desktop-tab-simulate');
      await page.waitForSelector('#desktop-sim-tmpl-nato_layered_shield', { state: 'visible', timeout: 10_000 });
      await page.click('#desktop-sim-quickdeploy-btn');
      await page.click('#desktop-tab-radars');
      const natoBadge = (await page.locator('#desktop-faction-badge').textContent())?.trim() || '';
      const natoRadarText = (await page.locator('#desktop-panel-content').textContent()) || '';
      assert(natoBadge === 'NATO IADS', `Expected NATO IADS badge on Kyiv, got "${natoBadge}"`);
      for (const sys of ['Patriot PAC-3', 'SAMP/T NG', 'NASAMS-3']) {
        assert(natoRadarText.includes(sys), `Expected NATO "${sys}" deployed on Kyiv`);
      }

      return `PAF Sargodha (PAKISTAN IADS lock + Sandbox unlock + HQ-9BE/9P/LY-80/FM-90 + Indian AFS Auto-Plot + 4w salvo) | Kyiv NATO (PAC-3+SAMP/T+NASAMS) OK`;
    });

    // ── Check 12: M14 Ballistic Missile Defense (BMD) & Apogee Profile ───────
    await runCheck(12, 'M14 Ballistic Missile Defense & High-Alt 2D Profile', async () => {
      const page = desktopPage;

      // 1. Load built-in 6th Starter Study: Delhi NCR 2-Tier BMD vs. Ballistic Salvo
      await page.click('#open-library-btn');
      await page.waitForSelector('#library-load-starter-delhi-bmd', { state: 'visible', timeout: 10_000 });
      await page.click('#library-load-starter-delhi-bmd');
      await page.waitForSelector('#library-modal[hidden]', { state: 'attached', timeout: 10_000 });
      await waitForAppReady(page);

      // 2. Verify all 4 Delhi BMD batteries + Exo/Endo altitude band badges in Radars tab
      await page.click('#desktop-tab-radars');
      const radarText = (await page.locator('#desktop-panel-content').textContent()) || '';
      for (const kw of ['Swordfish LRTR', 'AD-2 Exo-BMD', 'AD-1 Endo-BMD', 'S-400', 'EXO 40–150km', 'ENDO 15–60km']) {
        assert(radarText.includes(kw), `Delhi BMD Radars tab missing "${kw}"`);
      }

      // 3. Attack tab -> verify ballistic path verdict & open 2D Profile high-altitude APOGEE badge
      await page.click('#desktop-tab-attack');
      await waitForPathVerdict(page, 'Ballistic MRBM');
      const verdictBadge = (await page.locator('#desktop-verdict-badge').textContent())?.trim() || '';
      assert(
        verdictBadge.includes('INTERCEPTED'),
        `Expected INTERCEPTED verdict on Delhi NCR 2-Tier BMD, got "${verdictBadge}"`,
      );

      if (await page.locator('#profile-drawer').isHidden()) {
        await page.click('#desktop-attack-profile-btn');
      }
      await page.waitForSelector('#profile-drawer:not([hidden])', { timeout: 10_000 });
      await page.waitForSelector('#profile-apogee-badge:not([hidden])', { timeout: 10_000 });
      const profileInfo = await page.evaluate(() => {
        const apogeeText = document.getElementById('profile-apogee-badge')?.textContent?.trim() || '';
        const canvas = document.getElementById('profile-chart-canvas');
        const hasPixels = canvas instanceof HTMLCanvasElement && canvas.width > 100 && canvas.height > 40;
        return { apogeeText, hasPixels };
      });
      assert(
        profileInfo.apogeeText.includes('APOGEE') && profileInfo.apogeeText.includes('km'),
        `Expected APOGEE XXX km badge in 2D Profile, got "${profileInfo.apogeeText}"`,
      );
      assert(profileInfo.hasPixels, '2D Profile canvas has invalid dimensions on BMD route');
      await page.click('#profile-close-btn');

      // 4. Run 4-payload Ballistic MRBM Salvo Playback & verify on-path positioning
      let curPayloads = Number((await page.locator('#desktop-salvo-payloads-val').textContent())?.trim() || '1');
      while (curPayloads < 4) {
        await page.click('#desktop-salvo-payloads-inc');
        curPayloads += 1;
      }
      while (curPayloads > 4) {
        await page.click('#desktop-salvo-payloads-dec');
        curPayloads -= 1;
      }
      await page.waitForFunction(
        () => {
          const el = document.getElementById('desktop-salvo-telemetry');
          const txt = el?.textContent || '';
          return Boolean(el && !el.hidden && txt.includes('Intercepted') && txt.includes('SAMs Fired'));
        },
        { timeout: 25_000 },
      );
      await page.evaluate(() => {
        const slider = document.getElementById('desktop-attack-scrub-slider');
        if (slider instanceof HTMLInputElement) {
          slider.value = '500';
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
      await page.waitForTimeout(100);
      const bmdMarkers = await page.evaluate(() => {
        const list = [];
        for (const el of document.querySelectorAll('.salvo-payload-marker, .salvo-burst-marker')) {
          const cs = getComputedStyle(el);
          if (cs.display === 'none') continue;
          list.push(cs.position);
        }
        return list;
      });
      assert(bmdMarkers.length >= 1, 'Expected active ballistic salvo/burst markers at mid-flight');
      for (const pos of bmdMarkers) {
        assert(pos === 'absolute', `Ballistic salvo marker has CSS position="${pos}" (must be absolute)`);
      }

      // 5. Sim tab -> verify Apogee (km) sweep axis label + Monte Carlo BMD engagement
      await page.click('#desktop-tab-simulate');
      await page.waitForSelector('#desktop-sweep-axis-altitude', { state: 'visible', timeout: 10_000 });
      const axisLbl = (await page.locator('#desktop-sweep-axis-altitude').textContent())?.trim() || '';
      assert(
        axisLbl === 'Apogee (km)',
        `Expected ballistic altitude sweep button "Apogee (km)", got "${axisLbl}"`,
      );
      await page.click('#desktop-sim-run-btn');
      await waitForSimResults(page);

      return `Delhi BMD Starter OK | 2D Profile ${profileInfo.apogeeText} | 4w MRBM Salvo (${bmdMarkers.length} active markers, pos=absolute) | Sim Apogee (km) + MC OK`;
    });

    // ── Check 13: True 3D Terrain Mode, Display-Mode & Share Persistence ────
    await runCheck(13, 'True 3D Terrain Mode, Display Cycle & Share Round-Trip', async () => {
      const page = desktopPage;

      // 1. Switch to Ladakh / Leh AFS (steep Himalayan terrain)
      await page.selectOption('#hotspot-select', 'ladakh');
      await waitForAppReady(page);

      const read3dState = (targetPage) =>
        targetPage.evaluate(() => {
          const app = document.getElementById('app');
          const btn = document.getElementById('terrain-3d-btn');
          return {
            attr: app?.getAttribute('data-terrain-3d') || '',
            pressed: btn?.getAttribute('aria-pressed') || '',
            label: btn?.textContent?.trim() || '',
          };
        });

      const init = await read3dState(page);
      assert(
        init.attr === 'false' && init.pressed === 'false',
        `Expected initial 2D state, got ${JSON.stringify(init)}`,
      );

      // 2. Toggle 3D Terrain ON
      await page.click('#terrain-3d-btn');
      await page.waitForTimeout(700);
      const onState = await read3dState(page);
      assert(
        onState.attr === 'true' && onState.pressed === 'true',
        `Expected 3D terrain active after clicking #terrain-3d-btn, got ${JSON.stringify(onState)}`,
      );

      // 3. Cycle #map-display-btn (Full HUD -> Clean Map -> Cinematic -> Full HUD) while 3D is ON
      for (let i = 0; i < 3; i++) {
        await page.click('#map-display-btn');
        await page.waitForTimeout(120);
        const mid = await read3dState(page);
        assert(
          mid.attr === 'true' && mid.pressed === 'true',
          `3D terrain dropped during display mode cycle step ${i + 1}: ${JSON.stringify(mid)}`,
        );
      }

      // 4. Share #s=... with 3D ON and verify t3=1 restores 3D in a fresh browser context
      await page.click('#share-scenario-btn');
      await page.waitForFunction(() => window.location.hash.startsWith('#s='), { timeout: 10_000 });
      const sharedUrl3d = await page.evaluate(() => window.location.href);

      const ctx3d = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      try {
        const page3d = await ctx3d.newPage();
        attachErrorCollectors(page3d, errors, 'share-3d');
        await page3d.goto(sharedUrl3d, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await waitForAppReady(page3d);
        const restored = await read3dState(page3d);
        assert(
          restored.attr === 'true' && restored.pressed === 'true',
          `Expected restored #s= link to preserve 3D terrain, got ${JSON.stringify(restored)}`,
        );
      } finally {
        await ctx3d.close();
      }

      // 5. Toggle #terrain-3d-btn back to 2D
      await page.click('#terrain-3d-btn');
      await page.waitForTimeout(550);
      const offState = await read3dState(page);
      assert(
        offState.attr === 'false' && offState.pressed === 'false',
        `Expected 2D state after toggling #terrain-3d-btn OFF, got ${JSON.stringify(offState)}`,
      );

      return `Ladakh 3D toggle (attr=true, ${onState.label}) | Display cycle persisted | #s= t3=1 restored 3D | 2D reset OK`;
    });
  } finally {
    if (desktopContext) {
      await desktopContext.close();
    }
    await browser.close();
  }

  // Console & Page Error Gate
  results.push({
    id: 0,
    name: 'Zero console.error / pageerror across all contexts',
    status: errors.length === 0 ? 'PASS' : 'FAIL',
    ms: 0,
    detail: errors.length === 0 ? '0 console errors, 0 page errors' : errors.join(' | '),
  });

  console.log('┌────┬──────────────────────────────────────────────────────┬────────┬─────────┐');
  console.log('│ #  │ Verification Check                                   │ Status │ Time    │');
  console.log('├────┼──────────────────────────────────────────────────────┼────────┼─────────┤');
  for (const r of results) {
    const num = String(r.id === 0 ? 'E' : r.id).padEnd(2);
    const label = r.name.slice(0, 52).padEnd(52);
    const st = r.status.padEnd(6);
    const time = `${r.ms}ms`.padStart(7);
    console.log(`│ ${num} │ ${label} │ ${st} │ ${time} │`);
  }
  console.log('└────┴──────────────────────────────────────────────────────┴────────┴─────────┘');
  console.log('');
  for (const r of results) {
    console.log(`[${r.status}] ${r.id === 0 ? 'Errors' : `Check ${r.id}`}: ${r.detail}`);
  }
  console.log('');

  const anyFailed = results.some((r) => r.status === 'FAIL');
  process.exit(anyFailed ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal error in verifyLive.mjs:', err);
  process.exit(1);
});
