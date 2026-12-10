# 用途地域ミニチュアジオラマ

都市計画法の13の用途地域がつながる架空の街を、アイソメトリックのミニチュアジオラマで眺めながら、地域ごとの特徴を確認できる学習用Webページです。

## 使い方

`index.html` をブラウザで開くだけで動きます（ビルド不要・外部ライブラリなし）。

## 公開（ホスティング）

公開用のファイル（`index.html`・`sim.html`・`css/`・`js/`・`img/`）は `npm run build`（= `node tools/build.js`）で `dist/` に集められます。依存パッケージのインストールは不要で、どの静的ホスティングでも `dist/` をそのまま置けば動きます。パスはすべて相対パスなので、ドメイン直下でもサブパス配下でも動きます。

### Vercel

1. Vercel で「Add New → Project」からこのリポジトリをインポート
2. 設定はそのままで Deploy（`vercel.json` で Framework なし・インストール省略・ビルド `node tools/build.js`・出力 `dist` を指定済み）

以後は `main` への push で本番、ほかのブランチや PR でプレビューが自動で作られます。CLI なら `npx vercel`（本番は `npx vercel --prod`）でも公開できます。

### GitHub Pages

リポジトリの Settings → Pages → Build and deployment の Source を「GitHub Actions」にしてください。`main` に変更が入るたびに `.github/workflows/pages.yml` が同じビルド手順で公開し、`https://yamagen3.github.io/city-planning-visualize/` で見られるようになります。

### そのほか（Netlify・Cloudflare Pages など）

ビルドコマンドに `node tools/build.js`、公開ディレクトリに `dist` を指定してください。

- ドラッグで移動、ホイール／ピンチで拡大縮小
- 街区やラベル、右の一覧から地域を選ぶと、リーダーライン付きの解説カードを表示
- 「色分け」で用途地域の色を強調、「ラベル」で地域名の表示切り替え、「建物を透かす」で高層ビルの裏の街区も選択可能
- 解説カードには、高さ制限の断面図と「似た地域との違い」も表示

## 生まれ選択シミュレーション（`sim.html`）

生まれる用途地域を選ぶと、現実の都市開発を参考にした物語で「あなたの家のまわり」が数十年でどう変わるかを体験できます。北海道・首都圏・中部・北陸・関西・九州・沖縄の17話を収録しています（データは `js/scenarios.js`）。`npm run verify:sim` で全話を結末まで進めて確認します。

家のまわりは2.5次元のジオラマ（光と影・窓・地層・東へ落ちる影）で描き、背景には話ごとのポスターを置いています。ポスターの作風は、街のイメージから連想して決めています（国立＝スイス・タイポグラフィ、練馬＝昔の種袋ラベル、多摩＝ミッドセンチュリー、武蔵小杉・豊洲＝構成主義（ソ連ポスター風）、下北沢＝パンクのコピー誌、富山＝アール・デコの旅行ポスター、大田＝設計図、物流倉庫＝アイソタイプ、京都＝木版、夕張＝フィルム・ノワール、北広島＝昔の野球ポスター、名古屋＝レトロフューチャー、うめきた＝植物図鑑、天神＝ジェット時代の航空広告、菊陽＝回路基板、那覇＝紅型風）。どの街でもノワール・構成主義・シルクスクリーンに切り替えられます（画面の「ポスターの作風」）。ポスターは画像生成モデルを使わず、`tools/posters/make_posters.py`（numpy・Pillow）で「版」を重ねて刷っています。話を追加したら次で作り直してください（`img/sim/{bg,poster,thumb,poster-s}/<id>.<画風>.webp` と、街ごとの画風の一覧 `js/posters.js` を出力。街の既定の画風は `CITY_STYLE` で決めます）。

```
pip install numpy pillow
npm run posters          # = python3 tools/posters/make_posters.py
```

日本語フォントは IPAゴシック・Noto Sans CJK・ヒラギノ・游ゴシック・メイリオなどを自動で探します。見つからないときは `POSTER_FONT=/path/to/font.ttc npm run posters` のように指定してください。

## 街の構成

西の田園住居・低層住宅地 → 中高層住宅 → 住居地域 → 駅前の商業地域 → 東の港の工業地域、と用途が段階的に変わるよう配置しています。
低層住居専用地域・田園住居地域は、商業・準工業・工業・工業専用地域に直接接しないようにし、ページ上で隣接チェックの結果も表示しています。

## 動作確認

```
npm install
npx playwright install chromium
npm run verify   # または node tools/verify.js [出力ディレクトリ]
```

Playwright（Chromium）でPC幅・スマホ幅を開き、コンソールエラー、隣接チェック、看板のはみ出し、全地域のカード表示、街区のクリックしやすさ、キーボード操作、リサイズ時の視点保持、動きを減らす設定を確認します。改善の経緯は `docs/decision-log.tsv` に記録しています。

## ファイル

- `js/zones.js` 用途地域のデータ（目的・建ぺい率・容積率・建てられる用途など）と隣接ルール
- `js/main.js` 街区の生成・描画、車・人・電車・船・煙のアニメーション、選択UI
- `css/style.css` レイアウト
- `js/sim.js`・`js/scenarios.js`・`css/sim.css` 生まれ選択シミュレーション
- `tools/posters/make_posters.py` 背景ポスターの生成（`img/sim/`）
- `tools/build.js` 公開用ファイルを `dist/` に集めるビルド
- `vercel.json` Vercel の設定

※ 内容は学習用の要約です。実際の規制は各自治体の都市計画で確認してください。
