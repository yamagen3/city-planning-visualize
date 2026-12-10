# ジオラマ: 施設と建物の透かし

利用者は学校・病院・ホテル・パチンコ屋・キャバレー・危険物タンクなど法的に意味のある施設を選ぶと、施設のカード（13地域で建てられるかの表・保護対象施設からの距離）が出る。「建物を透かす」で中高層の建物を半透明にし、奥の街区や施設を選びやすくできる。

## Sub-features

- `fac-list` 右の施設一覧 `#facilities button` から選ぶ・閉じる。
- `fac-pin` 地図上のピン `#tags .pin[data-f=<id>]` から選ぶ（`#btnPins` で表示切替）。
- `fac-map` 地図上の施設の建物をクリックして選ぶ・同じ所で閉じる。
- `fac-card` カードに `#card .matrix .m`（13個）と距離表示。Escape で閉じて元のボタンへフォーカス。
- `fac-xray` `#btnXray` で高い建物を透かす。透けた施設は選べないが、選択中の施設は透けずクリックで閉じられる。
- `fac-rules` 風俗営業等は保護対象施設から100m以上、施設は建てられる地域にだけある（データの整合）。

## How to get to it (user POV)

- 右（スマホでは下）の「施設」一覧のボタンを押す。
- 地図上の施設アイコン（ピン）を押す。
- 地図上の施設の建物をクリックする。
- 地図の上のツールバーの「建物を透かす」「施設」ボタン。

## Driving it with Playwright

Preconditions:

- index.html を開き `SIGN_STATS` を待った直後。施設 ID は js/zones.js の `FACILITIES` のキー（`school, nursery, hospital, park, conbini, farmstand, hotel, pachinko, cabaret, theater, carrepair, dorm, tank`）。
- 建物上の点を探す関数（tests/e2e/diorama.spec.js の `facPoint`）: `facAnchor(f)` の周りを半径 0〜60px で回り、`pickAt(x, y).fac === f` の点を返す。

- **一覧から。** `const btn = page.locator('#facilities button').first(); await btn.focus(); await page.keyboard.press('Enter')`。`__diorama.selectedFac` が真、`#card` 表示、`#cardTitle` にフォーカス、`#card .matrix .m` が13個、`#status` が `<施設名>を表示中`。Escape で閉じて `btn` にフォーカス。
- **ピンから。** `page.click('#tags .pin[data-f="cabaret"]')`。`selectedFac === 'cabaret'`、ピンと一覧ボタンが `aria-pressed="true"`。
- **地図の建物から。** `hotel, school, hospital, tank` について `facPoint` で点を求め `#city` 上をクリック → `selectedFac === f`。同じ点をもう一度で `null`。
- **透かし。** `page.click('#btnXray')` → `aria-pressed="true"`。`hotel, tank, cabaret` は `facPoint` が `null`（透けて選べない）。ピンか一覧で選ぶと `facPoint` が点を返し、そこをクリックで `selectedFac === null`・カード hidden。
- **地域との排他。** 施設選択中に凡例で地域を選ぶと `selectedFac === null`・`selected === <地域>`。
- **証拠。** 透かし前後のスクリーンショット、選択した施設・入口・`#status`・`aria-pressed` を `result.json` に。

## Gotchas

- キャバレーとパチンコ屋の建物は既定の視点では他の建物の陰にあり、`pickAt` が返さない（地図クリックでは選べない）。この2つはピン `#tags .pin[data-f]` か施設一覧で選ぶ。地図クリックの検証対象は `hotel, school, hospital, tank`。
- 施設一覧のボタンには `data-f` がない。`FACILITIES` の並び順（地図にある施設だけ）で `nth` を使うか、ピン側を使う。名前のテキスト一致は部分一致に注意。
- `#btnPins` を OFF にするとピンが消える。`#btnXray` は `__diorama.setXray(v)` でも切り替わるが、`aria-pressed` は変わらない（証明はボタンで）。
- `selectFac` を直接呼ぶのは「透けた施設を選んだ状態」を作る準備にだけ使う（利用者の経路はピン）。
- スマホ横向きでは選んだ施設がカードに隠れないよう視点が動く。座標は選んだ後に求め直す。
