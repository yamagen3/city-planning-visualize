'use strict';
/*
 * 日本の都市モード（試作）
 *   index.html?city=<id> で、政令市の用途地域の面積比を模式的に再現したジオラマを表示します。
 *   パラメータなしは従来どおりの「架空の街」です。
 *
 * このファイルの内容
 *   1. 都市データ（面積は各自治体の公表資料の数値のみ。地理メモは一般的な知識で、出典の数値ではありません）
 *   2. レイアウト生成（決定的：同じ入力なら毎回同じ配置）
 *   3. 施設（学校・病院・キャバレー等）を置く街区の選定
 *   4. ページ上部の切り替え・都市パネルの表示
 * main.js は、ここで作る設定（CFG）を読んで描画します。
 * 依存：zones.js の ZONES / ZONE_ORDER / ADJ_RULES
 */

/* ============================================================
 * 1. 都市データ
 * ============================================================ */
// areas の単位は ha。0 は「出典の表に記載なし」、null は「不明」（今回の5都市に null はなし）。
const CITIES = {
  sapporo: {
    id: 'sapporo', name: '札幌市', pref: '北海道',
    source: { label: '札幌市「用途地域」', url: 'https://www.city.sapporo.jp/keikaku/toshikei/02youto.html', date: '2025-03-07' },
    sourceNote: '密度区分ごとの面積を合計しています（数値は出典の表から集計）。',
    areas: { A: 8186, B: 475, H: 0, C: 1381, D: 2576, E: 4416.1, F: 495.0, G: 1156, I: 2652, J: 831, K: 2264, L: 364, M: 238 },
    total: 25034.1,
    geo: { sea: null, industry: 'NE', station: '札幌', notes: ['都心は札幌駅・大通周辺です。', '市の中心部は海に面していません（石狩湾は北西です）。', '工業系は市の東部などに分布しています。'] }
  },
  yokohama: {
    id: 'yokohama', name: '横浜市', pref: '神奈川県',
    source: { label: '横浜市（市会の資料PDF）', url: 'https://www.city.yokohama.lg.jp/shikai/kiroku/katsudo/r1/kenchiku2019R01.files/j7-20191213-kc-51.pdf', date: '2019-11-30' },
    source2: { label: '割合の照合用（横浜市 基礎調査）', url: 'https://es.city.yokohama.lg.jp/business/bunyabetsu/kenchiku/toshikeikaku/yoko/sankou/kisocho02.files/0160_20230421.pdf', date: '2021-03' },
    areas: { A: 13702, B: 174, H: 0, C: 2682, D: 1765, E: 4618, F: 527, G: 1490, I: 1428, J: 1928, K: 1843, L: 1700, M: 1852 },
    total: 33709,
    geo: { sea: 'E', industry: 'E', station: '横浜', notes: ['海は東〜南東（東京湾）で、港は山下・みなとみらい周辺です。', '工業系は鶴見・金沢などの臨海部に多く分布しています。', '都心は横浜駅周辺です。'] }
  },
  nagoya: {
    id: 'nagoya', name: '名古屋市', pref: '愛知県',
    source: { label: '名古屋市 用途地域の変更計画書', url: 'https://www.city.nagoya.jp/_res/projects/default_project/_page_/001/025/959/1019youtochiiki_keikakusho.pdf', date: '日付の記載なし' },
    areas: { A: 4981, B: 88, H: 0, C: 1001, D: 1953, E: 7193, F: 3127, G: 314, I: 2558, J: 2287, K: 3553, L: 2555, M: 648 },
    total: 30258,
    geo: { sea: 'E', industry: 'E', station: '名古屋', notes: ['港は南〜南西（名古屋港・伊勢湾）にあります。', '工業系は南〜南西の臨海部に多く分布しています。', '都心は名古屋駅・栄周辺です。'] }
  },
  osaka: {
    id: 'osaka', name: '大阪市', pref: '大阪府',
    source: { label: '大阪市 令和8年度 用途地域の変更案（計画書）', url: 'https://www.city.osaka.lg.jp/toshikeikaku/cmsfiles/contents/0000685/685212/keikakuyouto.pdf', date: '2026年（令和8年度の変更案）' },
    source2: { label: '大阪市 変更案の資料', url: 'https://www.city.osaka.lg.jp/hodoshiryo/cmsfiles/contents/0000680/680926/260626_youto_siryo.pdf', date: '2026年' },
    sourceNote: '数値は変更案の資料のものです。この資料の表には第一種・第二種低層住居専用地域と田園住居地域の記載がありません。',
    areas: { A: 0, B: 0, H: 0, C: 359, D: 2045, E: 5271, F: 1201, G: 350, I: 579, J: 3777, K: 4642, L: 922, M: 1999 },
    total: 21145,
    geo: { sea: 'E', industry: 'E', station: '大阪', notes: ['海は西（大阪湾）です。', '工業系は西〜南西の湾岸（此花・住之江・大正など）に多く分布しています。', '都心は梅田（大阪駅）と難波周辺です。'] }
  },
  fukuoka: {
    id: 'fukuoka', name: '福岡市', pref: '福岡県',
    source: { label: '福岡市 建築行政年報 令和5年度（BODIK オープンデータ）', url: 'https://data.bodik.jp/dataset/55df84bd-0e62-4d45-984c-a9b37d619220/resource/5c8e993b-1aea-451c-b12e-478114e37423/download', date: '令和6年4月1日時点（市街化区域の合計。年の列は推定）' },
    sourceNote: '建築行政年報（令和5年度）の表から転記しています。',
    areas: { A: 4088, B: 10, H: 0, C: 2410, D: 345, E: 3348, F: 1575, G: 166, I: 333, J: 1485, K: 2011, L: 574, M: 43 },
    total: 16388,
    geo: { sea: 'E', industry: 'E', station: '博多', notes: ['海は北（博多湾）です。', '都心は博多駅・天神周辺です。'] }
  }
};
const CITY_ORDER = ['sapporo', 'yokohama', 'nagoya', 'osaka', 'fukuoka'];

