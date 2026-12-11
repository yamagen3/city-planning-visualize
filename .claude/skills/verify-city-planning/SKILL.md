---
name: verify-city-planning
description: 用途地域ミニチュアジオラマ（city-planning-visualize）を実ブラウザで操作して動作を証明する。対象は index.html（canvas の用途地域ジオラマ。凡例・カード・カメラ・施設・透かし）と sim.html（生まれ選択シミュレーション。地域選び・物語の進行・分岐・別の生まれ・URL ハッシュ復元・ポスターの作風）。js/main.js・js/sim.js・js/zones.js・js/scenarios.js・js/posters.js・css を変えたあと、「画面で動くか確かめて」「スクショで見せて」と言われたとき、テストだけでは足りないときに使う。
---

# verify-city-planning

ビルド不要の静的サイト。サーバーは立てず、Playwright の Chromium で `file://` から開いて操作する。機能ごとの手順は [features/README.md](features/README.md)。

## Launch

- 起動するものはない。ページは `file://<リポジトリ>/index.html` と `file://<リポジトリ>/sim.html`。
- 初回だけ（リポジトリ直下で）`npm install` と `npx playwright install chromium`。
- 準備完了の判定（読み込み完了ではなく「操作できる」）:
  - index.html: `await page.waitForFunction(() => window.__diorama && window.__diorama.SIGN_STATS)`
  - sim.html: `await page.waitForFunction(() => window.__sim && document.querySelector('[data-zone], #chTitle'))`
- 既定のビューポートはデスクトップ `1400x860`、スマホは `390x844, hasTouch, isMobile`（playwright.config.js と同じ）。
- 状態は各ブラウザコンテキスト内だけ（sim の作風は `localStorage.simArt`）。新しいコンテキストを毎回作れば並行実行しても干渉しない。共有の dev サーバーやユーザーのブラウザは使わない。
- 外部ネットワークは使わない。読み込み失敗（requestfailed）は必ずバグか画像の欠け。

## Doctor

最初に、そして何かおかしいときに必ず実行する（読み取り専用・約3秒）:

```sh
cd /home/user/city-planning-visualize   # リポジトリ直下
node .claude/skills/verify-city-planning/scripts/doctor.js
```

JSON を出す。`ok: true` かつ終了コード 0 なら操作してよい。見る所:
- `pages["index.html"]`: `legendButtons` 13・`facilityButtons`>0・`controls` が空（欠けたセレクタの一覧）・`problems` が空。
- `pages["sim.html"]`: `zoneButtons` 13・`scenarioCards == scenarios`・`artPicker: true`・`hook` に `state, go, start, choose, path`。
- 終了コード 2 = Playwright/Chromium がない（Launch の初回手順）。1 = ページのエラーかフック・要素の欠け（`problems` / `error` を読む）。

## Drive

Node から Playwright（`require('playwright')`）で操作する。リポジトリ直下で `node - <<'EOF' ... EOF` とすれば `require` が node_modules を見つける。既存の資産:
- `tests/e2e/diorama.spec.js` / `tests/e2e/sim.spec.js`（`npx playwright test <spec> -g "<テスト名>" --project=desktop --workers=1`）。fixture（tests/e2e/fixtures.js）がコンソールエラーでテストを落とす。期待値は `loadData()` で data から計算する。
- `node tools/verify.js [出力先]`（ジオラマの総合チェック）、`node tools/verify-sim.js`（sim）。
- Stryker（`npm run test:mutation:*`）は重い。別の実行が動いていれば走らせない。

安定した取っ手（実在のセレクタ）:
- ジオラマ: `#legend button`（13個、**順番で** 取る）・`#card`・`#cardTitle`・`#card .close`・`#card .neighbors [data-z]`・`#status`（aria-live）・`#facilities button`・`#tags .pin[data-f=<施設id>]`・`#tags .tag`・`#btnZoomIn` `#btnZoomOut` `#btnFit` `#btnXray` `#btnPins` `#btnTags` `#btnColor` `#btnPause`・canvas `#city`。
- フック `window.__diorama`: `select(z)` `selectFac(f)` `selected` `selectedFac` `cam` `fit()` `pickAt(x,y)` `pickZone(x,y)` `toScreen()` `W()` `REP` `ZBLOCKS` `FAC_OBJS` `facAnchor(f)` `neighborsOf(z)` `paused` `setXray(v)`。座標は canvas 内（`#city` の boundingBox を足してクリック）。
- sim: `[data-zone=<A..M>]`・`.sim-slist [data-start=<id>]`・`[data-home]`・`[data-next]`・`[data-prev]`・`[data-choice=<k>]`・`[data-again]`・`.sim-timeline [data-step=<n>]`・`[data-art]`（select）・`.sim-svg .cell[data-r][data-c]`（aria-label が区画の説明）・`#chTitle`・`#simLive`・`.sim-meters .bar[role=meter]`・`.sim-bg`・`.sim-poster a`。
- フック `window.__sim`: `state`（`id zone step choices screen`）・`go(n)`・`start(id, zone)`・`choose(k)`・`path()`。URL ハッシュ `#s=<id>&z=<地域>&c=<章>&ch=<選択,...>` で直接開ける。

