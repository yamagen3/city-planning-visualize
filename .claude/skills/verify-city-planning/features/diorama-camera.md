# ジオラマ: カメラ

利用者はジオラマを拡大・縮小・移動して見たい街区に寄り、「全体」で元の全景に戻せる。マウスのホイールとドラッグ、タッチのピンチ、画面サイズの変更にも追従する。

## Sub-features

- `cam-buttons` `#btnZoomIn`（×1.25）・`#btnZoomOut`（÷1.25）・`#btnFit`（全景）。
- `cam-limits` 拡大は 5 倍、縮小は 0.3 倍で止まり、画面中央の地点は動かない。
- `cam-wheel` ホイールで拡大縮小（`zoom × exp(-deltaY × 0.0015)`）。
- `cam-drag` 左ドラッグで移動（地域は選ばない）。
- `cam-pinch` 2本指のピンチで拡大縮小。指が重なっても壊れない。
- `cam-resize` 幅が変われば全体表示し直し、高さだけなら視点を保つ。

## How to get to it (user POV)

- 地図の右上（スマホでは上）の「＋」「−」「全体」ボタン。
- 地図の上でマウスホイール、または左ボタンでドラッグ。
- スマホで2本指ピンチ・1本指ドラッグ。
- ブラウザの窓の大きさを変える・スマホを回転する。

## Driving it with Playwright

Preconditions:

- index.html を開き `SIGN_STATS` を待った直後（全景。`z0 = (await page.evaluate(() => window.__diorama.cam)).zoom`）。
- 状態の読み取り: `const cam = () => page.evaluate(() => window.__diorama.cam)` → `{ zoom, x, y }`。

- **ボタン。** `page.click('#btnZoomIn')` で `zoom ≈ z0*1.25`、`#btnZoomOut` で `z0` に戻る。20回 ZoomIn で `zoom === 5`、30回 ZoomOut で `≈0.3`。`#btnFit` で `≈z0`。
- **中央が動かない。** 中央点 `[w/2, h/2]`（`#city` の getBoundingClientRect）の `pickZone` を拡大前後で比べ同じ。
- **ホイール。** `page.mouse.move(box.x+300, box.y+300); page.mouse.wheel(0, -200)`。`expect.poll(zoom)` が `z0*Math.exp(0.3)` に近い。
- **ドラッグ。** `mouse.down` → `mouse.move(+60, +30, { steps: 5 })` → `mouse.up`。`cam.x/y` が約 +60/+30 動き、`selected === null`。
- **ピンチ。** `browser.newContext({ viewport: { width: 1400, height: 900 }, hasTouch: true })` → `ctx.newCDPSession(page)` → `Input.dispatchTouchEvent` で `touchStart`（1本→2本、同じ点）、`touchMove` で指の間隔 2px にすると `zoom ≈ min(5, z0*2)`。間隔 0 に戻しても `cam` の値がすべて有限。`touchEnd` 後 `#city` に `dragging` がない。
- **リサイズ。** ZoomIn 後 `page.setViewportSize({ width: 1400, height: 820 })` → 50ms 待ち → `zoom` と中央の `pickZone` が不変。`{ width: 1000, height: 820 }` にすると `zoom` が変わる（全景し直し）。
- **証拠。** 各操作の前後の `cam` を `result.json` に、拡大後と全景のスクリーンショット。

## Gotchas

- CDP のタッチは `hasTouch: true` の **デスクトップ幅** のコンテキストでしか pointer イベントとして安定して届かない。`isMobile: true`（mobile プロジェクト）では届かないことがある。`page.touchscreen.tap` は1本指だけ。
- ピンチ用に自分で作ったコンテキストは fixture のエラー収集の外。`page.on('pageerror')` を自分で付け、最後に `ctx.close()`。
- ホイールは非同期に反映される。直後に読まず `expect.poll` で待つ。
- リサイズの反映は次のフレーム。`setViewportSize` 後に少し待つ。
- ドラッグ距離が小さい（数px）とクリック扱いになり地域が選ばれる。