/* ============================================================
 * 2. レイアウト生成
 * ============================================================ */
// main.js は駅・鉄道の位置をリテラル（28 / 26 / 15）で持つ。stationCol=5・railRow=3 を変えるときは main.js も直すこと
const GRID = { cols: 11, rows: 7, railRow: 3, stationCol: 5 };   // 11×7 = 77街区。鉄道は railRow 行の北側の道路、駅は railRow 行・stationCol 列
const MIN_RATIO = 0.003;       // 面積比がこれ以上なら最低1街区
const MIN_GAP = 10.6;          // 風俗営業等と保護対象施設の最小距離（マス。1マス≒10m。100mより少し余裕を持たせる）
const INDUSTRY_DIR = { E: [1, 0], NE: [1, -1], N: [0, -1], SE: [1, 1], S: [0, 1], SW: [-1, 1], W: [-1, 0], NW: [-1, -1] };

// 面積比 × 総街区数 を最大剰余法で整数にする（比率0.3%未満・面積0の地域は0街区、それ以外は最低1街区）
function apportion(areas, N) {
  const total = ZONE_ORDER.reduce((s, z) => s + (areas[z] || 0), 0);
  if (!(total > 0)) throw new Error('面積データがありません');
  const elig = ZONE_ORDER.filter(z => areas[z] > 0 && areas[z] / total >= MIN_RATIO);
  const sum = elig.reduce((s, z) => s + areas[z], 0);
  const share = {}, count = {};
  ZONE_ORDER.forEach(z => { share[z] = elig.includes(z) ? areas[z] / sum * N : 0; count[z] = elig.includes(z) ? Math.max(1, Math.floor(share[z])) : 0; });
  const tot = () => elig.reduce((s, z) => s + count[z], 0);
  const lack = z => share[z] - count[z];
  while (tot() < N) count[elig.reduce((b, z) => (lack(z) > lack(b) ? z : b), elig[0])]++;
  while (tot() > N) { const cand = elig.filter(z => count[z] > 1); count[cand.reduce((b, z) => (lack(z) < lack(b) ? z : b), cand[0])]--; }
  return count;
}

