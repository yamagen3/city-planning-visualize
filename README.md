# 用途地域ミニチュアジオラマ

都市計画法の13の用途地域がつながる架空の街を、アイソメトリックのミニチュアジオラマで眺めながら、地域ごとの特徴を確認できる学習用Webページです。

## 使い方

`index.html` をブラウザで開くだけで動きます（ビルド不要・外部ライブラリなし）。GitHub Pages でもそのまま公開できます。

公開する場合は、リポジトリの Settings → Pages → Build and deployment の Source を「GitHub Actions」にしてください。`main` に変更が入るたびに `.github/workflows/pages.yml` が `index.html`・`css/`・`js/` を公開し、`https://yamagen3.github.io/city-planning-visualize/` で見られるようになります。

- ドラッグで移動、ホイール／ピンチで拡大縮小
- 街区やラベル、右の一覧から地域を選ぶと、リーダーライン付きの解説カードを表示
- 「色分け」で用途地域の色を強調、「ラベル」で地域名の表示切り替え、「建物を透かす」で高層ビルの裏の街区も選択可能
- 解説カードには、高さ制限の断面図と「似た地域との違い」も表示

## 街の構成

西の田園住居・低層住宅地 → 中高層住宅 → 住居地域 → 駅前の商業地域 → 東の港の工業地域、と用途が段階的に変わるよう配置しています。
低層住居専用地域・田園住居地域は、商業・準工業・工業・工業専用地域に直接接しないようにし、ページ上で隣接チェックの結果も表示しています。

## 日本の都市モード（試作）

`index.html?city=<id>` で、実在の政令市の用途地域の面積比を模式的に再現したジオラマを表示します（`index.html` だけなら従来の架空の街）。画面上部のチップで切り替えられます。

| id | 都市 |
| --- | --- |
| `sapporo` | 札幌市（海に面した都心がないため、海・港・船は描きません） |
| `yokohama` | 横浜市 |
| `nagoya` | 名古屋市 |
| `osaka` | 大阪市（出典の表に第一種・第二種低層住居専用地域の記載なし） |
| `fukuoka` | 福岡市 |

- 11×7＝77街区に、各地域の面積比を最大剰余法で割り当てます（面積比0.3%以上の地域は最低1街区、0.3%未満は省略）。出典の表には5都市とも田園住居地域の記載がないため、表示しません。
- **配置は模式図です。** 都心（駅）から外へ商業→住居系、工業側（海のある都市は東端。海の向きも模式的です）から内へ工業専用→工業→準工業の順に置き、隣接ルール（`ADJ_RULES`）に違反しないよう入れ替えています。面積の比率だけが実データです。
- 学校・保育所・病院・キャバレー・パチンコ店などの位置は、建築可否と100m以上の距離条件を満たすように街区を選びます（パチンコ店は近隣商業地域を優先し、置けないときだけ二住）。
- 右のパネルに、13地域の面積（ha・%）と街区数、出典リンク、特徴メモを表示します。特徴メモ（海の方角・都心の駅など）は一般的な知識で、出典の数値ではありません。
- 実装は `js/cities.js`（都市データ・レイアウト生成・パネル表示）。`js/main.js` はそこで作る設定（`CFG`）を読んで描画します。

### 面積データの出典

| 都市 | 時点 | 出典 | 備考 |
| --- | --- | --- | --- |
| 札幌市 | 2025-03-07 | [札幌市「用途地域」](https://www.city.sapporo.jp/keikaku/toshikei/02youto.html) | 密度区分ごとの面積を合計（数値は出典の表から集計） |
| 横浜市 | 2019-11-30 | [市会の資料PDF](https://www.city.yokohama.lg.jp/shikai/kiroku/katsudo/r1/kenchiku2019R01.files/j7-20191213-kc-51.pdf)／割合の照合：[基礎調査（2021-03）](https://es.city.yokohama.lg.jp/business/bunyabetsu/kenchiku/toshikeikaku/yoko/sankou/kisocho02.files/0160_20230421.pdf) | |
| 名古屋市 | 日付の記載なし | [用途地域の変更計画書](https://www.city.nagoya.jp/_res/projects/default_project/_page_/001/025/959/1019youtochiiki_keikakusho.pdf) | |
| 大阪市 | 2026年（令和8年度の変更案） | [計画書](https://www.city.osaka.lg.jp/toshikeikaku/cmsfiles/contents/0000685/685212/keikakuyouto.pdf)／[資料](https://www.city.osaka.lg.jp/hodoshiryo/cmsfiles/contents/0000680/680926/260626_youto_siryo.pdf) | 変更案の数値。低層住居専用・田園住居の記載なし |
| 福岡市 | 令和6年4月1日時点（市街化区域の合計） | [建築行政年報 令和5年度（BODIK）](https://data.bodik.jp/dataset/55df84bd-0e62-4d45-984c-a9b37d619220/resource/5c8e993b-1aea-451c-b12e-478114e37423/download) | 建築行政年報（令和5年度）の表から転記 |

## 動作確認

```
npm install
npx playwright install chromium
npm run verify   # または node tools/verify.js [出力ディレクトリ]
# Chromium の場所を指定する場合: CHROMIUM_PATH=/path/to/chrome npm run verify
```

Playwright（Chromium）でPC幅・スマホ幅を開き、架空の街と5都市（面積比と街区数の一致、隣接、施設の距離、凡例とカードの表示など）について、コンソールエラー、隣接チェック、看板のはみ出し、全地域のカード表示、街区のクリックしやすさ、キーボード操作、リサイズ時の視点保持、動きを減らす設定を確認します。改善の経緯は `docs/decision-log.tsv` に記録しています。

## ファイル

- `js/zones.js` 用途地域のデータ（目的・建ぺい率・容積率・建てられる用途など）と隣接ルール
- `js/cities.js` 日本の都市モード（都市データ・レイアウト生成・施設の街区選定・パネル表示）
- `js/main.js` 街区の生成・描画、車・人・電車・船・煙のアニメーション、選択UI
- `css/style.css` レイアウト

※ 内容は学習用の要約です。実際の規制は各自治体の都市計画で確認してください。
