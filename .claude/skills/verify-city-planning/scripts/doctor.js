#!/usr/bin/env node
// verify-city-planning の Doctor（読み取り専用）
// index.html と sim.html を file:// で開き、JS エラー・コンソールエラー・読み込み失敗がないこと、
// テスト用フック（window.__diorama / window.__sim）と主要な要素があることを確かめて JSON を出す。
// 使い方（リポジトリ直下で）: node .claude/skills/verify-city-planning/scripts/doctor.js
// 終了コード: 0 = すべて OK / 1 = 問題あり / 2 = Playwright・Chromium が起動できない
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
let chromium;
try { ({ chromium } = require(require.resolve('playwright', { paths: [ROOT] }))); }
catch (e) { console.log(JSON.stringify({ ok: false, error: 'playwright が見つからない。リポジトリ直下で npm install を実行', detail: e.message })); process.exit(2); }

const PAGES = {
  'index.html': {
    ready: () => !!(window.__diorama && window.__diorama.SIGN_STATS),
    probe: () => ({
      hook: Object.keys(window.__diorama).length,
      legendButtons: document.querySelectorAll('#legend button').length,
      facilityButtons: document.querySelectorAll('#facilities button').length,
      pins: document.querySelectorAll('#tags .pin').length,
      controls: ['#btnXray', '#btnFit', '#btnZoomIn', '#btnZoomOut', '#btnPause', '#card'].filter(s => !document.querySelector(s)),
      cam: window.__diorama.cam,
    }),
    check: r => r.legendButtons === 13 && r.facilityButtons > 0 && r.controls.length === 0,
  },
  'sim.html': {
    ready: () => !!(window.__sim && document.querySelector('[data-zone]')),
    probe: () => ({
      hook: Object.keys(window.__sim),
      zoneButtons: document.querySelectorAll('[data-zone]').length,
      scenarioCards: document.querySelectorAll('.sim-slist [data-start]').length,
      scenarios: typeof SCENARIOS !== 'undefined' ? SCENARIOS.length : 0,
      artPicker: !!document.querySelector('[data-art]'),
      screen: window.__sim.state.screen,
    }),
    check: r => r.zoneButtons === 13 && r.scenarios > 0 && r.scenarioCards === r.scenarios && r.artPicker && ['state', 'go', 'start', 'choose', 'path'].every(k => r.hook.includes(k)),
  },
};

(async () => {
  for (const f of Object.keys(PAGES)) if (!fs.existsSync(path.join(ROOT, f))) { console.log(JSON.stringify({ ok: false, error: `${f} がない`, root: ROOT })); process.exit(1); }
  let browser;
  try { browser = await chromium.launch(); }
  catch (e) { console.log(JSON.stringify({ ok: false, error: 'Chromium が起動できない。npx playwright install chromium', detail: e.message.split('\n')[0] })); process.exit(2); }
  const out = { ok: true, root: ROOT, chromium: browser.version(), pages: {} };
  try {
    for (const [file, P] of Object.entries(PAGES)) {
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
      const page = await ctx.newPage();
      const problems = [];
      page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
      page.on('console', m => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
      page.on('requestfailed', r => problems.push(`requestfailed: ${r.url()}`));
      const res = { url: 'file://' + path.join(ROOT, file) };
      try {
        await page.goto(res.url);
        await page.waitForFunction(P.ready, null, { timeout: 10000 });
        await page.waitForTimeout(300); // 遅れて読む画像の失敗も拾う
        Object.assign(res, await page.evaluate(P.probe));
        res.hookOk = P.check(res);
      } catch (e) { res.hookOk = false; res.error = e.message.split('\n')[0]; }
      res.problems = problems;
      res.ok = res.hookOk && problems.length === 0;
      if (!res.ok) out.ok = false;
      out.pages[file] = res;
      await ctx.close();
    }
  } finally { await browser.close(); }
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.ok ? 0 : 1);
})();