// 隣り合ってはいけない組み合わせ（ADJ_RULES は片方向の定義なので両方向を見る）
const conflict = (u, v) => ADJ_RULES.some(r => (r.a.includes(u) && r.b.includes(v)) || (r.a.includes(v) && r.b.includes(u)));

function seededRng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

function layoutZones(city, counts) {
  const { cols, rows, railRow, stationCol } = GRID, N = cols * rows;
  const cx = stationCol, cy = railRow - 0.5;               // 都心（駅のすぐ北の線路）
  const [dx, dy] = INDUSTRY_DIR[city.geo.industry] || INDUSTRY_DIR.E;
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    cells.push({
      r, c, i: r * cols + c, dc: Math.hypot(c - cx, r - cy),
      ind: (dx * (c - (cols - 1) / 2) / ((cols - 1) / 2) + dy * (r - (rows - 1) / 2) / ((rows - 1) / 2)) / (Math.abs(dx) + Math.abs(dy))   // 工業側の辺に近いほど 1
    });
  }
  const dmax = Math.max(...cells.map(k => k.dc));
  const at = new Array(N).fill(null), station = railRow * cols + stationCol;
  const left = Object.assign({}, counts);
  at[station] = 'J'; left.J--;
  const take = (z, cmp) => cells.filter(k => !at[k.i]).sort((a, b) => cmp(a, b) || a.i - b.i).slice(0, left[z]).forEach(k => { at[k.i] = z; });
  const byDc = (a, b) => a.dc - b.dc;
  const portRow = railRow - 1, byInd = (a, b) => b.ind - a.ind || Math.abs(a.r - portRow) - Math.abs(b.r - portRow) || b.dc - a.dc;
  // 都心 → 外へ：商業、近隣商業。工業側 → 内へ：工専、工業、準工業。残りは都心に近い順に 準住居・二住・一住・二中高・一中高・二低層・一低層・田園
  take('J', byDc); take('I', byDc);
  take('M', byInd); take('L', byInd);
  take('K', (a, b) => (b.ind - 0.3 * b.dc / dmax) - (a.ind - 0.3 * a.dc / dmax));
  ['G', 'F', 'E', 'D', 'C', 'B', 'A', 'H'].forEach(z => take(z, byDc));

  // 修復：ADJ_RULES に違反する隣接を、街区の入れ替えで解消する（配置の理想からのずれが小さい入れ替えを優先）
  const feat = (z, k) => (z === 'K' || z === 'L' || z === 'M' ? k.ind : k.dc / dmax);
  const mean = {};
  ZONE_ORDER.forEach(z => { const ks = cells.filter(k => at[k.i] === z); if (ks.length) mean[z] = ks.reduce((s, k) => s + feat(z, k), 0) / ks.length; });
  // 高い建物（商業・工業）の手前（南・東）に置かれると、奥の街区が隠れて選びにくい。街区数の少ない地域ほどこれを避ける
  const TALL = 'JLM', FRONT = [[1, 0], [0, 1], [1, 1]];
  const zoneOf = (r, c) => (r < rows && c < cols ? at[r * cols + c] : null);
  const hidden = (z, k) => z === 'J' || TALL.includes(z) ? 0 : FRONT.reduce((n, [dr, dc]) => n + (TALL.includes(zoneOf(k.r + dr, k.c + dc)) ? 1 : 0), 0) / (counts[z] || 1);
  const cost = (z, k) => (feat(z, k) - mean[z]) ** 2 * (z === 'K' || z === 'L' || z === 'M' ? 4 : 1) + 1.5 * hidden(z, k);
  const nbr = i => { const r = (i / cols) | 0, c = i % cols, o = []; if (r > 0) o.push(i - cols); if (r < rows - 1) o.push(i + cols); if (c > 0) o.push(i - 1); if (c < cols - 1) o.push(i + 1); return o; };
  const NB = cells.map(k => nbr(k.i));
  // 入れ替えで費用が変わる街区：2つのセルと、その北・西・北西（手前に高い建物が来ると隠れる街区）
  const affected = (a, b) => [...new Set([a, b].flatMap(i => { const r = (i / cols) | 0, c = i % cols; return [i, ...FRONT.map(([dr, dc]) => (r - dr >= 0 && c - dc >= 0 ? (r - dr) * cols + c - dc : -1)).filter(j => j >= 0)]; }))];
  const viol = (a, b) => { let n = 0; for (const i of [a, b]) for (const j of NB[i]) if (conflict(at[i], at[j]) && (j !== a && j !== b || j > i)) n++; return n; };
  const total = () => { let n = 0; for (let i = 0; i < N; i++) for (const j of NB[i]) if (j > i && conflict(at[i], at[j])) n++; return n; };
  const swap = (a, b) => { const t = at[a]; at[a] = at[b]; at[b] = t; };
  const rnd = seededRng(7);
  let best = at.slice(), bestV = total();
  for (let round = 0; round < 400; round++) {
    for (let pass = 0; pass < 200; pass++) {
      let improved = false;
      for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) {
        if (a === station || b === station || at[a] === at[b]) continue;
        const aff = affected(a, b);
        const before = viol(a, b), c0 = aff.reduce((s, i) => s + cost(at[i], cells[i]), 0);
        swap(a, b);
        const after = viol(a, b), c1 = aff.reduce((s, i) => s + cost(at[i], cells[i]), 0);
        if ((after - before) * 50 + (c1 - c0) < -1e-9) improved = true; else swap(a, b);
      }
      if (!improved) break;
    }
    const v = total();
    if (v <= bestV) { bestV = v; best = at.slice(); }
    if (v === 0) break;
    // 行き詰まったら、違反しているセルをランダムな相手と入れ替えて再挑戦（乱数は固定シード）
    const bad = cells.filter(k => k.i !== station && NB[k.i].some(j => conflict(at[k.i], at[j])));
    if (bad.length) { let b; do { b = (rnd() * N) | 0; } while (b === station); swap(bad[(rnd() * bad.length) | 0].i, b); }
  }
  for (let i = 0; i < N; i++) at[i] = best[i];
  return { at, cells, station };
}

