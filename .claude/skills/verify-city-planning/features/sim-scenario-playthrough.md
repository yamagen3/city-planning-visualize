# シミュレーション: 物語の通しプレイ

利用者は sim.html で生まれる用途地域を選び、実在の街を参考にした物語を章ごとに進める。章ごとに年・年齢・5つの指標・3×3 の盤面が変わり、結末で最初と最後の指標を比べる。分岐のある章では道を選べ、2番目以降の生まれの地域では本文や自宅の地域が差し替わる。状態は URL ハッシュに入り、リンクから復元できる。

## Sub-features

- `sim-zone` スタート画面の地域ボタン `[data-zone]`。話が1つなら直接開始、複数なら選択画面（`#z=<地域>`）、0 なら準備中（disabled）、M は説明だけ。
- `sim-list` スタート画面のシナリオ一覧 `.sim-slist [data-start]`（地方ごと）から開始。
- `sim-step` `[data-next]`・`[data-prev]`・年表 `.sim-timeline [data-step]`・キー ← →。
- `sim-end` 結末：比較の指標・夕暮れ（`.sim-stage.dusk`）・`[data-again]`・`[data-home]`。
- `sim-branch` 分岐 `[data-choice=<k>]`。選び直し・選んだ道の印 `.chosen`。
- `sim-alt` 2番目の生まれで家族・本文・自宅の地域が差し替わる。
- `sim-hash` `#s=<id>&z=<地域>&c=<章>&ch=<選択>` から復元、不正値は丸める。戻る／進むで画面を戻す。

## How to get to it (user POV)

- ジオラマ（index.html）から「生まれ選択シミュレーション」へ移るか、sim.html を直接開く。
- 地域ボタンを押す → （複数あれば）シナリオを選ぶ → 「次へ →」で進める。
- スタート画面下のシナリオ一覧から直接選ぶ。
- 共有された URL（ハッシュつき）を開く。

## Driving it with Playwright

Preconditions:

- sim.html を開いた直後（スタート画面、`location.hash === ''`）。期待値は `loadData()` の `SCENARIOS`・`SIM_METERS`・`SIM_BUILDINGS` から計算（tests/e2e/sim.spec.js の `meters()`・`grid()`）。

- **地域から開始。** 話が1つの地域 z で `page.click('[data-zone="<z>"]')` → `#chTitle` が第1章、`.sim-born` に地域名。複数の地域では `location.hash === '#z=<z>'`、`[data-start]` の並びがその地域のシナリオ、`page.click('[data-start="<id>"]')` で `__sim.state` が `{ id, zone: z }`。
- **章を進める。** 各章で `#chTitle`・`.sim-when .yr`（`<year>年`）・`.sim-when .age`・`location.hash === '#s=<id>&z=<zone>&c=<s>'`・`.sim-meters .bar[role=meter]` の `aria-valuenow`・`.sim-svg .cell` の `aria-label`（9区画）を確かめて `page.click('[data-next]')`。最後は `[data-next]` が「結末へ →」。
- **結末。** `#chTitle` が `ending.title`、`#simLive` が `結末：<title>`、`.sim-stage` に `dusk`。`[data-prev]` で最後の章、`[data-again]` で第1章（`c=0`）。
- **キー。** `#s=kunitachi&z=A&c=0` を開き ArrowRight を章数回 → 結末、さらに → は無効。`[data-art]` にフォーカス中や Shift つきは反応しない。
- **年表と履歴。** `.sim-timeline [data-step="4"]` → `[data-step="2"]` → `page.goBack()` でスタート画面（章移動は履歴を積まない）。
- **ハッシュ復元。** `#s=tama&z=D&c=3` → 第4章・`zone === 'D'`。`z=M&c=99` → 先頭の生まれ・結末。`c=-5`・`c=abc` → 0。`#s=nope` → スタート画面。
- **2番目の生まれ（実データ）。** `alt[z].chapters.c1.text` を持つシナリオを `#s=<id>&z=<z>&c=0` で開き `.sim-story .text` と `.family` が差し替え、中央 `.cell[data-r=1][data-c=1]` が `alt[z].homeZone || z`。
- **分岐（架空データ）。** 開いた後 `page.evaluate(sc => SCENARIOS.push(sc), BRANCH)`（BRANCH は sim.spec.js の `__e2e__`）→ `window.__sim.start('__e2e__')` → `[data-next]` → `[data-choice]` が3つで `[data-next]` はない、ArrowRight でも進まない → `page.click('[data-choice="0"]')` で `location.hash === '#s=__e2e__&z=A&c=2&ch=0'`、`__sim.path()` が `{ path: [0,1,2,3], complete: true }`。年表で戻ると `.chosen` が付き、`[data-choice="1"]` で道が入れ替わる。
- **証拠。** 各章のスクリーンショット（少なくとも開始・分岐/途中・結末）と、章ごとの `{ hash, title, meters }` を `result.json` に。

## Gotchas

- 実データのシナリオには分岐（`choices`）がまだない。分岐は架空シナリオ `id: '__e2e__'` を `SCENARIOS` に push して検証する。その画像（`__e2e__.*.webp`）は存在しないので、その読み込み失敗だけは想定内として除外する。
- `__e2e__` は `start()` で始める（push は描画済みのスタート画面に反映されないので一覧からは押せない）。push はページの再読み込みで消える。`page.goto` し直したら push し直す。
- `[data-start]` はスタート画面の一覧と地域ごとの選択画面の両方にある。スタート画面では `.sim-slist [data-start=...]` で絞る。
- 章の移動は `history.replaceState`。`goBack()` は「前の章」ではなく「前の画面」に戻る。
- 同じページで `location.hash` を書き換えると `hashchange` で再描画される。`page.goto` で同じ URL・別ハッシュに移るとページは再読み込みされない場合がある。
- 指標は 0〜100 に丸められる。期待値は data から計算し、ハードコードしない。
