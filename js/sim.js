'use strict';
/*
 * 生まれ選択シミュレーション
 * データ: js/zones.js（ZONES, ZONE_ORDER）と js/scenarios.js（SIM_METERS, SIM_BUILDINGS, SCENARIOS）
 * 画面: start（地域選択）→ pick（シナリオ選択）→ play（章）→ end（結末）。状態は URL ハッシュに保存。
 */
(function () {
  const app = document.getElementById('app');
  const live = document.getElementById('simLive');
  const HAS_DATA = typeof SCENARIOS !== 'undefined' && typeof SIM_BUILDINGS !== 'undefined' && typeof SIM_METERS !== 'undefined';
  const LIST = HAS_DATA ? SCENARIOS : [];
  const TONE = { good: '発展', bad: '混乱', mixed: '明暗' };
  const DIRS = [['北西', '北', '北東'], ['西', '中央', '東'], ['南西', '南', '南東']];

  const state = { screen: 'start', id: null, zone: null, step: 0, choices: [], pickZone: null, info: null };

  // ---------- 小物 ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = v => Math.max(0, Math.min(100, v));
  const byId = id => LIST.find(s => s.id === id);
  const zname = z => (ZONES[z] ? ZONES[z].name : z);
  const zcolor = z => (ZONES[z] ? ZONES[z].color : '#999');
  const toneBadge = t => `<span class="sim-tone tone-${esc(t || 'mixed')}">${esc(TONE[t] || TONE.mixed)}</span>`;
  function mix(hex, t, base) { // hex を base（既定は白）へ t だけ寄せる
    const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const a = p(hex), b = p(base || '#ffffff');
    return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
  }
  const shade = (hex, k) => mix(hex, k, '#000000');

  // ---------- 章の道筋（分岐対応） ----------
  function chapterIndex(sc, id) { return sc.chapters.findIndex(c => c.id === id); }
  // 選んだ分岐（choices の番号列）から、たどる章の番号列を作る。complete=結末まで決まっているか
  function buildPath(sc, choices) {
    const path = [];
    let i = 0, k = 0;
    while (i >= 0 && i < sc.chapters.length && path.length < 200) {
      path.push(i);
      const ch = sc.chapters[i];
      if (ch.choices && ch.choices.length) {
        const pick = ch.choices[choices[k]];
        if (!pick) return { path, complete: false };
        k++;
        i = pick.next == null ? i + 1 : chapterIndex(sc, pick.next);
        if (pick.next === 'end') i = sc.chapters.length;
      } else if (ch.next != null) {
        i = ch.next === 'end' ? sc.chapters.length : chapterIndex(sc, ch.next);
      } else i++;
    }
    return { path, complete: true };
  }

  // ---------- 盤面と指標 ----------
  function baseGrid(sc, zone) {
    const g = sc.grid.map(row => row.map(c => Object.assign({}, c)));
    const ov = altOf(sc, zone);
    if (zone && g[1] && g[1][1]) g[1][1].z = ov.homeZone || zone; // 選んだ生まれの地域を自宅区画に反映
    return g;
  }
  // 2番目以降の生まれを選んだときの差し替え（scenarios.js の alt[zone]）
  function altOf(sc, zone) { return (zone && zone !== sc.births[0] && sc.alt && sc.alt[zone]) || {}; }
  function chapterFor(sc, zone, i) {
    const ch = sc.chapters[i], o = (altOf(sc, zone).chapters || {})[ch.id];
    return o ? Object.assign({}, ch, o) : ch;
  }
  function gridAt(sc, zone, path, step) {
    const g = baseGrid(sc, zone);
    const changed = new Set();
    for (let s = 0; s <= step && s < path.length; s++) {
      for (const ch of chapterFor(sc, zone, path[s]).changes || []) {
        const [r, c] = ch.at || [];
        if (!g[r] || !g[r][c]) continue;
        const cell = g[r][c];
        if (ch.b && ch.b !== cell.b && ch.f == null) delete cell.f; // 建物が替われば既定の階数に戻す
        for (const k of ['z', 'b', 'f', 'label']) if (ch[k] !== undefined) cell[k] = ch[k];
        if (s === step) changed.add(r + ',' + c);
      }
    }
    return { g, changed };
  }
  function metersAt(sc, path, step) {
    const m = {};
    for (const { key } of SIM_METERS) m[key] = clamp(+(sc.meters || {})[key] || 0);
    for (let s = 0; s <= step && s < path.length; s++) {
      const d = sc.chapters[path[s]].delta || {};
      for (const k in d) if (k in m) m[k] = clamp(m[k] + (+d[k] || 0));
    }
    return m;
  }
  const bInfo = key => SIM_BUILDINGS[key] || { name: key || '—', f: 0, kind: 'vacant' };
  const floorsOf = cell => (cell.f != null ? +cell.f : +(bInfo(cell.b).f || 0));

  // ---------- 2.5次元のジオラマ（SVG） ----------
  // 光は西（画面の左上）から。上面がいちばん明るく、南面（左下）は中間、東面（右下）が暗い。影は東（右下）へ落ちる。
  const TW = 120, TH = 60; // 1区画の菱形の幅・高さ
  const GAP = .045; // 区画のあいだの道路（格子単位）
  const BASE_D = 28; // 地盤の厚み(px)
  const P = (x, y, z) => [((x - y) * TW / 2), ((x + y) * TH / 2 - (z || 0))];
  const pts = arr => arr.map(p => P(p[0], p[1], p[2]).map(v => v.toFixed(1)).join(',')).join(' ');
  const poly = (arr, fill, extra) => `<polygon points="${pts(arr)}" fill="${fill}"${extra || ''}/>`;
  const floorPx = f => (f <= 10 ? f * 8 : Math.min(190, 80 + (f - 10) * 2.75)); // 50階でも収まるよう頭打ち
  const BUILDING_KINDS = ['house', 'low', 'mid', 'tower', 'shop', 'big', 'factory', 'warehouse', 'temple'];

  // 共有の模様：窓（面の傾きに合わせて斜めにした格子）、足元の陰り、上面の照り
  const DEFS = `<defs>
    <pattern id="winS" width="10" height="8" patternUnits="userSpaceOnUse" patternTransform="skewY(26.565)"><rect x="2.6" y="1.8" width="5" height="3.8" rx=".6" fill="#29405f" fill-opacity=".38"/><rect x="2.6" y="1.8" width="2" height="1.4" fill="#fff" fill-opacity=".35"/></pattern>
    <pattern id="winE" width="10" height="8" patternUnits="userSpaceOnUse" patternTransform="skewY(-26.565)"><rect x="2.6" y="1.8" width="5" height="3.8" rx=".6" fill="#1b2a40" fill-opacity=".42"/></pattern>
    <linearGradient id="ao" x1="0" y1="0" x2="0" y2="1"><stop offset=".45" stop-color="#0b1424" stop-opacity="0"/><stop offset="1" stop-color="#0b1424" stop-opacity=".3"/></linearGradient>
    <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="waterG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7cc3ee"/><stop offset="1" stop-color="#3f88c5"/></linearGradient>
    <clipPath id="landClip"><polygon points="${pts([[0, 0], [3, 0], [3, 3], [0, 3]])}"/></clipPath>
  </defs>`;

  // 直方体（上面・東面・南面）。win=窓の模様を重ねる
  function box(x0, y0, x1, y1, h, col, z0, win) {
    z0 = z0 || 0; const z1 = z0 + h;
    const top = [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const E = [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]];
    const S = [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    let s = poly(top, mix(col, .25)) + poly(top, 'url(#sheen)') + poly(E, shade(col, .32)) + poly(S, shade(col, .1));
    if (win && h > 12) s += poly(S, 'url(#winS)') + poly(E, 'url(#winE)');
    if (h > 6) s += poly(E, 'url(#ao)') + poly(S, 'url(#ao)');
    s += `<polyline points="${pts([[x0, y1, z1], [x0, y0, z1], [x1, y0, z1]])}" class="rim"/>`;
    return s;
  }
  function gable(x0, y0, x1, y1, h, rh, col) { // 切妻屋根（棟は東西方向）
    const ym = (y0 + y1) / 2;
    return poly([[x0, y0, h], [x1, y0, h], [x1, ym, h + rh], [x0, ym, h + rh]], shade(col, .18)) +
      poly([[x0, y1, h], [x1, y1, h], [x1, ym, h + rh], [x0, ym, h + rh]], mix(col, .08)) +
      poly([[x1, y0, h], [x1, y1, h], [x1, ym, h + rh]], shade(col, .38)) +
      `<polyline points="${pts([[x0, ym, h + rh], [x1, ym, h + rh]])}" class="rim"/>`;
  }
  function tree(x, y, s) {
    const [bx, by] = P(x, y, 0);
    const f = v => v.toFixed(1);
    return `<ellipse cx="${f(bx + 7 * s)}" cy="${f(by + 1.5 * s)}" rx="${f(9 * s)}" ry="${f(3.6 * s)}" fill="#0b1424" fill-opacity=".2"/>` +
      `<line x1="${f(bx)}" y1="${f(by)}" x2="${f(bx)}" y2="${f(by - 8 * s)}" stroke="#6b4a2b" stroke-width="${f(2 * s)}" stroke-linecap="round"/>` +
      `<circle cx="${f(bx)}" cy="${f(by - 13 * s)}" r="${f(7.5 * s)}" fill="#2f7d40"/>` +
      `<circle cx="${f(bx - 1.6 * s)}" cy="${f(by - 14.5 * s)}" r="${f(5.6 * s)}" fill="#4fa25a"/>` +
      `<circle cx="${f(bx - 3 * s)}" cy="${f(by - 16.5 * s)}" r="${f(2.6 * s)}" fill="#8fd18f"/>`;
  }

  // 建物を描き、影の足形（footprint と高さ）を shadows に足す
  function drawBuilding(cell, x, y, shadows) {
    const info = bInfo(cell.b), kind = info.kind || 'vacant', f = floorsOf(cell);
    const h = floorPx(Math.max(f, 1));
    const i0 = .2, i1 = .8; let s = '', top = 0;
    const X0 = x + i0, Y0 = y + i0, X1 = x + i1, Y1 = y + i1;
    const sh = (a, b, c, d, hh) => shadows && shadows.push([a, b, c, d, hh]);
    switch (kind) {
      case 'house': s = box(X0, Y0 + .05, X1, Y1 - .05, h, '#efe6d6') + gable(X0 - .03, Y0, X1 + .03, Y1, h, 12, '#b5553c'); top = h + 12; sh(X0, Y0, X1, Y1, h + 8); break;
      case 'low': s = box(X0, Y0, X1, Y1, h, '#e9e2d0', 0, true); top = h; sh(X0, Y0, X1, Y1, h); break;
      case 'mid': s = box(x + .18, y + .22, x + .82, y + .78, h, '#d9dee6', 0, true) + box(x + .3, y + .34, x + .5, y + .5, 6, '#b9c2ce', h); top = h + 6; sh(x + .18, y + .22, x + .82, y + .78, h); break;
      case 'tower': s = box(x + .32, y + .32, x + .68, y + .68, h, '#aebccc', 0, true) + box(x + .36, y + .36, x + .64, y + .64, 8, '#8fa0b4', h) +
        `<line x1="${P(x + .5, y + .5, h + 8)[0]}" y1="${P(x + .5, y + .5, h + 8)[1]}" x2="${P(x + .5, y + .5, h + 20)[0]}" y2="${P(x + .5, y + .5, h + 20)[1]}" stroke="#6b7a8c" stroke-width="1.5"/>`;
        top = h + 20; sh(x + .32, y + .32, x + .68, y + .68, h); break;
      case 'shop': s = box(X0, Y0, X1, Y1, h, '#f2e2c6', 0, true) +
        poly([[X1, Y0, 9], [X1 + .07, Y0, 5], [X1 + .07, Y1, 5], [X1, Y1, 9]], '#c84440') +
        poly([[X0, Y1, 9], [X0, Y1 + .07, 5], [X1, Y1 + .07, 5], [X1, Y1, 9]], '#e46f6b'); top = h; sh(X0, Y0, X1, Y1, h); break;
      case 'big': s = box(x + .1, y + .12, x + .9, y + .88, h, '#e3d9ee', 0, true) +
        poly([[x + .9, y + .3, h * .75], [x + .9, y + .7, h * .75], [x + .9, y + .7, h * .45], [x + .9, y + .3, h * .45]], '#c0392b') +
        poly([[x + .3, y + .88, h * .7], [x + .7, y + .88, h * .7], [x + .7, y + .88, h * .5], [x + .3, y + .88, h * .5]], '#c0392b'); top = h; sh(x + .1, y + .12, x + .9, y + .88, h); break;
      case 'factory': {
        const fh = Math.max(h, 14);
        s = box(x + .12, y + .15, x + .88, y + .85, fh, '#c9ced6');
        for (let k = 0; k < 3; k++) { // のこぎり屋根（北側に採光窓）
          const a = x + .12 + k * .253, b = a + .253;
          s += poly([[a, y + .15, fh], [b, y + .15, fh + 10], [b, y + .85, fh + 10], [a, y + .85, fh]], k % 2 ? '#a3aebb' : '#b3bdc9');
          s += poly([[b, y + .15, fh], [b, y + .85, fh], [b, y + .85, fh + 10], [b, y + .15, fh + 10]], '#5d6d80');
        }
        s += box(x + .2, y + .2, x + .28, y + .28, fh + 34, '#8b5a4a');
        s += `<circle cx="${P(x + .26, y + .24, fh + 44)[0]}" cy="${P(x + .26, y + .24, fh + 44)[1]}" r="5" class="smoke"/><circle cx="${P(x + .3, y + .2, fh + 54)[0]}" cy="${P(x + .3, y + .2, fh + 54)[1]}" r="7" class="smoke s2"/>`;
        top = fh + 34; sh(x + .12, y + .15, x + .88, y + .85, fh + 6); sh(x + .2, y + .2, x + .28, y + .28, fh + 34); break;
      }
      case 'warehouse': s = box(x + .08, y + .25, x + .92, y + .75, h, '#cfc6b4') +
        poly([[x + .5, y + .75, 0], [x + .7, y + .75, 0], [x + .7, y + .75, h * .6], [x + .5, y + .75, h * .6]], '#8e8573');
        if (h > 20) for (let k = 1; k < f; k++) s += `<polyline points="${pts([[x + .08, y + .75, h * k / f], [x + .92, y + .75, h * k / f], [x + .92, y + .25, h * k / f]])}" class="fl"/>`;
        top = h; sh(x + .08, y + .25, x + .92, y + .75, h); break;
      case 'temple': {
        const th = Math.max(h, 12);
        s = box(x + .3, y + .3, x + .7, y + .7, th, '#a56a43') +
          poly([[x + .2, y + .2, th], [x + .8, y + .2, th], [x + .5, y + .5, th + 18]], '#5a606a') +
          poly([[x + .8, y + .2, th], [x + .8, y + .8, th], [x + .5, y + .5, th + 18]], '#30343a') +
          poly([[x + .2, y + .8, th], [x + .8, y + .8, th], [x + .5, y + .5, th + 18]], '#454a52');
        s += tree(x + .15, y + .85, .8); top = th + 18; sh(x + .2, y + .2, x + .8, y + .8, th + 8); break;
      }
      case 'farm':
        s = poly([[x + .08, y + .08], [x + .92, y + .08], [x + .92, y + .92], [x + .08, y + .92]], '#a9864f');
        for (let k = 1; k < 7; k++) { const yy = y + .08 + k * .12; s += `<polyline points="${pts([[x + .1, yy, 2], [x + .9, yy, 2]])}" stroke="#4f8a33" stroke-width="3.2" stroke-linecap="round"/><polyline points="${pts([[x + .1, yy, 3.4], [x + .9, yy, 3.4]])}" stroke="#7fbf55" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="2 3"/>`; }
        top = 4; break;
      case 'park':
        s = poly([[x + .06, y + .06], [x + .94, y + .06], [x + .94, y + .94], [x + .06, y + .94]], '#8fd08a') +
          `<polyline points="${pts([[x + .06, y + .55], [x + .5, y + .5], [x + .94, y + .42]])}" stroke="#efe3c4" stroke-width="3" fill="none" stroke-linecap="round"/>`;
        s += tree(x + .25, y + .3, 1) + tree(x + .7, y + .25, 1.1) + tree(x + .3, y + .72, 1.05) + tree(x + .72, y + .7, .95);
        top = 24; break;
      case 'water':
        s = poly([[x + .02, y + .02], [x + .98, y + .02], [x + .98, y + .98], [x + .02, y + .98]], 'url(#waterG)') +
          poly([[x + .02, y + .02], [x + .98, y + .02], [x + .98, y + .1], [x + .02, y + .1]], '#0b1424', ' fill-opacity=".18"');
        for (let k = 1; k < 4; k++) { const yy = y + k * .25; s += `<polyline class="wave" points="${pts([[x + .2, yy], [x + .4, yy - .04], [x + .6, yy], [x + .8, yy - .04]])}" stroke="#e3f4ff" stroke-width="1.5" fill="none" stroke-linecap="round"/>`; }
        top = 2; break;
      case 'rail':
        s = poly([[x + .02, y + .3], [x + .98, y + .3], [x + .98, y + .7], [x + .02, y + .7]], '#9b8f80');
        for (let k = 0; k < 9; k++) { const xx = x + .07 + k * .108; s += `<polyline points="${pts([[xx, y + .33], [xx, y + .67]])}" stroke="#5b4a3a" stroke-width="2.5"/>`; }
        s += `<polyline points="${pts([[x + .02, y + .42, 1], [x + .98, y + .42, 1]])}" stroke="#3a3f47" stroke-width="1.8"/><polyline points="${pts([[x + .02, y + .58, 1], [x + .98, y + .58, 1]])}" stroke="#3a3f47" stroke-width="1.8"/>`;
        s += `<g class="train">${box(x + .04, y + .38, x + .46, y + .62, 11, '#e9eef2', 1, true)}${poly([[x + .04, y + .62, 4], [x + .46, y + .62, 4], [x + .46, y + .62, 6], [x + .04, y + .62, 6]], '#2b8a5a')}</g>`;
        top = 3; break;
      case 'road':
        s = poly([[x + .02, y + .25], [x + .98, y + .25], [x + .98, y + .75], [x + .02, y + .75]], '#5f6672') +
          `<polyline points="${pts([[x + .05, y + .5], [x + .95, y + .5]])}" stroke="#f4f4f4" stroke-width="1.5" stroke-dasharray="6 5"/>`;
        s += `<g class="car">${box(x + .08, y + .3, x + .26, y + .44, 7, '#d64545', 0)}</g><g class="car c2">${box(x + .6, y + .56, x + .78, y + .7, 7, '#f2f2ee', 0)}</g>`;
        s += tree(x + .15, y + .15, .7) + tree(x + .55, y + .15, .7) + tree(x + .3, y + .87, .7) + tree(x + .75, y + .87, .7);
        top = 14; break;
      default: // vacant
        s = poly([[x + .12, y + .12], [x + .88, y + .12], [x + .88, y + .88], [x + .12, y + .88]], '#c9b48f', ' stroke="#8a7550" stroke-dasharray="3 3" stroke-width="1"');
        top = 2;
    }
    return { svg: s, top, floors: BUILDING_KINDS.includes(kind) ? f : 0 };
  }

  // 影：足形を東（+x）へ伸ばした形。高さ 67px で1区画ぶん、最大2.4区画
  function shadowPoly([x0, y0, x1, y1, h]) {
    const d = Math.min(2.4, h / 67);
    return `<polygon points="${pts([[x0, y0], [x1 + d, y0], [x1 + d, y1], [x0, y1]])}"/>`;
  }

  function diorama(sc, grid, changed) {
    const tiles = [], blds = [], tags = [], shadows = [];
    const order = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) order.push([r, c]);
    order.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]) || a[1] - b[1]);
    // 地盤：アスファルトの天端・土の断面（地層）・芝の縁
    const D = BASE_D;
    let base = poly([[3, 0, 0], [3, 3, 0], [3, 3, -D], [3, 0, -D]], '#6e5d48') + poly([[0, 3, 0], [3, 3, 0], [3, 3, -D], [0, 3, -D]], '#8a7660');
    for (const [z, col] of [[-4, '#5c8a3e'], [-11, '#7b6750'], [-19, '#6a5843']]) {
      base += `<polyline points="${pts([[0, 3, z], [3, 3, z], [3, 0, z]])}" stroke="${col}" stroke-width="${z === -4 ? 3 : 1.4}" fill="none"/>`;
    }
    base += poly([[0, 0], [3, 0], [3, 3], [0, 3]], '#7d838d');
    for (const k of [1, 2]) base += `<polyline points="${pts([[k, 0], [k, 3]])}" class="lane"/><polyline points="${pts([[0, k], [3, k]])}" class="lane"/>`;
    for (const [r, c] of order) {
      const cell = grid[r][c], x = c, y = r, key = r + ',' + c;
      const zc = zcolor(cell.z), info = bInfo(cell.b);
      const b = drawBuilding(cell, x, y, shadows);
      const isNew = changed.has(key), isHome = r === 1 && c === 1;
      const f = b.floors;
      const name = cell.label ? `${cell.label}（${info.name}）` : info.name;
      const aria = `${DIRS[r][c]}：${name}${f ? `・${f}階` : ''}・${zname(cell.z)}${isNew ? '・この章で変化' : ''}`;
      const g0 = x + GAP, g1 = x + 1 - GAP, h0 = y + GAP, h1 = y + 1 - GAP;
      let t = `<g class="cell${isNew ? ' chg' : ''}" data-r="${r}" data-c="${c}" tabindex="0" role="listitem" aria-label="${esc(aria)}">`;
      t += poly([[g0, h0], [g1, h0], [g1, h1], [g0, h1]], mix(zc, .45), ` class="tile" stroke="${mix(zc, .7)}" stroke-width="1.2"`);
      if (isNew) t += poly([[g0 + .02, h0 + .02], [g1 - .02, h0 + .02], [g1 - .02, h1 - .02], [g0 + .02, h1 - .02]], 'none', ' class="pulse"');
      tiles.push(t + '</g>');
      blds.push(`<g class="bld${isNew ? ' chg' : ''}" data-r="${r}" data-c="${c}">${b.svg}</g>`);
      const [cx, cy] = P(x + .5, y + .5, b.top);
      if (f) tags.push(`<g class="flabel${f <= 2 && !isNew ? ' sm' : ''}" transform="translate(${cx.toFixed(1)},${(cy - 6).toFixed(1)})" aria-hidden="true"><rect x="-15" y="-10" width="30" height="15" rx="3"/><text y="1.5">${f}F</text></g>`);
      if (isNew) { const ty = cy - (f ? 26 : 10) - (isHome ? 46 : 0); tags.push(`<g class="newtag" transform="translate(${cx.toFixed(1)},${ty.toFixed(1)})" aria-hidden="true"><rect x="-18" y="-10" width="36" height="15" rx="7.5"/><text y="1.5">変化</text></g>`); }
      if (isHome) { const hy = cy - (f ? 18 : 6); tags.push(`<g class="homepin" transform="translate(${cx.toFixed(1)},${hy.toFixed(1)})" aria-hidden="true"><path d="M0 0 L-6 -10 A8 8 0 1 1 6 -10 Z"/><circle cy="-13" r="3" fill="#fff"/><rect x="-30" y="-40" width="60" height="16" rx="8"/><text y="-28.5">あなたの家</text></g>`); }
    }
    // 高い建物の分だけ上に余白を取る
    let minY = -20;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const b = drawBuilding(grid[r][c], c, r);
      minY = Math.min(minY, P(c + .5, r + .5, b.top)[1] - (r === 1 && c === 1 ? 90 : 46));
    }
    const vb = `-${TW * 1.5 + 14} ${minY.toFixed(0)} ${TW * 3 + 28} ${(TH * 3 + D + 26 - minY).toFixed(0)}`;
    const summary = '3×3区画のあなたの家のまわり。' + [0, 1, 2].map(r => [0, 1, 2].map(c => {
      const cell = grid[r][c], f = floorsOf(cell), k = bInfo(cell.b).kind;
      return `${DIRS[r][c]}は${cell.label || bInfo(cell.b).name}${f && BUILDING_KINDS.includes(k) ? `（${f}階）` : ''}`;
    }).join('、')).join('、') + '。';
    return `<svg class="sim-svg" viewBox="${vb}" role="img" aria-label="${esc(summary)}">${DEFS}<g aria-hidden="true">${base}</g>` +
      `<g role="list">${tiles.join('')}</g>` +
      `<g class="shadows" clip-path="url(#landClip)" aria-hidden="true">${shadows.map(shadowPoly).join('')}</g>` +
      `<g class="blds" aria-hidden="true">${blds.join('')}</g>${tags.join('')}<text class="compass" x="${-TW * 1.5 + 4}" y="${(minY + 16).toFixed(0)}">北↗</text></svg>`;
  }

  // ジオラマの舞台：背景ポスター（話ごと）＋年代の色調＋ジオラマ
  // 画風：auto＝街のイメージに合わせた既定（js/posters.js）。選んだ画風がない街は既定に戻す
  const ART = typeof SIM_ART !== 'undefined' ? SIM_ART : { names: { screen: 'シルクスクリーン' }, cities: {} };
  let artPref = 'auto';
  try { artPref = localStorage.getItem('simArt') || 'auto'; } catch (e) { /* 保存できない環境 */ }
  function artOf(sc) {
    const c = ART.cities[sc.id] || { def: 'screen', has: ['screen'] };
    return artPref !== 'auto' && c.has.includes(artPref) ? artPref : c.def;
  }
  const img = (kind, sc) => `img/sim/${kind}/${encodeURIComponent(sc.id)}.${artOf(sc)}.webp`;
  const bgUrl = sc => img('bg', sc);
  const posterUrl = sc => img('poster', sc);
  const thumbUrl = sc => img('thumb', sc);
  const posterSmall = sc => img('poster-s', sc);
  // 画風の選択肢：話の画面ではその街で選べるもの、一覧では全部の街に共通のもの
  function artPicker(sc) {
    const all = Object.keys(ART.names);
    const common = all.filter(k => Object.values(ART.cities).every(c => c.has.includes(k)));
    const keys = sc ? (ART.cities[sc.id] || { has: ['screen'] }).has : common;
    const def = sc ? (ART.cities[sc.id] || {}).def : null;
    const opts = [['auto', sc && def ? `街に合わせる（${ART.names[def]}）` : '街に合わせる（おすすめ）']].concat(keys.map(k => [k, ART.names[k]]));
    const cur = keys.includes(artPref) ? artPref : 'auto';
    return `<label class="sim-art">ポスターの作風 <select data-art>${opts.map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`;
  }
  function bindArt() {
    const sel = app.querySelector('[data-art]');
    if (!sel) return;
    sel.addEventListener('change', () => {
      artPref = sel.value;
      try { localStorage.setItem('simArt', artPref); } catch (e) { /* 保存できない環境 */ }
      render(false);
      const again = app.querySelector('[data-art]'); if (again) again.focus();
    });
  }
  const era = y => (y < 1975 ? 'old' : y < 1995 ? 'mid' : 'new');
  function stage(sc, svg, year, dusk) {
    return `<div class="sim-stage${dusk ? ' dusk' : ''}" data-era="${era(year)}"><div class="sim-bg" aria-hidden="true" style="background-image:url('${bgUrl(sc)}')"></div>${svg}<div class="sim-tip" hidden></div></div>`;
  }

  function legend(grid) {
    const zs = [...new Set(grid.flat().map(c => c.z))].sort((a, b) => ZONE_ORDER.indexOf(a) - ZONE_ORDER.indexOf(b));
    return `<ul class="sim-legend" aria-label="この地図にある用途地域">${zs.map(z => `<li><i style="--zc:${zcolor(z)}"></i>${esc(zname(z))}</li>`).join('')}</ul>`;
  }

  // ---------- 指標のバー ----------
  function meterBars(cur, prev) {
    return `<ul class="sim-meters">${SIM_METERS.map(({ key, label }) => {
      const v = cur[key], d = prev ? v - prev[key] : 0;
      const ds = d ? `<b class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${Math.abs(d)}</b>` : '';
      return `<li><span class="lbl">${esc(label)}</span><span class="bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${v}" aria-label="${esc(label)}"><i style="width:${v}%"></i></span><span class="val">${v}${ds}</span></li>`;
    }).join('')}</ul>`;
  }
  function compareBars(a, b) {
    return `<ul class="sim-meters compare">${SIM_METERS.map(({ key, label }) => {
      const d = b[key] - a[key];
      return `<li><span class="lbl">${esc(label)}</span><span class="bars"><span class="bar before" title="はじめ ${a[key]}"><i style="width:${a[key]}%"></i></span><span class="bar" title="おわり ${b[key]}"><i style="width:${b[key]}%"></i></span></span><span class="val">${a[key]}→${b[key]}${d ? `<b class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${Math.abs(d)}</b>` : ''}</span></li>`;
    }).join('')}</ul><p class="sim-key"><span class="k before"></span>はじめ <span class="k"></span>おわり</p>`;
  }

  // ---------- 画面: スタート ----------
  function scenariosFor(z) { return LIST.filter(s => (s.births || []).includes(z)); }
  function renderStart() {
    const btns = ZONE_ORDER.map(z => {
      const n = scenariosFor(z).length, Z = ZONES[z];
      const dis = !n && z !== 'M';
      return `<button type="button" class="sim-zone${state.info === z ? ' on' : ''}" data-zone="${z}" style="--zc:${Z.color}"${dis ? ' disabled title="この地域の物語は準備中です"' : ''}>` +
        `<span class="chip"></span><span class="nm">${esc(Z.name)}</span><small>${n ? `${n}話` : z === 'M' ? '？' : '準備中'}</small></button>`;
    }).join('');
    const info = state.info === 'M' ? `<div class="sim-mnote" role="status"><h3>工業専用地域には生まれられません</h3>
      <p>工業専用地域は、工業の利便を増進するための地域で、<strong>住宅は建てられません（寮・寄宿舎も不可）</strong>。店舗・飲食店、学校、病院、老人ホームなども建てられないため、ここで「生まれ育つ」ことは原則として起こりません。</p>
      <p>大きな工場やコンビナートが並ぶ臨海部などに指定されます。用途地域は「何を建ててよいか」で街の役割を分けている、ということがよく分かる地域です。</p></div>` : '';
    const card = s => `<li><button type="button" class="sim-scard" data-start="${esc(s.id)}">
      <span class="th" aria-hidden="true"><img src="${thumbUrl(s)}" alt="""" loading="lazy" decoding="async"></span><span class="t">${esc(s.title)}</span>${toneBadge(s.tone)}
      <span class="pl">${esc(s.place)}</span><span class="zs">${(s.births || []).map(z => `<i style="--zc:${zcolor(z)}" title="${esc(zname(z))}"></i>`).join('')}${esc((s.births || []).map(z => ZONES[z] ? ZONES[z].short : z).join('・'))}</span></button></li>`;
    // 地方ごとにまとめて表示（region がなければ「その他」）
    const regions = [];
    for (const s of LIST) { const r = s.region || 'その他'; if (!regions.includes(r)) regions.push(r); }
    if (typeof SIM_REGIONS !== 'undefined') regions.sort((a, b) => (SIM_REGIONS.indexOf(a) + 1 || 99) - (SIM_REGIONS.indexOf(b) + 1 || 99));
    const list = regions.map(r => `<h3 class="sim-region">${esc(r)}</h3><ul class="sim-slist">${LIST.filter(s => (s.region || 'その他') === r).map(card).join('')}</ul>`).join('');
    const strip = LIST.map(s => `<img src="${posterSmall(s)}" alt="""" loading="lazy" decoding="async" width="180" height="252">`).join('');
    app.innerHTML = `<section class="sim-hero" aria-hidden="true"><div class="track">${strip}${strip}</div></section>
    <section class="sim-panel sim-intro">
      <h2>どこに生まれますか？</h2>
      <p>生まれる場所＝用途地域を選ぶと、現実の都市開発を参考にした物語で、あなたの家のまわりが数十年でどう変わるかを体験できます。用途地域ごとに、建てられるもの・建てられないものが決まっています。</p>
      ${HAS_DATA ? '' : '<p class="sim-warn">シナリオのデータ（js/scenarios.js）を読み込めませんでした。</p>'}
      <div class="sim-zones">${btns}</div>${info}
      <p class="sim-artrow">${artPicker()}</p>
    </section>
    <section class="sim-panel"><h2>シナリオ一覧</h2>${list}</section>`;
    app.querySelectorAll('[data-zone]').forEach(b => b.addEventListener('click', () => chooseZone(b.dataset.zone)));
    app.querySelectorAll('[data-start]').forEach(b => b.addEventListener('click', () => start(b.dataset.start)));
    bindArt();
    if (state.info === 'M') app.querySelector('.sim-mnote').scrollIntoView({ block: 'nearest' });
  }
  function chooseZone(z) {
    const list = scenariosFor(z);
    if (!list.length) { state.info = z; renderStart(); const b = app.querySelector(`[data-zone="${z}"]`); if (b) b.focus(); return; }
    if (list.length === 1) return start(list[0].id, z);
    state.screen = 'pick'; state.pickZone = z; setHash(true); render();
  }

  // ---------- 画面: シナリオ選択 ----------
  function renderPick() {
    const z = state.pickZone, list = scenariosFor(z);
    app.innerHTML = `<section class="sim-panel"><p class="sim-born" style="--zc:${zcolor(z)}"><i></i>生まれ：${esc(zname(z))}</p>
      <h2 tabindex="-1">この地域の物語を選んでください</h2>
      <ul class="sim-slist big">${list.map(s => `<li><button type="button" class="sim-scard has-poster" data-start="${esc(s.id)}">
        <span class="po" aria-hidden="true"><img src="${posterSmall(s)}" alt="""" loading="lazy" decoding="async"></span><span class="t">${esc(s.title)}</span>${toneBadge(s.tone)}<span class="pl">${esc(s.place)}｜${esc(s.birthYear)}年生まれ</span>
        <span class="sm">${esc(s.summary)}</span>${s.inspiredBy ? `<span class="ib">参考：${esc(s.inspiredBy)}</span>` : ''}</button></li>`).join('')}</ul>
      <button type="button" class="sim-btn ghost" data-home>← 生まれを選び直す</button></section>`;
    app.querySelectorAll('[data-start]').forEach(b => b.addEventListener('click', () => start(b.dataset.start, z)));
    app.querySelector('[data-home]').addEventListener('click', home);
    app.querySelector('h2').focus();
  }

  // ---------- 画面: 物語 ----------
  function start(id, zone) {
    const sc = byId(id); if (!sc) return;
    state.id = id; state.zone = zone && (sc.births || []).includes(zone) ? zone : (sc.births || [])[0];
    state.step = 0; state.choices = []; state.screen = 'play'; state.info = null;
    setHash(true); render(true);
  }
  function home() { state.screen = 'start'; state.id = null; state.info = null; setHash(true); render(); }

  function go(step) {
    const sc = byId(state.id); if (!sc) return;
    const { path, complete } = buildPath(sc, state.choices);
    const max = complete ? path.length : path.length - 1;
    step = Math.max(0, Math.min(max, step | 0));
    state.step = step; state.screen = step >= path.length ? 'end' : 'play';
    setHash(false); render(true);
  }
  function choose(k) {
    const sc = byId(state.id); if (!sc) return;
    const { path } = buildPath(sc, state.choices);
    // 今の章までに使った分岐の数だけ残して選び直す
    let used = 0; for (let s = 0; s < state.step; s++) if ((sc.chapters[path[s]].choices || []).length) used++;
    state.choices = state.choices.slice(0, used).concat(k);
    go(state.step + 1);
  }

  function lawBox(ch, grid, sc, path) {
    const law = ch.law || {};
    const zs = [...new Set((ch.changes || []).filter(c => c.z && ZONES[c.z]).map(c => c.z))];
    if (!law.can && !law.cannot && !law.note && !zs.length) return '';
    let h = '<section class="sim-law"><h3>この地域でできること／できないこと</h3>';
    if ((law.can || []).length) h += `<ul class="can">${law.can.map(t => `<li><b aria-label="できる">○</b>${esc(t)}</li>`).join('')}</ul>`;
    if ((law.cannot || []).length) h += `<ul class="cannot">${law.cannot.map(t => `<li><b aria-label="できない">×</b>${esc(t)}</li>`).join('')}</ul>`;
    if (law.note) h += `<p class="note">${esc(law.note)}</p>`;
    for (const z of zs) {
      const Z = ZONES[z];
      h += `<details class="zref" style="--zc:${Z.color}"><summary><i></i>${esc(Z.name)}のおもなルール</summary>
        <ul class="can">${Z.ok.slice(0, 3).map(t => `<li><b aria-label="建てられる">○</b>${esc(t)}</li>`).join('')}</ul>
        <ul class="cannot">${Z.ng.slice(0, 3).map(t => `<li><b aria-label="建てられない">×</b>${esc(t)}</li>`).join('')}</ul></details>`;
    }
    return h + '</section>';
  }

  function timeline(sc, path, complete) {
    const dots = path.map((ci, s) => {
      const ch = sc.chapters[ci];
      return `<li><button type="button" data-step="${s}" class="${s === state.step && state.screen === 'play' ? 'on' : s < state.step || state.screen === 'end' ? 'done' : ''}" aria-label="${esc(ch.year)}年 ${esc(ch.title)}"${s === state.step && state.screen === 'play' ? ' aria-current="step"' : ''}><i></i><span>${esc(ch.year)}</span></button></li>`;
    });
    if (complete) dots.push(`<li><button type="button" data-step="${path.length}" class="${state.screen === 'end' ? 'on' : ''}" aria-label="結末"${state.screen === 'end' ? ' aria-current="step"' : ''}><i></i><span>結末</span></button></li>`);
    else dots.push('<li class="open"><span>…</span></li>');
    return `<nav class="sim-timeline" aria-label="年表"><ol>${dots.join('')}</ol></nav>`;
  }

  function renderPlay(announce) {
    const sc = byId(state.id);
    const { path, complete } = buildPath(sc, state.choices);
    const step = Math.min(state.step, path.length - 1);
    const ch = chapterFor(sc, state.zone, path[step]);
    const family = altOf(sc, state.zone).family || sc.family;
    const { g, changed } = gridAt(sc, state.zone, path, step);
    const cur = metersAt(sc, path, step);
    const prev = step > 0 ? metersAt(sc, path, step - 1) : metersAt(sc, [], -1);
    const age = ch.age != null ? ch.age : (ch.year - sc.birthYear);
    const hasChoices = (ch.choices || []).length > 0;
    const nextBtn = hasChoices
      ? `<div class="sim-choices" role="group" aria-label="どうする？">${ch.choices.map((c, k) => `<button type="button" class="sim-btn${state.choices.length && buildPath(sc, state.choices).path[step + 1] === chapterIndex(sc, c.next) ? ' chosen' : ''}" data-choice="${k}">${esc(c.label)}</button>`).join('')}</div>`
      : `<button type="button" class="sim-btn primary" data-next>${step + 1 >= path.length ? '結末へ' : '次へ'} →</button>`;
    app.innerHTML = `${timeline(sc, path, complete)}
    <div class="sim-play">
      <section class="sim-panel sim-map" aria-label="家のまわりの地図">
        <div class="sim-maphead"><span class="sim-born" style="--zc:${zcolor(state.zone)}"><i></i>生まれ：${esc(zname(state.zone))}</span><span class="pl">${esc(sc.place)}</span></div>
        ${stage(sc, diorama(sc, g, changed), ch.year)}
        <div class="sim-mapfoot">${legend(g)}${artPicker(sc)}</div>
      </section>
      <section class="sim-panel sim-story">
        <p class="sim-when"><span class="yr">${esc(ch.year)}年</span><span class="age">あなたは${esc(age)}歳</span><span class="st">${esc(sc.title)}</span></p>
        <h2 id="chTitle" tabindex="-1">${esc(ch.title)}</h2>
        ${step === 0 && family ? `<p class="family">${esc(family)}</p>` : ''}
        <p class="text">${esc(ch.text)}</p>
        ${meterBars(cur, prev)}
        ${lawBox(ch, g, sc, path)}
        <div class="sim-nav">
          <button type="button" class="sim-btn" data-prev${step === 0 ? ' disabled' : ''}>← 戻る</button>
          ${nextBtn}
        </div>
        <p class="sim-hint">キーボードの ← → でも進めます。</p>
      </section>
    </div>`;
    bindCommon(sc);
    bindArt();
    bindTips(g);
    const nb = app.querySelector('[data-next]'); if (nb) nb.addEventListener('click', () => go(step + 1));
    app.querySelector('[data-prev]').addEventListener('click', () => go(step - 1));
    app.querySelectorAll('[data-choice]').forEach(b => b.addEventListener('click', () => choose(+b.dataset.choice)));
    if (announce) live.textContent = `${ch.year}年、あなたは${age}歳。${ch.title}。${changed.size ? `${changed.size}区画が変化しました。` : ''}`;
  }

  function renderEnd(announce) {
    const sc = byId(state.id);
    const { path } = buildPath(sc, state.choices);
    const first = metersAt(sc, [], -1), last = metersAt(sc, path, path.length - 1);
    const { g } = gridAt(sc, state.zone, path, path.length - 1);
    const e = sc.ending || {};
    const lastCh = sc.chapters[path[path.length - 1]];
    const age = lastCh ? (lastCh.age != null ? lastCh.age : lastCh.year - sc.birthYear) : '';
    app.innerHTML = `${timeline(sc, path, true)}
    <div class="sim-play">
      <section class="sim-panel sim-map" aria-label="最後の家のまわり">
        <div class="sim-maphead"><span class="sim-born" style="--zc:${zcolor(state.zone)}"><i></i>生まれ：${esc(zname(state.zone))}</span><span class="pl">${esc(sc.place)}</span></div>
        ${stage(sc, diorama(sc, g, new Set()), lastCh ? lastCh.year : sc.birthYear, true)}
        <div class="sim-mapfoot">${legend(g)}${artPicker(sc)}</div>
      </section>
      <section class="sim-panel sim-story sim-ending">
        <p class="sim-when"><span class="yr">結末</span>${toneBadge(sc.tone)}${lastCh ? `<span class="age">${esc(lastCh.year)}年・${esc(age)}歳</span>` : ''}</p>
        <h2 id="chTitle" tabindex="-1">${esc(e.title || sc.title)}</h2>
        <figure class="sim-poster"><img src="${posterUrl(sc)}" alt="「${esc(sc.title)}」の記念ポスター（${esc(ART.names[artOf(sc)] || '')}のイラスト）" width="800" height="1120" decoding="async">
          <figcaption><a href="${posterUrl(sc)}" download="${esc(sc.id)}-${artOf(sc)}-poster.webp">ポスターを保存</a></figcaption></figure>
        <p class="text">${esc(e.text)}</p>
        ${e.lesson ? `<p class="lesson"><b>学び</b>${esc(e.lesson)}</p>` : ''}
        <h3>はじめと今の比較</h3>
        ${compareBars(first, last)}
        ${sc.inspiredBy ? `<p class="ib">参考にした出来事：${esc(sc.inspiredBy)}</p>` : ''}
        ${(sc.refs || []).length ? `<h3>参考資料</h3><ul class="sim-refs">${sc.refs.map(r => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.label)}</a></li>`).join('')}</ul>` : ''}
        <p class="sim-disc">現実の出来事を参考にした架空の物語です。人物・建物の配置は模式的で、実際の経緯や規制は自治体の資料で確認してください。</p>
        <div class="sim-nav">
          <button type="button" class="sim-btn" data-prev>← 戻る</button>
          <button type="button" class="sim-btn" data-again>もう一度</button>
          <button type="button" class="sim-btn primary" data-home>別の生まれを選ぶ</button>
        </div>
      </section>
    </div>`;
    bindCommon(sc);
    bindArt();
    bindTips(g);
    app.querySelector('[data-prev]').addEventListener('click', () => go(path.length - 1));
    app.querySelector('[data-again]').addEventListener('click', () => start(sc.id, state.zone));
    app.querySelector('[data-home]').addEventListener('click', home);
    if (announce) live.textContent = `結末：${e.title || sc.title}`;
  }

  function bindCommon() {
    app.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => go(+b.dataset.step)));
  }

  // 区画のツールチップ（ホバー・タップ・フォーカス）。建物の上でも区画として扱う
  function bindTips(grid) {
    const stage = app.querySelector('.sim-stage'), tip = stage.querySelector('.sim-tip');
    const cellEl = (r, c) => stage.querySelector(`.cell[data-r="${r}"][data-c="${c}"]`);
    const show = (el, ev) => {
      const r = +el.dataset.r, c = +el.dataset.c, cell = grid[r][c], info = bInfo(cell.b), f = floorsOf(cell);
      const k = info.kind, ce = cellEl(r, c);
      tip.innerHTML = `<b>${esc(cell.label || info.name)}</b>${cell.label ? `<span>${esc(info.name)}</span>` : ''}` +
        `${f && BUILDING_KINDS.includes(k) ? `<span>${f}階建て</span>` : ''}<span class="z" style="--zc:${zcolor(cell.z)}"><i></i>${esc(zname(cell.z))}</span>`;
      tip.hidden = false;
      const sr = stage.getBoundingClientRect();
      let x, y;
      if (ev && ev.clientX != null) { x = ev.clientX - sr.left; y = ev.clientY - sr.top; }
      else { const b = ce.querySelector('.tile').getBoundingClientRect(); x = b.left + b.width / 2 - sr.left; y = b.top + b.height / 2 - sr.top; }
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = Math.max(4, Math.min(sr.width - tw - 4, x + 12)) + 'px';
      tip.style.top = Math.max(4, Math.min(sr.height - th - 4, y + 12)) + 'px';
      stage.querySelectorAll('.hov').forEach(n => n.classList.remove('hov'));
      ce.classList.add('hov');
      const bl = stage.querySelector(`.bld[data-r="${r}"][data-c="${c}"]`); if (bl) bl.classList.add('hov');
    };
    const hide = () => { tip.hidden = true; stage.querySelectorAll('.hov').forEach(n => n.classList.remove('hov')); };
    stage.querySelectorAll('.cell, .bld').forEach(el => {
      el.addEventListener('pointermove', ev => show(el, ev));
      el.addEventListener('pointerdown', ev => show(el, ev));
    });
    stage.querySelectorAll('.cell').forEach(el => {
      el.addEventListener('focus', () => show(el));
      el.addEventListener('blur', hide);
    });
    // 奥行きの演出：マウスの位置で背景と模型を少しずらす（動きを減らす設定では止める）
    const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    stage.addEventListener('pointermove', ev => {
      if (calm || ev.pointerType !== 'mouse') return;
      const sr = stage.getBoundingClientRect();
      stage.style.setProperty('--px', ((ev.clientX - sr.left) / sr.width * 2 - 1).toFixed(3));
      stage.style.setProperty('--py', ((ev.clientY - sr.top) / sr.height * 2 - 1).toFixed(3));
    });
    stage.addEventListener('pointerleave', ev => {
      stage.style.setProperty('--px', 0); stage.style.setProperty('--py', 0);
      if (ev.pointerType === 'mouse') hide();
    });
  }

  // ---------- URL ハッシュ ----------
  function setHash(push) {
    let h = '';
    if (state.screen === 'pick') h = '#z=' + state.pickZone;
    else if (state.screen === 'play' || state.screen === 'end') {
      h = `#s=${encodeURIComponent(state.id)}&z=${state.zone}&c=${state.step}`;
      if (state.choices.length) h += '&ch=' + state.choices.join('.');
    }
    const url = location.pathname + location.search + h;
    if ((location.hash || '') === h) return;
    if (push) history.pushState(null, '', url); else history.replaceState(null, '', url);
  }
  function readHash() {
    const q = new URLSearchParams(location.hash.slice(1));
    const sc = byId(q.get('s'));
    state.info = null;
    if (sc) {
      state.id = sc.id;
      const z = q.get('z');
      state.zone = (sc.births || []).includes(z) ? z : (sc.births || [])[0];
      state.choices = (q.get('ch') || '').split('.').filter(v => v !== '').map(Number).filter(n => n >= 0);
      const { path, complete } = buildPath(sc, state.choices);
      const c = Math.max(0, Math.min(complete ? path.length : path.length - 1, parseInt(q.get('c'), 10) || 0));
      state.step = c; state.screen = c >= path.length ? 'end' : 'play';
    } else if (q.get('z') && ZONES[q.get('z')] && scenariosFor(q.get('z')).length > 1) {
      state.screen = 'pick'; state.pickZone = q.get('z');
    } else state.screen = 'start';
  }

  function render(announce) {
    if (state.screen === 'play') renderPlay(announce);
    else if (state.screen === 'end') renderEnd(announce);
    else if (state.screen === 'pick') renderPick();
    else renderStart();
    if (announce && (state.screen === 'play' || state.screen === 'end')) {
      const t = app.querySelector('.sim-timeline .on');
      if (t && t.scrollIntoView) t.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
  }

  document.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (state.screen !== 'play' && state.screen !== 'end') return;
    const t = e.target; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(state.step - 1); }
    else if (e.key === 'ArrowRight') {
      if (state.screen === 'end') return;
      e.preventDefault(); go(state.step + 1); // 未選択の分岐では go が先へ進まない
    }
  });
  window.addEventListener('popstate', () => { readHash(); render(true); });
  window.addEventListener('hashchange', () => { readHash(); render(true); });

  readHash();
  render(false);

  // テスト用
  window.__sim = {
    state,
    go,
    start,
    choose,
    path: () => { const sc = byId(state.id); return sc ? buildPath(sc, state.choices) : null; },
  };
})();
