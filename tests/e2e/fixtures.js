// E2E テスト共通の準備
// - ページの JS エラー・コンソールエラー・読み込み失敗を集め、テストの最後に「なし」であることを確かめる
// - ミューテーションテスト（Stryker）のときは、環境変数で渡された変異番号をブラウザ側に渡す
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const base = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');
const fileUrl = (name, hash = '') => 'file://' + path.join(ROOT, name) + hash;

// データ（zones.js・scenarios.js・posters.js）を Node 側でも読み、期待値の計算に使う
function loadData() {
  const ctx = {};
  vm.createContext(ctx);
  const src = ['js/zones.js', 'js/scenarios.js', 'js/posters.js'].map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n;\n');
  vm.runInContext(src + '\n;this.__d = { ZONES, ZONE_ORDER, SIM_METERS, SIM_BUILDINGS, SCENARIOS, SIM_ART, SIM_REGIONS: typeof SIM_REGIONS === "undefined" ? null : SIM_REGIONS };', ctx);
  return ctx.__d;
}

const test = base.test.extend({
  problems: async ({}, use) => { await use([]); },
  page: async ({ page, problems }, use, info) => {
    const mutant = process.env.__STRYKER_ACTIVE_MUTANT__;
    if (mutant !== undefined) await page.addInitScript(id => { window.__stryker__ = { activeMutant: id }; }, mutant);
    page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
    // テスト用の架空シナリオ（id: __e2e__）の画像は存在しないので、その読み込み失敗だけは除く
    const mine = u => /\/__e2e__\./.test(u || '');
    page.on('console', m => { if (m.type() === 'error' && !mine(m.location().url)) problems.push(`console: ${m.text()}`); });
    page.on('requestfailed', r => { if (!mine(r.url())) problems.push(`requestfailed: ${r.url()}`); });
    await use(page);
    base.expect(problems, 'ページでエラーが起きていない').toEqual([]);
  },
});

module.exports = { test, expect: base.expect, fileUrl, loadData, ROOT };