/* ============================================================
 * 3. 施設を置く街区の選定
 * ============================================================ */
const ox = c => c * 5 + 1, oy = r => r * 5 + 1;           // 街区の原点（main.js の PITCH=5 と同じ）
const rectGap = (a, b) => Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.d), b.y - (a.y + a.d)));
// 保護対象施設の敷地（main.js の GEN の site と同じ）と、風俗営業等の建物の位置（GEN の座標と同じ）
const siteBlock = k => ({ x: ox(k.c), y: oy(k.r), w: 4, d: 4 });
const siteNursery = k => ({ x: ox(k.c), y: oy(k.r), w: 2, d: 2 });
const cabaretRect = k => ({ x: ox(k.c) + 2.3, y: oy(k.r) + 2.3, w: 1.5, d: 1.5 });
const pachinkoRectI = k => ({ x: ox(k.c) + 1.96, y: oy(k.r) + 3.0, w: 1.84, d: 0.86 });   // 近隣商業の街区（main.js の GEN.I）
const pachinkoRectJ = k => ({ x: ox(k.c) + 2.3, y: oy(k.r) + 2.3, w: 1.5, d: 1.4 });   // 商業の街区（GEN.J の既定の街区）
const pachinkoRect = k => ({ x: ox(k.c) + 0.2, y: oy(k.r) + 0.3, w: 1.7, d: 1.4 });

