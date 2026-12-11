# 用途地域ジオラマ 検証マップ

このディレクトリは、index.html（ジオラマ）と sim.html（生まれ選択シミュレーション）の利用者から見た動作を検証するための、保守される正本。操作の前にこの索引を読み、該当する feature ファイルを手順として使う。

## 前提（ベースライン）

- リポジトリ直下で `node .claude/skills/verify-city-planning/scripts/doctor.js` が `ok: true`・終了コード 0。
- ページは `file://` で開く。サーバーは不要。毎回新しいブラウザコンテキスト（デスクトップ 1400x860）から始める。
- 準備完了: index.html は `window.__diorama.SIGN_STATS` が真、sim.html は `window.__sim` と `[data-zone]` または `#chTitle` がある。
- 期待値はハードコードせず、data（js/zones.js・js/scenarios.js・js/posters.js）から求める。tests/e2e/fixtures.js の `loadData()` が Node 側で読める。

## 操作の決まり

- 利用者の経路（クリック・キー・URL ハッシュ・ビューポート変更・タッチ）で操作する。フック（`window.__diorama` / `window.__sim`）は待機・状態の読み取り・座標計算に使う。フックで状態を作るのは各 Gotchas に書いた例外だけ。
- 凡例ボタンは `#legend button` を **順番** で取る（テキスト一致は使わない）。
- canvas の座標は `#city` 内の座標。クリックするときは `#city` の boundingBox の x, y を足す。
- コンソールエラー・pageerror・requestfailed を集め、0 件を合格条件に含める。

## 証拠と未到達の報告

- 証拠は `.verify-evidence/<YYYYmmdd-HHMMSS>-<feature>/` に置く（Cleanup で消さない）。
- 操作前・操作後のスクリーンショットと `result.json`（feature ID・入口・操作・観測した状態・problems）を残す。
- 到達できなかった入口は、試したコマンドと満たせなかった前提を報告する。別の入口で代わりに確かめたものを「検証済み」と書かない。

## 各 feature ファイルの形

H1 のタイトルと利用者から見た動作の1段落のあと、次の4つの H2 をこの順で置く。

1. `Sub-features` — 短い ID と1行の説明。
2. `How to get to it (user POV)` — 利用者の入口をすべて。
3. `Driving it with Playwright` — `Preconditions:` から始め、操作・コード・観測できる結果を組にした箇条書き。
4. `Gotchas` — 検証を無駄にしたり無効にしたりする罠。

## Features

- [ジオラマ: 地域の選択とカード](./diorama-zone-card.md) — 凡例・地図クリック・ラベル・隣接地域リンク・閉じ方・フォーカスの戻り。
- [ジオラマ: カメラ](./diorama-camera.md) — 拡大・縮小・全体・ホイール・ドラッグ・ピンチ・リサイズ。
- [ジオラマ: 施設と建物の透かし](./diorama-facilities-xray.md) — 施設一覧・ピン・地図上の建物・距離表示・透かし。
- [シミュレーション: 物語の通しプレイ](./sim-scenario-playthrough.md) — 地域選び・章送り・年表・キー操作・分岐・別の生まれ・ハッシュ復元。
- [シミュレーション: ポスターの作風](./sim-poster-art.md) — 作風の選択・保存・既定への戻り・結末のポスター。
