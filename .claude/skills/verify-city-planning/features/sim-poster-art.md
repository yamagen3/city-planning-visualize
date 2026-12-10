# シミュレーション: ポスターの作風

利用者は物語の背景と結末のポスターの画風（シルクスクリーン・木版・ノワールなど）を選べる。選んだ作風はブラウザに保存され、その作風がない街では街の既定の作風に戻る。結末ではポスター画像を表示し、保存リンクを出す。

## Sub-features

- `art-options` `[data-art]` の選択肢は「街に合わせる（<既定名>）」（`auto`）＋その街にある作風。スタート画面では全部の街に共通の作風だけ。
- `art-select` 選ぶと `.sim-bg` の背景画像が `img/sim/bg/<id>.<作風>.webp` に替わり、select にフォーカスが残る。
- `art-persist` `localStorage.simArt` に保存し、次に開いたときも使う。
- `art-fallback` 作風がない街では `SIM_ART.cities[id].def` に戻り、select は `auto`。
- `art-poster` 結末の `.sim-poster img` と保存リンク `.sim-poster a`（`href` と `download`）。

## How to get to it (user POV)

- sim.html で物語を始め、画面の「ポスターの作風」セレクトを変える。
- スタート画面の同じセレクト。
- 結末まで進み、ポスターの画像と保存リンクを見る。

## Driving it with Playwright

Preconditions:

- 新しいコンテキスト（`localStorage.simArt` が空）で `sim.html#s=kunitachi&z=A&c=0` を開いた直後。期待値は `loadData().SIM_ART`（`names`・`cities[id].def`・`cities[id].has`）。

- **既定。** `.sim-bg` の `style.backgroundImage` に `bg/kunitachi.<def>.webp`。`[data-art] option` の値が `['auto', ...cities.kunitachi.has]`、`option[value=auto]` が `街に合わせる（<names[def]>）`。
- **選ぶ。** `page.selectOption('[data-art]', 'noir')`。背景が `bg/kunitachi.noir.webp`、`[data-art]` にフォーカス、`localStorage.getItem('simArt') === 'noir'`。
- **ない街。** `swiss` を持たない街 `other` を探し、`selectOption('swiss')` のあと `other` を始める（スタート画面に戻って一覧から、または `#s=<other>` を開く）。背景が `bg/<other>.<def>.webp`、`[data-art]` の値が `auto`。
- **結末のポスター。** 結末まで進める（`[data-next]` を繰り返すか `c=99`）。`.sim-poster a` の `href` が `img/sim/poster/<id>.<作風>.webp`、`download` が `<id>-<作風>-poster.webp`、`.sim-poster img` の `naturalWidth > 0`。
- **スタート画面。** `[data-home]` で戻ると選択肢は全街共通の作風だけ。
- **証拠。** 作風を変える前後のスクリーンショットと結末のポスター、`{ art, bg, simArt, href, download }` を `result.json` に。

## Gotchas

- `localStorage` はコンテキストに残る。同じコンテキストで続けて検証すると前の作風が効いている。毎回新しいコンテキストで始める。
- 選択の反映は再描画を伴い、select 要素が作り直される。古い ElementHandle を使い回さず locator で取り直す。
- `[data-art]` にフォーカスがあると ← → キーで章が進まない（キー操作の検証と混ぜるときに注意）。
- 画像は js/posters.js（自動生成）と img/sim/ にある。作風を追加したのに画像がないと requestfailed になる。画像の生成（`npm run posters`）は Python 環境が要るので、検証では行わない。