function chooseSpecials(city, layout, counts) {
  const { cells, at, station } = layout, { cols, railRow } = GRID;
  const dmax = Math.max(...cells.map(k => k.dc));
  const of = z => cells.filter(k => at[k.i] === z);
  const quiet = k => k.dc / dmax - 0.6 * Math.max(0, k.ind);      // 都心・工業側から離れているほど静か
  const prefer = zs => zs.flatMap(z => of(z).sort((a, b) => quiet(b) - quiet(a) || a.i - b.i));
  const key = k => k.r + ',' + k.c;
  const sp = { station: key(cells[station]), school: null, nursery: null, hospital: null, park: null, cabaret: null, dept: null, tall: null, super: null, dorm: null, farmstand: null, pachinko: [], tank: [] };

  const J = of('J').filter(k => k.i !== station), F = of('F'), I = of('I');
  const schools = prefer(['A', 'B', 'C', 'D', 'E']), nurseries = prefer(['B', 'E', 'C', 'D', 'A', 'F', 'G']), hospitals = prefer(['C', 'D', 'E', 'F', 'G']);
  // 学校・保育所・病院の組み合わせのうち、キャバレー（商業地域）とパチンコ店（二住）を距離条件どおり置けるものを選ぶ
  const evalCombo = (s, n, h) => {
    const sites = [siteBlock(s), siteNursery(n), siteBlock(h)];
    const far = rc => Math.min(...sites.map(st => rectGap(rc, st)));
    const cab = J.map(k => ({ k, g: far(cabaretRect(k)) })).filter(x => x.g >= MIN_GAP).sort((a, b) => b.g - a.g || a.k.i - b.k.i)[0] || null;   // 保護対象から最も遠い商業地域
    // パチンコ店は近隣商業 → 商業 → 二住 の順に優先（条例で住居系での営業を禁じる自治体が多いため）
    const byDc = (a, b) => a.dc - b.dc || a.i - b.i;
    let pach = I.filter(k => far(pachinkoRectI(k)) >= MIN_GAP).sort(byDc);
    if (!pach.length) {   // 次に、百貨店・超高層・キャバレー・駅以外の商業地域（main.js の GEN.J の既定の街区）
      const spare = J.filter(k => !cab || k !== cab.k).sort(byDc).slice(2);
      pach = spare.filter(k => far(pachinkoRectJ(k)) >= MIN_GAP);
    }
    if (!pach.length) pach = F.filter(k => far(pachinkoRect(k)) >= MIN_GAP).sort(byDc);
    return { cab: cab && cab.k, pach, score: (J.length ? (cab ? 2 : 0) : 2) + ((I.length || F.length) ? (pach.length ? 1 : 0) : 1) };
  };
  let pickC = null;
  const search = K => {
    const S = schools.slice(0, K), Nn = nurseries.slice(0, K), H = hospitals.slice(0, K), combos = [];
    S.forEach((s, i) => Nn.forEach((n, j) => H.forEach((h, l) => { if (s !== n && s !== h && n !== h) combos.push({ s, n, h, rank: i + j + l }); })));
    combos.sort((a, b) => a.rank - b.rank);
    for (const cb of combos) { const e = evalCombo(cb.s, cb.n, cb.h); if (!pickC || e.score > pickC.e.score) pickC = { cb, e }; if (e.score === 3) return; }
  };
  if (schools.length && nurseries.length && hospitals.length) { search(6); if (!pickC || pickC.e.score < 3) search(60); }
  // 施設を置ける地域が足りない都市（例：病院を置ける地域がない）では、その施設を置かない
  if (pickC) {
    const { cb, e } = pickC;
    sp.school = key(cb.s); sp.nursery = key(cb.n); sp.hospital = key(cb.h);
    if (e.cab) sp.cabaret = key(e.cab);
    sp.pachinko = e.pach.slice(0, 3).map(key);
  }
  const used = new Set([sp.school, sp.nursery, sp.hospital]);
  const park = prefer(['A', 'B', 'C', 'D', 'E']).find(k => !used.has(key(k)));
  if (park) sp.park = key(park);
  // 駅の近くの商業地域に百貨店と超高層ビル（キャバレーの街区は除く）
  const restJ = J.filter(k => key(k) !== sp.cabaret).sort((a, b) => a.dc - b.dc || a.i - b.i);
  if (restJ[0]) sp.dept = key(restJ[0]);
  if (restJ[1]) sp.tall = key(restJ[1]);
  const D = of('D').sort((a, b) => a.dc - b.dc || a.i - b.i); if (D[0]) sp.super = key(D[0]);
  const L = of('L').sort((a, b) => a.ind - b.ind || a.i - b.i); if (L[0]) sp.dorm = key(L[0]);
  sp.tank = of('M').sort((a, b) => b.ind - a.ind || a.i - b.i).slice(0, 2).map(key);
  const H = of('H'); if (H[0]) sp.farmstand = key(H[0]);
  return sp;
}

