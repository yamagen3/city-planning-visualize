// E2E テスト（npm run test:e2e）。ブラウザは Chromium のみ。サーバー不要（file:// で開く）
const { defineConfig } = require('@playwright/test');

// ミューテーションテスト中（Stryker が変異番号を渡す）は、壊れた変異で待ち続けないよう待ち時間を短くする
const MUTATING = process.env.__STRYKER_ACTIVE_MUTANT__ !== undefined;

module.exports = defineConfig({
  testDir: 'tests/e2e',
  timeout: MUTATING ? 15000 : 30000,
  expect: { timeout: MUTATING ? 1500 : 5000 },
  fullyParallel: true,
  workers: process.env.E2E_WORKERS ? +process.env.E2E_WORKERS : undefined,
  reporter: process.env.CI ? 'line' : 'list',
  use: { browserName: 'chromium', trace: 'off', screenshot: 'off' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1400, height: 860 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, grep: /@mobile/ },
  ],
});