操作は利用者の経路（クリック・キー・URL）で行う。フックは「待つ」「状態を読む」「到達しにくい座標を求める」ためにだけ使い、フックで状態を作って証明に代えない（例外は各 feature の Gotchas に明記）。

最小の例（凡例から地域を選んでカードを確かめ、証拠を残す）:

```sh
cd /home/user/city-planning-visualize
RUN=.verify-evidence/$(date +%Y%m%d-%H%M%S)-zone-card
node - "$RUN" <<'EOF'
const path = require('path'), fs = require('fs'), { chromium } = require('playwright');
const out = path.resolve(process.argv[2]); fs.mkdirSync(out, { recursive: true });
(async () => {
  const b = await chromium.launch(), page = await (await b.newContext({ viewport: { width: 1400, height: 860 } })).newPage();
  const problems = []; page.on('pageerror', e => problems.push(e.message)); page.on('console', m => m.type() === 'error' && problems.push(m.text()));
  await page.goto('file://' + path.resolve('index.html'));
  await page.waitForFunction(() => window.__diorama && window.__diorama.SIGN_STATS);
  await page.screenshot({ path: `${out}/01-before.png` });
  await page.locator('#legend button').nth(0).click();                 // 利用者の操作
  await page.locator('#card').waitFor({ state: 'visible' });
  const after = { title: await page.textContent('#cardTitle'), status: await page.textContent('#status'),
    pressed: await page.locator('#legend button').nth(0).getAttribute('aria-pressed'), selected: await page.evaluate(() => window.__diorama.selected) };
  await page.screenshot({ path: `${out}/02-after.png` });
  const r = { feature: 'diorama-zone-card', entry: '#legend button nth(0) click', after, problems, ok: after.title === '第一種低層住居専用地域' && after.selected === 'A' && !problems.length };
  fs.writeFileSync(`${out}/result.json`, JSON.stringify(r, null, 2)); console.log(JSON.stringify(r)); await b.close(); process.exit(r.ok ? 0 : 1);
})();
EOF
```

## Evidence

- 置き場所: リポジトリ直下の `.verify-evidence/<YYYYmmdd-HHMMSS>-<feature>/`（.gitignore 済み）。Cleanup では消さない。
- 1回の証明に残すもの: 操作前と操作後のスクリーンショット、`result.json`（feature ID・使った入口・操作・観測した状態・`problems`）。
- 証明の基準:
  - 利用者の経路で操作する（凡例クリック・キー・URL ハッシュ）。`select()` などフックを呼んだだけでは証明にならない。
  - 操作と結果の状態の両方を記録する（例: `aria-pressed`・`#status`・`location.hash`・`__sim.state`・`cam`）。最後の画面だけでは足りない。
  - 副作用も確かめる: sim は `location.hash` と `localStorage.simArt`、ジオラマは `#status` の読み上げ文とフォーカスの戻り先。
  - コンソールエラー・pageerror・requestfailed が 0 件であること（`__e2e__` の画像欠けだけは想定内）。
  - モックは使わない（外部依存がない）。
- e2e テストで証明するときは、コマンド・終了コード・出力を `result.txt` に保存する（`test-results/` は Playwright が次の実行で消すので証拠置き場にしない）。

## Cleanup

- 自分で `chromium.launch()` したブラウザは `browser.close()` で閉じる（スクリプトの最後・例外時も）。プロセス名で kill しない。止まらなかったら自分が起動した PID だけを止める。
- スクラッチは `test-results/`（Playwright の出力）と、作業用に作った一時ファイルだけ。`rm -rf test-results` は自分が e2e を走らせた場合のみ。
- `.verify-evidence/` は消さない。Cleanup 後に `ls .verify-evidence/<run>` で証拠が残っていることを確認する。
- ブラウザの状態（localStorage）はコンテキストごとに捨てられるので後始末は不要。

## Helpers

- `scripts/doctor.js` — 両ページを開いてエラーとフックを点検し JSON を出す。`node .claude/skills/verify-city-planning/scripts/doctor.js`（リポジトリ直下で。どこから実行しても ROOT はスクリプトの位置から求める）。終了コード 0/1/2。
- 既存: `node tools/verify.js [出力先]`、`node tools/verify-sim.js`、`npx playwright test tests/e2e/<spec> -g "<名前>" --project=desktop --workers=1`。