function bbox(cells, at, zs) {
  const ks = cells.filter(k => zs.includes(at[k.i]));
  return ks.length ? { c0: Math.min(...ks.map(k => k.c)), c1: Math.max(...ks.map(k => k.c)), r0: Math.min(...ks.map(k => k.r)), r1: Math.max(...ks.map(k => k.r)) } : null;
}

function buildCityConfig(city) {
  const { cols, rows, railRow, stationCol } = GRID, N = cols * rows;
  const counts = apportion(city.areas, N);
  const layout = layoutZones(city, counts);
  const { at, cells } = layout;
  const rowsStr = [];
  for (let r = 0; r < rows; r++) rowsStr.push(at.slice(r * cols, (r + 1) * cols).join(''));
  const sp = chooseSpecials(city, layout, counts);
  const landW = cols * 5 + 1, mh = rows * 5 + 1;
  const px = b => [5 * b.c0, 5 * b.r0, 5 * (b.c1 + 1), 5 * (b.r1 + 1)];
  const ind = bbox(cells, at, ['K', 'L', 'M']), farm = bbox(cells, at, ['H']);
  // 港：工業専用（なければ工業・準工業）の街区が最も海側にある行に、岸壁を置く
  let portY0 = 6;
  if (city.geo.sea) {
    const ports = cells.filter(k => 'MLK'.includes(at[k.i])).sort((a, b) => ('MLK'.indexOf(at[a.i]) - 'MLK'.indexOf(at[b.i])) || b.ind - a.ind || Math.abs(a.r - (railRow - 1)) - Math.abs(b.r - (railRow - 1)) || a.i - b.i);
    if (ports[0]) portY0 = Math.min(oy(ports[0].r), mh - 7);
  }
  return {
    id: city.id, city, counts, layout: rowsStr,
    sea: !!city.geo.sea, portY0, railRow, stationX: 5 * stationCol + 3, stationName: city.geo.station + '駅', sp,
    boxes: {
      bus: [Math.max(0, 5 * (stationCol - 2)), 5 * (railRow - 2), Math.min(landW - 1, 5 * (stationCol + 4)), 5 * (railRow + 3)],
      truck: ind ? px(ind) : [0, 0, landW - 1, mh - 1], truckMinX: ind ? 5 * ind.c0 : 0,
      tractor: farm ? px(farm) : [0, 0, 10, 10], tractors: farm ? 3 : 0
    }
  };
}

// 架空の街（従来どおり。main.js に直書きされていた値）
const FICTION = {
  id: null, city: null,
  layout: ['HHBCEIKLM', 'HABCFJKLM', 'AABDGJJKL', 'AACDGJIKL', 'ABCEFIEKM', 'ABCEEFEKM'],
  sea: true, portY0: 6, railRow: 3, stationX: 28, stationName: '駅',
  sp: { station: '3,5', school: '3,1', nursery: '4,1', hospital: '3,2', park: '5,0', cabaret: '1,5', dept: '2,5', tall: '2,6', super: '2,3', dorm: '0,7', farmstand: '1,0', pachinko: ['1,4', '5,5'], tank: ['0,8', '1,8'] },
  boxes: { bus: [15, 5, 40, 25], truck: [25, 0, 45, 30], truckMinX: 30, tractor: [0, 0, 10, 10], tractors: 3 }
};

