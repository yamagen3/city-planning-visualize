# ジオラマ: 地域の選択とカード

利用者は index.html で13の用途地域のひとつを選ぶと、その地域の解説カード（名前・都市計画法の条項・建てられるもの／建てられないもの・隣り合う地域）が出て、地域が強調される。同じ操作か Escape・× で閉じ、フォーカスは選んだ元へ戻る。

## Sub-features

- `zone-legend` 右の凡例ボタン（13個）で選ぶ・もう一度押して閉じる。
- `zone-map` canvas の街区をクリックして選ぶ・同じ所で閉じる。
- `zone-tag` 地図上の地域名ラベル `#tags .tag` から選ぶ。
- `zone-neighbor` カードの「隣り合う地域」`#card .neighbors [data-z]` から移る。
- `zone-close` Escape・`#card .close` で閉じ、フォーカスが元のボタンへ戻る。
- `zone-nonselect` 右クリックやドラッグでは選ばない。

## How to get to it (user POV)

- index.html を開き、右（スマホでは下）の「用途地域」凡例のボタンを押す。キーボードなら Tab でフォーカスして Enter。
- 地図の街区をクリックする。
- 地図上の地域名ラベルを押す（`#btnTags` が ON のとき）。
- カードの「隣り合う地域」のボタンを押す。

## Driving it with Playwright

Preconditions:

- Doctor が `ok: true`。index.html を開き `window.__diorama.SIGN_STATS` を待った直後（何も選ばれていない、`#card` は hidden）。
- 凡例の並び: `GROUP_ORDER = ['住居系','商業系','工業系'].flatMap(g => ZONE_ORDER.filter(z => ZONES[z].group === g))`。ボタンは `page.locator('#legend button').nth(GROUP_ORDER.indexOf(z))`。

- **凡例で選ぶ。** `await legendBtn('E').focus(); await page.keyboard.press('Enter')`。`#card` が表示、`#cardTitle` が `ZONES.E.name` で、フォーカスされている。`#status` が `<名前>を表示中`、そのボタンだけ `aria-pressed="true"`、`__diorama.selected === 'E'`。
- **カードの中身。** `#card .purpose small` が `都市計画法 第9条第<art>項`、`#card .chip.ok` が `○ <ok>`、`#card .chip.ng` が `× <ng>` の並び。`#card .neighbors [data-z]` の並びが `__diorama.neighborsOf(z)` と一致。
- **閉じる。** `page.keyboard.press('Escape')`。`#card` が hidden、元の凡例ボタンにフォーカス、`aria-pressed="false"`、`#status` が空。`#card .close` のクリックでも閉じ `selected === null`。同じ凡例ボタンをもう一度押しても閉じる。
- **隣接から移る。** カード表示中に `page.click('#card .neighbors [data-z="<n>"]')`。`#cardTitle` が `ZONES[n].name`、`selected === n`。
- **地図クリック。** 点は `page.evaluate(z => { const d = window.__diorama, r = d.REP[z]; return d.toScreen(...d.W(r.x, r.y, 0)); }, z)` で求め、`pickZone(x, y) === z` を確かめてから `page.mouse.click(box.x + x, box.y + y)`（box は `#city`）。カードが出て、同じ点をもう一度クリックで閉じる。
- **選ばない操作。** 同じ点を `{ button: 'right' }` でクリック、または `mouse.down` → 60px 移動 → `mouse.up`。`selected === null` のまま（ドラッグ中は `#city` に `dragging` クラス）。
- **証拠。** 操作前・操作後のスクリーンショット、`{ title, status, pressed, selected, focused }` を `result.json` に。

## Gotchas

- 凡例ボタンを `hasText` や `getByRole({ name })` で取らない。「工業地域」は「準工業地域」「工業専用地域」の部分文字列なので別のボタンに当たる。`nth(index)` で取る。
- `#cardTitle` はカードを開くまで DOM にない（カードの中身は選ぶたびに作り直される）。存在チェックは開いてから。
- 地図クリックの点は高い建物やラベル・ピンに隠れることがある。`REP[z]` の点を使い、クリック前に `pickZone` で地域を確かめる。
- `__diorama.select(z)` で開いたカードは「利用者が選んだ」証明にならない。フォーカスの戻り先（`returnFocus`）も設定されない。
- 開いた直後は自動で動く（車・電車）。スクリーンショットを比べるなら `#btnPause` を押すか `page.emulateMedia({ reducedMotion: 'reduce' })` で止める。