const CITY_ID = (() => { try { const id = new URLSearchParams(location.search).get('city'); return CITIES[id] ? id : null; } catch (e) { return null; } })();
const CFG = CITY_ID ? buildCityConfig(CITIES[CITY_ID]) : FICTION;

/* ============================================================
 * 4. ページの表示（切り替え・都市パネル）
 * ============================================================ */
function applyCityChrome() {
  const $ = id => document.getElementById(id);
  const nav = $('modes');
  if (nav) {
    const modes = [{ href: 'index.html', label: '架空の街', cur: !CITY_ID }].concat(CITY_ORDER.map(id => ({ href: '?city=' + id, label: CITIES[id].name, cur: id === CITY_ID })));
    nav.innerHTML = modes.map(m => `<a href="${m.href}"${m.cur ? ' aria-current="page"' : ''}>${m.label}</a>`).join('');
  }
  if (!CITY_ID) return;
  const C = CITIES[CITY_ID];
  document.title = `用途地域ジオラマ：${C.name}`;
  $('title').textContent = `用途地域ジオラマ：${C.name}`;
  $('subtitle').textContent = `${C.name}（${C.pref}）の用途地域の面積比を、模式的なジオラマで表しました。地域や施設をクリックすると特徴が表示されます。`;
  $('city').setAttribute('aria-label', `${C.name}の用途地域の構成を模式的に表したジオラマ。右（スマホでは下）の一覧から地域を選んで解説を表示できます。`);
  $('assembleTitle').textContent = `${C.name}の用途地域の構成`;
  const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const total = ZONE_ORDER.reduce((s, z) => s + (C.areas[z] || 0), 0);
  const maxPct = Math.max(...ZONE_ORDER.map(z => (C.areas[z] || 0) / total * 100));
  const nf = n => n.toLocaleString('ja-JP', { maximumFractionDigits: 1 });
  const pf = n => n.toFixed(n < 1 ? 2 : 1);
  const N = GRID.cols * GRID.rows;
  const row = z => {
    const a = C.areas[z], n = CFG.counts[z], Z = ZONES[z];
    let val;
    if (a === null || a === undefined) val = '不明（出典に記載なし）';
    else if (a === 0) val = '出典の表に記載なし';
    else val = `${nf(a)}ha（${pf(a / total * 100)}%）→ ${n ? n + '街区' : '省略（0.3%未満）'}`;
    const w = a ? Math.max(1.5, a / total * 100 / maxPct * 100) : 0;
    return `<li style="--zc:${Z.color}"><span class="bn"><i class="sw"></i>${Z.name.replace('地域', '')}</span><span class="bv">${val}</span><span class="bar" aria-hidden="true"><i style="width:${w}%"></i></span></li>`;
  };
  const links = [C.source, C.source2].filter(Boolean).map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a>｜${esc(s.date)}`).join('<br>');
  $('assembleBody').innerHTML = `
    <p class="body">棒の長さは実データの面積比、右の街区数は 全${N}街区への割り当てです。街区の<b>配置は模式図</b>で、実際の地図とは異なります（海の向きも模式的です）。</p>
    <ul class="bars">${ZONE_ORDER.map(row).join('')}</ul>
    <p class="body src">出典：${links}<br>合計 ${nf(total)}ha。${esc(C.sourceNote || '数値は出典の表のとおりです。')}</p>
    <h3>特徴メモ（一般的な知識。出典の数値ではありません）</h3>
    <ul class="notes">${C.geo.notes.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
    <p class="body">${CFG.sea ? '海は右（東）に固定して描いています。' : 'この都市の都心は海に面していないため、海・港・船は描いていません。'}駅は都心の「${esc(C.geo.station)}」です。工業系の地域は${CFG.sea ? '海側（東）' : '北東'}に寄せ、低層住居専用・田園住居は商業地域・工業系と、中高層住居専用は工業・工業専用と、工業専用は住居系・商業系と直接接しないように配置しています（法律上の禁止ではなく、急な用途の変化を避けるための配置上の目安です）。</p>`;
}
if (typeof document !== 'undefined') applyCityChrome();
