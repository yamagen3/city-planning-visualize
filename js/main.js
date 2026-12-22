'use strict';
(() => {
  /* ============================================================
   * 定数・街区レイアウト
   * ============================================================ */
  const HW = 16, HH = 8;          // タイル半幅・半高（px）
  const FH = 5;                   // 1階あたりの高さ（px）
  const PITCH = 5;                // 街区4タイル＋道路1タイル
  // 行＝北→南、列＝西→東。西は田園と低層住宅、中央に駅と商業、東は港と工業。
  const LAYOUT = [
    'HHBCEIKLM',
    'HABCFJKLM',
    'AABDGJJKL',
    'AACDGJIKL',
    'ABCEFIEKM',
    'ABCEEFEKM'
  ];
  const ROWS = LAYOUT.length, COLS = LAYOUT[0].length;
  const LAND_W = COLS * PITCH + 1;     // 46
  const SEA_W = 7;
  const MW = LAND_W + SEA_W;           // 53
  const MH = ROWS * PITCH + 1;         // 31
  const RAIL_Y = 15;                   // 鉄道が走る行
  const SLAB = 22;                     // ジオラマ台座の厚み
  const SS = window.innerWidth < 860 ? 2 : 3;   // スプライトの解像度倍率（スマホはメモリを抑える）

  /* ============================================================
   * ユーティリティ
   * ============================================================ */
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const pick = (R, arr) => arr[Math.floor(R() * arr.length)];
  function parse(c) {
    if (c[0] === '#') return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
    return c.match(/[\d.]+/g).slice(0, 3).map(Number);
  }
  const rgb = a => `rgb(${a[0] | 0},${a[1] | 0},${a[2] | 0})`;
  const mix = (a, b, t) => { const A = parse(a), B = parse(b); return rgb([0, 1, 2].map(i => A[i] + (B[i] - A[i]) * t)); };
  const shade = (c, f) => rgb(parse(c).map(v => Math.max(0, Math.min(255, v * f))));
  // 日の当たらない面：黒く落とすだけでなく、空の色を受けて少し青く寄せる
  const side = c => mix(shade(c, 0.76), '#4a5c9c', 0.16);
  const EDGE = 'rgba(38,44,84,.16)';   // 面の境目の線
  const rgba = (c, al) => { const A = parse(c); return `rgba(${A[0]},${A[1]},${A[2]},${al})`; };

  const W = (x, y, z = 0) => [(x - y) * HW, (x + y) * HH - z];

  function poly(c, pts, fill, stroke, lw) {
    c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw || 0.5; c.stroke(); }
  }
  const qR = (x, y0, y1, z0, z1) => [W(x, y0, z0), W(x, y1, z0), W(x, y1, z1), W(x, y0, z1)];   // 東向きの面
  const qL = (y, x0, x1, z0, z1) => [W(x0, y, z0), W(x1, y, z0), W(x1, y, z1), W(x0, y, z1)];   // 南向きの面
  const qT = (x0, y0, x1, y1, z) => [W(x0, y0, z), W(x1, y0, z), W(x1, y1, z), W(x0, y1, z)];
  function line(c, a, b, col, lw) { c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.strokeStyle = col; c.lineWidth = lw; c.stroke(); }

  /* ---------- 光と影 ----------
   * 太陽は南西の空にある。南面と西の屋根が明るく、東面が日陰になり、影は東北東へ伸びる。 */
  const SUN = [0.034, -0.015];         // 高さ1pxあたりの影の伸び（タイル）
  const SHADOW = '#262f5c';
  function hull(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = list => { const h = []; for (const q of list) { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
    return half(p).concat(half(p.reverse()));
  }
  const boxPts = (x, y, w, d, z0, z1) => [z0, z1].flatMap(z => [[x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z]]);
  // 影を落とす形（凸な点の集まり）。指定がなければ外形の箱とみなす
  const volumes = o => o.vol || [boxPts(o.x, o.y, o.w, o.d, 0, Math.max(1, o.ht - 4))];
  // 点の集まりが高さ z の水平面に落とす影
  const shadowAt = (pts, z) => hull(pts.map(([x, y, h]) => { const k = Math.max(0, h - z); return W(x + SUN[0] * k, y + SUN[1] * k, z); }));
  // 壁の高さ方向のグラデーション。等高線が面の傾きに沿うように軸を傾ける
  function wallGrad(c, face, p, h, stops) {
    const g = c.createLinearGradient(p[0], p[1], p[0] + (face === 'L' ? 0.4 : -0.4) * h, p[1] - 0.8 * h);
    stops.forEach(([t, col]) => g.addColorStop(t, col));
    return g;
  }
  // 壁の足元の暗がり（接地感）と、上に向かう明るさ
  function wallShade(c, b, z, h) {
    const x1 = b.x + b.w, y1 = b.y + b.d, k = Math.min(0.5, 5 / h);
    const ao = [[0, 'rgba(38,47,92,.34)'], [k, 'rgba(38,47,92,.10)'], [1, 'rgba(38,47,92,0)']];
    poly(c, qL(y1, b.x, x1, z, z + h), wallGrad(c, 'L', W(b.x, y1, z), h, ao));
    poly(c, qR(x1, b.y, y1, z, z + h), wallGrad(c, 'R', W(x1, y1, z), h, ao));
  }
  // 光を拾う角（面取りしたときに出る細いハイライト）
  function edgeLight(c, b, z, h, a = 0.6) {
    const x1 = b.x + b.w, y1 = b.y + b.d;
    line(c, W(b.x, y1, z + h), W(x1, y1, z + h), `rgba(255,253,244,${a})`, 0.5);
    line(c, W(x1, y1, z + h), W(x1, b.y, z + h), `rgba(255,253,244,${a * 0.6})`, 0.45);
    line(c, W(x1, y1, z + 1), W(x1, y1, z + h), `rgba(255,253,244,${a * 0.7})`, 0.45);
  }

  function prism(c, x, y, w, d, z, h, top, left, right, edge) {
    poly(c, qR(x + w, y, y + d, z, z + h), right, edge);
    poly(c, qL(y + d, x, x + w, z, z + h), left, edge);
    poly(c, qT(x, y, x + w, y + d, z + h), top, edge);
  }
  const sunlit = c => mix(c, '#ffe6b0', 0.13);   // 日の当たる壁は少し暖かく
  function box(c, b, z, h, wall, roof) {
    prism(c, b.x, b.y, b.w, b.d, z, h, roof || shade(wall, 1.06), sunlit(wall), side(wall), EDGE);
    wallShade(c, b, z, h);
    edgeLight(c, b, z, h);
  }
  // 位置から決まる 0〜1 の値（配置用の乱数列を進めずに、窓や屋根にばらつきを付ける）
  const hash = (a, b = 0, d = 0) => { const v = Math.sin(a * 127.1 + b * 311.7 + d * 74.7) * 43758.5453; return v - Math.floor(v); };
  // 面の上の四角形。face 'L'＝南面（u は x）、'R'＝東面（u は y）
  const onFace = (b, face, u0, u1, z0, z1) => face === 'L' ? qL(b.y + b.d, u0, u1, z0, z1) : qR(b.x + b.w, u0, u1, z0, z1);
  // 窓1枚：枠 → 奥まったガラス → 上と左の影 → 空の映り込み → 窓台
  function pane(c, b, face, u0, u1, z0, z1, glass, frame) {
    const L = face === 'L', f = 0.022, uw = u1 - u0, zh = z1 - z0;
    const q = (a0, a1, h0, h1, col) => poly(c, onFace(b, face, a0, a1, h0, h1), col);
    q(u0 - f, u1 + f, z0 - 0.3, z1 + 0.3, L ? frame : side(frame));
    const g = L ? glass : side(glass);
    q(u0, u1, z0, z1, g);
    q(u0, u1, z0, z0 + zh * 0.4, rgba('#ffffff', L ? 0.2 : 0.1));
    q(u0, u1, z1 - Math.min(0.6, zh * 0.3), z1, rgba(SHADOW, 0.42));
    if (L) q(u0, u0 + uw * 0.14, z0, z1, rgba(SHADOW, 0.3));
    if (uw > 0.2) q(u0 + uw * 0.48, u0 + uw * 0.54, z0, z1, L ? frame : side(frame)); // 引き違いの召し合わせ
    q(u0 - f * 1.6, u1 + f * 1.6, z0 - 0.55, z0 - 0.15, L ? 'rgba(255,255,255,.75)' : 'rgba(225,230,245,.4)');
  }
  function windows(c, b, z0, floors, o = {}) {
    const col = o.color || '#6f87a0', per = o.per || 2, fh = o.fh || FH, hv = o.hv || 0.5, frame = o.frame || '#f4f3ee';
    for (const face of (o.faces || 'LR')) {
      const L = face === 'L', len = L ? b.w : b.d, org = L ? b.x : b.y, n = Math.max(1, Math.round(len * per)), s = len / n;
      for (let f = o.from || 0; f < floors; f++) for (let i = 0; i < n; i++) {
        const h = hash(b.x + i * 1.7, b.y + f * 2.3, L ? 1 : 2);
        // カーテンの閉まった窓や、少し明るさの違う窓を混ぜる
        const g = o.lit && h < 0.1 ? o.lit : h < 0.26 ? mix(col, '#efe8d8', 0.55) : shade(col, 0.86 + h * 0.26);
        const za = z0 + f * fh + fh * 0.28;
        pane(c, b, face, org + i * s + s * 0.22, org + (i + 1) * s - s * 0.22, za, za + fh * hv, g, frame);
      }
    }
  }
  // 横に連なる窓（オフィスビル）
  function bandWin(c, b, z0, floors, col) {
    for (const face of 'LR') {
      const L = face === 'L', u0 = (L ? b.x : b.y) + 0.06, u1 = (L ? b.x + b.w : b.y + b.d) - 0.06, n = Math.max(2, Math.round((u1 - u0) * 3.2)), s = (u1 - u0) / n;
      for (let f = 0; f < floors; f++) {
        const za = z0 + f * FH + 1.2, zb = za + 2.6;
        for (let i = 0; i < n; i++) {
          const g = shade(col, 0.88 + hash(b.x + i, b.y + f, L ? 3 : 4) * 0.26);
          poly(c, onFace(b, face, u0 + i * s, u0 + (i + 1) * s, za, zb), L ? g : side(g));
        }
        poly(c, onFace(b, face, u0, u1, za, za + 1), rgba('#ffffff', L ? 0.18 : 0.08));
        poly(c, onFace(b, face, u0, u1, zb - 0.6, zb), rgba(SHADOW, 0.45));
        for (let i = 1; i < n; i++) { const u = u0 + i * s; poly(c, onFace(b, face, u - 0.012, u + 0.012, za, zb), rgba('#f2f4f6', L ? 0.75 : 0.4)); }
        poly(c, onFace(b, face, u0 - 0.03, u1 + 0.03, za - 0.45, za), rgba('#ffffff', L ? 0.6 : 0.25));
      }
    }
  }
  // 陸屋根：立ち上がり（パラペット）で囲い、床を一段下げる。床の高さを返す
  function flatRoof(c, b, z, wall, floor = '#c9ccd0', p = 1.7, t = 0.07) {
    const x0 = b.x + t, y0 = b.y + t, x1 = b.x + b.w - t, y1 = b.y + b.d - t, f = z - p;
    poly(c, qT(b.x, b.y, b.x + b.w, b.y + b.d, z), mix(wall, '#ffffff', 0.45), EDGE);
    c.save();
    c.beginPath(); qT(x0, y0, x1, y1, z).forEach((q, i) => i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])); c.clip();
    poly(c, qT(x0, y0, x1, y1, f), floor);
    poly(c, qL(y0, x0, x1, f, z), shade(wall, 0.92));
    poly(c, qR(x0, y0, y1, f, z), side(wall));
    poly(c, qT(x0, y0, x0 + p * SUN[0] * 2, y1, f), rgba(SHADOW, 0.28));
    c.restore();
    edgeLight(c, b, z, 0, 0.9);
    return f;
  }
  // 小物を屋上に置く：影を落としてから箱を描く
  function onRoof(c, x, y, w, d, z, h, col, top) {
    poly(c, shadowAt(boxPts(x, y, w, d, z, z + h * 1.6), z), rgba(SHADOW, 0.3));
    prism(c, x, y, w, d, z, h, top || mix(col, '#ffffff', 0.35), col, side(col), EDGE);
    edgeLight(c, { x, y, w, d }, z, h, 0.6);
  }
  // カーテンウォール：1枚ごとに映り込みの違うガラスと、縦横の方立
  function glassFaces(c, b, z0, h, col) {
    const fl = Math.round(h / FH);
    for (const face of 'LR') {
      const L = face === 'L', len = L ? b.w : b.d, org = L ? b.x : b.y, n = Math.max(2, Math.round(len * 4)), s = len / n;
      const base = L ? col : side(shade(col, 0.88)), at = L ? W(b.x, b.y + b.d, z0) : W(b.x + b.w, b.y + b.d, z0);
      poly(c, onFace(b, face, org, org + len, z0, z0 + h), wallGrad(c, face, at, h, [[0, shade(base, 0.72)], [0.45, base], [1, mix(base, '#eaf6ff', L ? 0.42 : 0.2)]]));
      for (let f = 0; f < fl; f++) for (let i = 0; i < n; i++) {
        const v = hash(b.x * 3 + i, b.y * 5 + f, L ? 5 : 6), z = z0 + f * FH;
        if (v > 0.72) poly(c, onFace(b, face, org + i * s, org + (i + 1) * s, z, Math.min(z + FH, z0 + h)), rgba('#ffffff', (v - 0.72) * (L ? 0.75 : 0.35)));
        else if (v < 0.2) poly(c, onFace(b, face, org + i * s, org + (i + 1) * s, z, Math.min(z + FH, z0 + h)), rgba('#1c3560', (0.2 - v) * 0.9));
      }
      // 雲の映り込み（斜めの明るい帯）
      c.save();
      c.beginPath(); onFace(b, face, org, org + len, z0, z0 + h).forEach((q, i) => i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])); c.clip();
      for (const [a, w, al] of [[0.5, 0.2, 0.2], [0.78, 0.07, 0.16]]) {
        const lo = z0 + h * a, dz = len * 26;
        poly(c, L ? [W(b.x, b.y + b.d, lo), W(b.x + b.w, b.y + b.d, lo + dz), W(b.x + b.w, b.y + b.d, lo + dz + h * w), W(b.x, b.y + b.d, lo + h * w)]
          : [W(b.x + b.w, b.y + b.d, lo - h * 0.1), W(b.x + b.w, b.y, lo + dz), W(b.x + b.w, b.y, lo + dz + h * w), W(b.x + b.w, b.y + b.d, lo - h * 0.1 + h * w)], rgba('#ffffff', L ? al : al * 0.5));
      }
      c.restore();
      for (let f = 1; f < h / FH; f++) poly(c, onFace(b, face, org, org + len, z0 + f * FH - 0.45, z0 + f * FH + 0.15), rgba(L ? '#eef6fb' : '#b9c6de', 0.42));
      for (let i = 1; i < n; i++) { const u = org + i * s; poly(c, onFace(b, face, u - 0.01, u + 0.01, z0, z0 + h), rgba(L ? '#f3f9fd' : '#c3cfe4', 0.4)); }
    }
    wallShade(c, b, z0, h);
    edgeLight(c, b, z0, h, 0.9);
  }
  // 切妻屋根（axis: 'x' なら棟が東西方向）
  // 軒と妻側を壁より外へ出し、瓦の段・棟・破風板を描く
  function gable(c, b, z, rh, col, axis, o = {}) {
    const { x, y, w, d } = b, e = o.eave === undefined ? 0.09 : o.eave, X = axis === 'x';
    const run = (X ? d : w) / 2, len = X ? w : d, ze = z - rh * e / run, zr = z + rh, dark = mix(col, '#1f2748', 0.45);
    // 屋根の座標：a＝棟に沿った位置、t＝軒(-1)〜棟(0)〜反対の軒(+1)
    const P = (a, t, up = 0) => { const k = Math.abs(t) * (run + e), h = zr - rh * k / run + up, m = (X ? y + d / 2 : x + w / 2) + Math.sign(t) * k; return X ? W(x + a, m, h) : W(m, y + a, h); };
    const a0 = -e, a1 = len + e, course = o.course || 1.5;
    const slope = (t, c0) => {
      poly(c, [P(a0, 0), P(a1, 0), P(a1, t), P(a0, t)], c0);
      const n = Math.max(2, Math.round(rh / course) + 1);
      for (let i = 1; i < n; i++) line(c, P(a0, t * i / n), P(a1, t * i / n), rgba(dark, 0.4), 0.35);
      line(c, P(a0, t), P(a1, t), dark, 0.7);           // 軒先の厚み
      line(c, P(a0, t, 0.5), P(a1, t, 0.5), 'rgba(255,250,235,.45)', 0.35);
    };
    // 奥の斜面 → 妻壁 → 手前の斜面
    slope(-1, X ? shade(col, 0.82) : mix(col, '#fff3d6', 0.16));
    if (X) poly(c, [W(x + w, y, z), W(x + w, y + d, z), W(x + w, y + d / 2, zr)], c._wallR || '#ccc');
    else poly(c, [W(x, y + d, z), W(x + w, y + d, z), W(x + w / 2, y + d, zr)], c._wallL || '#ddd');
    // 軒下の影
    if (X) poly(c, qL(y + d, x, x + w, z - 1.5, z), rgba(SHADOW, 0.32));
    else poly(c, [W(x, y + d, z), W(x + w / 2, y + d, zr), W(x + w, y + d, z), W(x + w, y + d, z - 1.2), W(x + w / 2, y + d, zr - 1.4), W(x, y + d, z - 1.2)], rgba(SHADOW, 0.3));
    if (o.vent !== false) { // 妻壁の換気口
      const m = X ? W(x + w, y + d / 2, z + rh * 0.42) : W(x + w / 2, y + d, z + rh * 0.42);
      c.beginPath(); c.arc(m[0], m[1], 0.7, 0, 7); c.fillStyle = 'rgba(60,66,90,.55)'; c.fill();
    }
    poly(c, [P(len, 0), P(a1, 0), P(a1, -1), P(len, -1)], rgba(dark, 0.9));   // 妻側の軒裏
    slope(1, X ? mix(col, '#ffe9c4', 0.08) : side(col));
    // 破風板と棟
    const barge = X ? '#e9e5dc' : '#fbf8f0';
    line(c, P(a1, 0), P(a1, 1), barge, 0.8); line(c, P(a1, 0), P(a1, -1), barge, 0.8);
    line(c, P(a0, 0, 0.3), P(a1, 0, 0.3), dark, 1.1); line(c, P(a0, 0, 0.7), P(a1, 0, 0.7), mix(col, '#ffffff', 0.45), 0.5);
    return P;
  }
  function hipRoof(c, b, z, rh, col) {
    const { x, y, w, d } = b, i = Math.min(w, d) / 2;
    const r0 = W(x + i, y + d / 2, z + rh), r1 = W(x + w - i, y + d / 2, z + rh);
    poly(c, [W(x, y, z), W(x + w, y, z), r1, r0], shade(col, 0.85), EDGE);
    poly(c, [W(x, y, z), W(x, y + d, z), r0], shade(col, 0.9), EDGE);
    poly(c, [W(x, y + d, z), W(x + w, y + d, z), r1, r0], col, EDGE);
    poly(c, [W(x + w, y, z), W(x + w, y + d, z), r1], side(col), EDGE);
    const dark = mix(col, '#1f2748', 0.45), lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const A = W(x, y + d, z), B = W(x + w, y + d, z), C = W(x + w, y, z);
    for (let t = 0.2; t < 0.95; t += 0.2) { line(c, lerp(A, r0, t), lerp(B, r1, t), rgba(dark, 0.45), 0.35); line(c, lerp(B, r1, t), lerp(C, r1, t), rgba(dark, 0.45), 0.35); }
    line(c, A, B, dark, 0.8); line(c, B, C, dark, 0.8);
    for (const [a, b2] of [[r0, r1], [B, r1], [A, r0]]) line(c, a, b2, mix(col, '#ffffff', 0.4), 0.7);
  }
  function sawRoof(c, b, z, col) {
    const n = Math.max(2, Math.round(b.w * 2.2)), s = b.w / n, th = 4;
    for (let i = 0; i < n; i++) {
      const x0 = b.x + i * s, x1 = x0 + s;
      poly(c, [W(x0, b.y, z), W(x0, b.y + b.d, z), W(x1, b.y + b.d, z + th), W(x1, b.y, z + th)], shade(col, 1.0), 'rgba(0,0,0,.15)');
      poly(c, [W(x1, b.y, z), W(x1, b.y + b.d, z), W(x1, b.y + b.d, z + th), W(x1, b.y, z + th)], '#7fa6c6', EDGE);
      poly(c, [W(x0, b.y + b.d, z), W(x1, b.y + b.d, z), W(x1, b.y + b.d, z + th)], shade(col, 0.96), EDGE);
      for (let k = 1; k < b.d * 4; k++) { const v = b.y + k / 4; line(c, W(x1, v, z), W(x1, v, z + th), 'rgba(255,255,255,.7)', 0.35); line(c, W(x0, v, z), W(x1, v, z + th), 'rgba(38,47,92,.13)', 0.3); }
      line(c, W(x1, b.y, z + th), W(x1, b.y + b.d, z + th), 'rgba(255,253,244,.9)', 0.5);
    }
  }
  const SIGN_STATS = [];
  function signText(c, b, z, text, bg, fg, face = 'L') {
    // 南向き面に看板
    const p = face === 'L' ? W(b.x + b.w / 2, b.y + b.d, z) : W(b.x + b.w, b.y + b.d / 2, z);
    c.save();
    c.translate(p[0], p[1]);
    c.transform(1, face === 'L' ? 0.5 : -0.5, 0, 1, 0, 0);
    // 看板が壁の幅に収まるよう文字サイズを調整（最小3px）
    const faceW = (face === 'L' ? b.w : b.d) * HW * 0.92;
    let fs = 5;
    c.font = `bold ${fs}px "Noto Sans JP", "Hiragino Sans", sans-serif`;
    let tw = c.measureText(text).width + 4;
    if (tw > faceW) {
      fs = Math.max(3, fs * (faceW - 4) / (tw - 4));
      c.font = `bold ${fs}px "Noto Sans JP", "Hiragino Sans", sans-serif`;
      tw = c.measureText(text).width + 4;
    }
    SIGN_STATS.push({ text, overflow: Math.max(0, tw - faceW), fs });
    c.fillStyle = bg; c.fillRect(-tw / 2, -fs * 0.8, tw, fs * 1.3);
    c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, 0, -fs * 0.15);
    c.restore();
  }

  /* ============================================================
   * タイル
   * ============================================================ */
  function tileAt(x, y) {
    if (x < 0 || y < 0 || x >= MW || y >= MH) return null;
    if (x >= LAND_W) return (x <= LAND_W + 1 && y >= 6 && y <= 11) ? 'quay' : 'sea';
    if (y === RAIL_Y) return x % PITCH === 0 ? 'cross' : 'rail';
    if (x % PITCH === 0 || y % PITCH === 0) return 'road';
    return 'lot';
  }
  const blockOf = (x, y) => [Math.floor(x / PITCH), Math.floor(y / PITCH)];
  const zoneAtTile = (x, y) => {
    if (tileAt(x, y) !== 'lot') return null;
    const [bx, by] = blockOf(x, y);
    return LAYOUT[by][bx];
  };

  /* ============================================================
   * 建物の生成
   * ============================================================ */
  const OBJS = [];
  const SURF = {};            // 'x,y' → 地表の種類
  const PARKED = [];          // 駐車場の車
  const EMITTERS = [];        // 煙突
  let curZone = null;

  const setSurf = (x, y, s) => { SURF[x + ',' + y] = s; };
  function addObj(o) { o.zone = curZone; OBJS.push(o); return o; }

  const WALLS_HOUSE = ['#f4efe6', '#ebe1d1', '#f7f3ec', '#e0d6c6', '#efe5d6', '#d9dfe3', '#f3e6dc'];
  const ROOFS_HOUSE = ['#7a4b3a', '#4f5d75', '#8a8f98', '#6b4f3f', '#3f6e8c', '#9c5a3c', '#5c6b52'];
  const WALLS_APT = ['#efece4', '#e6cfb4', '#cfd6dc', '#f0e2cc', '#c9a48a', '#e8ebe7', '#d8c3a5', '#b98a74'];

  // 切妻屋根つきの建物の外形（影用）
  const roofPts = (x, y, w, d, z, rh, axis) => boxPts(x, y, w, d, 0, z).concat(axis === 'x' ? [[x, y + d / 2, z + rh], [x + w, y + d / 2, z + rh]] : [[x + w / 2, y, z + rh], [x + w / 2, y + d, z + rh]]);
  const circlePts = (cx, cy, r, z) => Array.from({ length: 16 }, (_, i) => [cx + Math.cos(i * Math.PI / 8) * r, cy + Math.sin(i * Math.PI / 8) * r, z]);
  function house(x, y, R, floors) {
    const w = 1.05 + R() * 0.3, d = 1.0 + R() * 0.25;
    const fl = floors || (R() < 0.8 ? 2 : 1);
    const wall = pick(R, WALLS_HOUSE), roof = pick(R, ROOFS_HOUSE), axis = R() < 0.5 ? 'x' : 'y';
    addObj({
      x, y, w, d, ht: fl * FH + 7, kind: 'house', top: fl * FH, rise: 6, vol: [roofPts(x, y, w, d, fl * FH, 6, axis)],
      draw(c) {
        const X = axis === 'x', v = hash(x, y, 9), sideW = side(wall);
        box(c, this, 0, fl * FH, wall);
        // 1階と2階の張り分け・基礎
        if (v > 0.55) { const c2 = mix(wall, roof, 0.4); poly(c, qL(y + d, x, x + w, 0, FH), c2); poly(c, qR(x + w, y, y + d, 0, FH), side(c2)); wallShade(c, this, 0, fl * FH); }
        poly(c, qL(y + d, x, x + w, 0, 0.8), '#a9a59c'); poly(c, qR(x + w, y, y + d, 0, 0.8), side('#a9a59c'));
        const glass = '#6d86a0', b = this, frame = v > 0.3 ? '#fbfaf5' : '#4b4a4f';
        // 南面：1階は掃き出し窓と玄関、2階は窓が2つ
        pane(c, b, 'L', x + w * 0.1, x + w * 0.46, 0.9, 3.9, shade(glass, 1.05), frame);
        poly(c, qL(y + d, x + w * 0.62, x + w * 0.82, 0, 3.7), '#6b4a35'); poly(c, qL(y + d, x + w * 0.62, x + w * 0.65, 0, 3.7), '#8d6a4e');
        prism(c, x + w * 0.57, y + d, w * 0.3, 0.13, 3.9, 0.5, mix(roof, '#ffffff', 0.25), roof, side(roof));
        prism(c, x + w * 0.6, y + d, w * 0.24, 0.14, 0, 0.6, '#d5d0c6', '#bdb8ad', '#a09c98');
        if (fl > 1) {
          pane(c, b, 'L', x + w * 0.14, x + w * 0.42, FH + 1.3, FH + 3.7, glass, frame); pane(c, b, 'L', x + w * 0.62, x + w * 0.84, FH + 1.3, FH + 3.7, glass, frame);
          if (v > 0.4 && v < 0.8) { prism(c, x + w * 0.06, y + d, w * 0.44, 0.13, FH - 0.2, 1.9, mix(wall, '#ffffff', 0.5), shade(wall, 0.98), sideW, EDGE); }
        }
        for (let f = 0; f < fl; f++) { pane(c, b, 'R', y + d * 0.16, y + d * 0.36, f * FH + 1.4, f * FH + 3.5, glass, frame); pane(c, b, 'R', y + d * 0.6, y + d * 0.84, f * FH + 1.4, f * FH + 3.5, glass, frame); }
        prism(c, x + w, y + d * 0.42, 0.07, 0.12, 0, 1.7, '#f0f0ee', '#e2e2df', '#c2c6cf'); // 室外機
        c._wallR = sideW; c._wallL = sunlit(wall);
        const P = gable(c, this, fl * FH, 6, roof, axis);
        if (X && v < 0.42) { // 太陽光パネル
          const u0 = w * 0.16, u1 = w * 0.84, q = (a, t) => P(a, t, 0.4);
          poly(c, [q(u0, 0.2), q(u1, 0.2), q(u1, 0.78), q(u0, 0.78)], '#27406e', '#c9d3e2', 0.4);
          poly(c, [q(u0, 0.2), q(u0 + (u1 - u0) * 0.4, 0.2), q(u0 + (u1 - u0) * 0.15, 0.78), q(u0, 0.78)], 'rgba(255,255,255,.14)');
          for (let i = 1; i < 5; i++) line(c, q(u0 + (u1 - u0) * i / 5, 0.2), q(u0 + (u1 - u0) * i / 5, 0.78), 'rgba(200,214,235,.6)', 0.3);
          line(c, q(u0, 0.49), q(u1, 0.49), 'rgba(200,214,235,.6)', 0.3);
        }
      }
    });
  }
  /* ---------- 屋上の設備 ---------- */
  function acUnit(c, x, y, z, k = 1) { // 室外機（上にファン）
    onRoof(c, x, y, 0.24 * k, 0.2 * k, z, 2.2, '#dfe3e6', '#eef0f1');
    const p = W(x + 0.12 * k, y + 0.1 * k, z + 2.2); c.beginPath(); c.ellipse(p[0], p[1], 2 * k, 1 * k, 0, 0, 7); c.fillStyle = '#59636e'; c.fill();
  }
  function waterTank(c, x, y, z) { // 受水槽（脚つきの円筒）
    poly(c, shadowAt(circlePts(x, y, 0.15, z).concat(circlePts(x, y, 0.15, z + 9)), z), rgba(SHADOW, 0.3));
    for (const [i, j] of [[-0.1, 0.1], [0.1, 0.1], [0.1, -0.1]]) line(c, W(x + i, y + j, z), W(x + i, y + j, z + 2), '#7b828a', 0.5);
    const a = W(x, y, z + 2), t = W(x, y, z + 6), rx = 3.3, ry = 1.65, g = c.createLinearGradient(a[0] - rx, 0, a[0] + rx, 0);
    g.addColorStop(0, '#f6f1e4'); g.addColorStop(0.5, '#ddd8cc'); g.addColorStop(1, '#8f94a8');
    c.beginPath(); c.ellipse(a[0], a[1], rx, ry, 0, 0, Math.PI); c.ellipse(t[0], t[1], rx, ry, 0, Math.PI, 0, true); c.closePath(); c.fillStyle = g; c.fill();
    c.beginPath(); c.ellipse(t[0], t[1], rx, ry, 0, 0, 7); c.fillStyle = '#fbf8ef'; c.fill();
  }
  function duct(c, x, y, w, d, z) { onRoof(c, x, y, w, d, z, 1.1, '#b9c0c7', '#d3d8dc'); }
  function stairHouse(c, x, y, w, d, z, h, wall) { // 塔屋
    onRoof(c, x, y, w, d, z, h, mix(wall, '#cfd3d8', 0.4));
    poly(c, qL(y + d, x + w * 0.3, x + w * 0.62, z, z + Math.min(3, h * 0.75)), '#7e8791');
  }
  function apartment(x, y, w, d, floors, R, o = {}) {
    const wall = o.wall || pick(R, WALLS_APT);
    const home = o.balcony !== false && !o.sign && !o.cross, full = d;
    if (home) d -= 0.14; // バルコニーの分だけ外壁を下げ、外形は変えない（奥の街区を隠さないため）
    const body = { x, y, w, d };
    return addObj({
      x, y, w, d: full, ht: floors * FH + 4, kind: 'apt', top: floors * FH, vol: [boxPts(x, y, w, full, 0, floors * FH)],
      draw(c) {
        box(c, body, 0, floors * FH, wall, shade(wall, 0.95));
        if (home) {
          // 東面は小窓、南面は掃き出し窓とバルコニー（下の階から順に重ねる）
          windows(c, body, 0, floors, { per: 1.5, color: '#6b839c', faces: 'R', hv: 0.46 });
          const n = Math.max(1, Math.round(w / 0.62)), u = w / n, by0 = y + d, rail = o.rail || mix(wall, '#ffffff', 0.25), glassRail = hash(x, y, 3) > 0.6;
          for (let f = 0; f < floors; f++) {
            const z = f * FH;
            for (let i = 0; i < n; i++) {
              const h = hash(x + i * 1.3, y + f * 2.1, 7), g = h < 0.08 ? '#f6e3a4' : h < 0.3 ? '#b9b7b4' : shade('#6b839c', 0.8 + h * 0.3);
              pane(c, body, 'L', x + (i + 0.14) * u, x + (i + 0.86) * u, z + 0.7, z + 3.9, g, '#f1efe9');
            }
            poly(c, qL(by0, x + 0.04, x + w - 0.04, z + 3.4, z + FH - 0.3), rgba(SHADOW, 0.3)); // 上のバルコニーの影
            if (f === 0) { prism(c, x + 0.04, by0, w - 0.08, 0.1, 0, 1.2, '#8fbf6f', '#6fa556', '#557f58'); continue; }
            for (let i = 0; i <= n; i++) { const px = x + 0.04 + (w - 0.08) * i / n; poly(c, qR(px, by0, by0 + 0.13, z, z + FH - 0.4), side(wall)); } // 隣戸との仕切り
            prism(c, x + 0.04, by0, w - 0.08, 0.14, z - 0.5, glassRail ? 0.7 : 1.9, mix(rail, '#ffffff', 0.5), shade(rail, 0.95), side(rail), EDGE);
            if (glassRail) { poly(c, qL(by0 + 0.14, x + 0.04, x + w - 0.04, z + 0.2, z + 1.8), 'rgba(186,216,230,.72)'); poly(c, qR(x + w - 0.04, by0, by0 + 0.14, z + 0.2, z + 1.8), 'rgba(140,170,200,.7)'); }
            line(c, W(x + 0.04, by0 + 0.14, z + (glassRail ? 1.8 : 1.4)), W(x + w - 0.04, by0 + 0.14, z + (glassRail ? 1.8 : 1.4)), 'rgba(255,255,255,.85)', 0.4);
          }
        } else windows(c, body, 0, floors, { per: o.per || 2.2, color: o.win || '#6b839c', lit: '#f6e7a9' });
        const rz = flatRoof(c, body, floors * FH, wall);
        stairHouse(c, x + w * 0.62, y + d * 0.18, Math.min(0.5, w * 0.3), Math.min(0.4, d * 0.5), rz, 4.6, wall);
        if (!o.cross) {
          if (home && floors > 3) waterTank(c, x + w * 0.3, y + d * 0.42, rz);
          for (let i = 0; i < Math.min(4, Math.floor(w * 1.3)); i++) acUnit(c, x + 0.16 + i * 0.32, y + d * 0.66, rz, 0.85);
        } else for (let i = 0; i < 4; i++) acUnit(c, x + 0.25 + i * 0.36, y + d - 0.42, rz);
        if (!home) { // 1階の出入口
          poly(c, qL(y + d, x + w * 0.42, x + w * 0.58, 0, 3.8), '#43586c'); prism(c, x + w * 0.38, y + d, w * 0.24, 0.16, 4, 0.6, '#eceff1', '#d5d9dc', '#a9b0ba');
        }
        if (o.sign) signText(c, body, floors * FH - 2, o.sign, o.signBg || '#c0392b', '#fff');
        if (o.cross) { // 病院の赤十字
          const cx = x + w / 2, cy = y + d / 2, zt = rz + 0.1;
          poly(c, qT(cx - 0.45, cy - 0.12, cx + 0.45, cy + 0.12, zt), '#d63031');
          poly(c, qT(cx - 0.12, cy - 0.45, cx + 0.12, cy + 0.45, zt), '#d63031');
        }
      }
    });
  }
  function tower(x, y, w, d, floors, R, o = {}) {
    const col = o.glass || pick(R, ['#7fa7c9', '#8db6c7', '#6f94b8', '#9fb3c4', '#7aa0b0']);
    const top = floors * FH;
    return addObj({
      x, y, w, d, ht: top + 10, kind: 'tower', top, vol: [boxPts(x, y, w, d, 0, top), boxPts(x + w * 0.25, y + d * 0.25, w * 0.5, d * 0.5, top, top + 4)],
      draw(c) {
        if (o.style === 'band') {
          const wall = o.wall || '#e6e3dd';
          box(c, this, 0, top, wall);
          bandWin(c, this, 0, floors, shade(col, 0.85));
        } else {
          glassFaces(c, this, 0, top, col);
        }
        const rz = flatRoof(c, this, top, o.style === 'band' ? (o.wall || '#e6e3dd') : '#b9c6d2', '#b9bec5', 2.2, 0.08);
        // ロビー：柱の並ぶ吹き抜けと庇
        const lb = FH * 1.25, cw = o.style === 'band' ? (o.wall || '#e6e3dd') : '#dfe6ec';
        for (const face of 'LR') {
          const L = face === 'L', u0 = L ? x : y, u1 = u0 + (L ? w : d), n = Math.max(2, Math.round((u1 - u0) * 2.4));
          poly(c, onFace(this, face, u0, u1, 0, lb), L ? '#3d5165' : '#2f3f59');
          poly(c, onFace(this, face, u0, u1, 0.4, lb * 0.55), rgba('#ffe2a6', L ? 0.42 : 0.3));
          for (let i = 0; i <= n; i++) { const u = u0 + (u1 - u0 - 0.07) * i / n; poly(c, onFace(this, face, u, u + 0.07, 0, lb), L ? cw : side(cw)); }
        }
        prism(c, x + w * 0.3, y + d, w * 0.4, 0.16, lb - 1, 0.7, '#f3f5f7', '#dfe3e7', '#a9b2c0', EDGE);
        // 屋上
        onRoof(c, x + w * 0.25, y + d * 0.25, w * 0.5, d * 0.5, rz, top + 4 - rz, '#c6cbd1');
        for (let i = 0; i < Math.floor(w * 1.6); i++) acUnit(c, x + 0.16 + i * 0.34, y + d - 0.34, rz, 0.9);
        if (w > 2) { duct(c, x + 0.14, y + d * 0.3, 0.12, d * 0.45, rz); duct(c, x + w * 0.8, y + d * 0.3, 0.1, d * 0.3, rz); }
        { // 塔屋のルーバー
          const pb = { x: x + w * 0.25, y: y + d * 0.25, w: w * 0.5, d: d * 0.5 };
          for (let z = rz + 1.2; z < top + 3.4; z += 0.9) { line(c, W(pb.x + 0.04, pb.y + pb.d, z), W(pb.x + pb.w - 0.04, pb.y + pb.d, z), 'rgba(70,80,105,.35)', 0.35); line(c, W(pb.x + pb.w, pb.y + 0.04, z), W(pb.x + pb.w, pb.y + pb.d - 0.04, z), 'rgba(50,60,95,.4)', 0.35); }
        }
        if (o.heli) {
          const cx = x + w / 2, cy = y + d / 2;
          poly(c, qT(cx - 0.35, cy - 0.35, cx + 0.35, cy + 0.35, top + 4.05), '#5d6670');
          c.save(); const p = W(cx, cy, top + 4.05); c.translate(p[0], p[1]); c.scale(1, 0.5); c.rotate(Math.PI / 4);
          c.fillStyle = '#fff'; c.font = 'bold 7px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('H', 0, 0); c.restore();
        }
        if (o.sign) signText(c, this, top - 3, o.sign, o.signBg || '#1f2733', '#fff');
        if (o.antenna) { const at = h => W(x + w / 2, y + d / 2, top + h); line(c, at(4), at(9), '#8d949c', 1.4); line(c, at(9), at(16), '#c9453a', 0.8); line(c, at(12), at(14), '#ffffff', 0.8); }
      }
    });
  }
  function shop(x, y, w, d, floors, R, o = {}) {
    const wall = o.wall || pick(R, ['#f1e3cf', '#e8d6c3', '#f3ede2', '#e3d2bf', '#ddd8cf']);
    const aw = o.awning || pick(R, ['#d64545', '#2d8a5e', '#e08a2e', '#3a6db5', '#8b4fb3', '#c9a227']);
    return addObj({
      x, y, w, d, ht: floors * FH + 4, kind: 'shop', top: floors * FH, vol: [boxPts(x, y, w, d, 0, floors * FH)],
      draw(c) {
        box(c, this, 0, floors * FH, wall);
        windows(c, this, FH, floors - 1, { per: 1.5, color: '#7d90a3' });
        // 1階：ショーウィンドウ＋日除け
        poly(c, qL(y + d, x + 0.08, x + w - 0.08, 0.3, FH - 1.4), '#cfe3ef');
        poly(c, qR(x + w, y + 0.08, y + d - 0.08, 0.3, FH - 1.4), '#a8c1d1');
        for (let i = 1; i < Math.round(w * 3); i++) poly(c, qL(y + d, x + w * i / Math.round(w * 3) - 0.015, x + w * i / Math.round(w * 3) + 0.015, 0.3, FH - 1.4), '#f3f3ef');
        poly(c, qL(y + d, x + 0.08, x + w - 0.08, 0.3, 1.5), 'rgba(255,214,140,.45)');
        poly(c, qL(y + d, x + w * 0.42, x + w * 0.58, 0, FH - 1.5), '#5b7386');
        if (aw === '#ffffff') prism(c, x - 0.03, y + d, w + 0.06, 0.16, FH - 1.6, 0.8, '#fbfbf9', '#ecebe6', '#b9bfcc', EDGE);
        else {
          const n = Math.max(3, Math.round(w * 5)), m = Math.max(3, Math.round(d * 5)), lt = mix(aw, '#ffffff', 0.72);
          for (let i = 0; i < n; i++) { const a = x + w * i / n, b = x + w * (i + 1) / n, k = i % 2 ? lt : aw; poly(c, [W(a, y + d, FH), W(b, y + d, FH), W(b, y + d + 0.22, FH - 1.6), W(a, y + d + 0.22, FH - 1.6)], k); poly(c, qL(y + d + 0.22, a, b, FH - 2.2, FH - 1.6), shade(k, 0.86)); }
          for (let i = 0; i < m; i++) { const a = y + d * i / m, b = y + d * (i + 1) / m, k = side(i % 2 ? lt : aw); poly(c, [W(x + w, a, FH), W(x + w, b, FH), W(x + w + 0.22, b, FH - 1.6), W(x + w + 0.22, a, FH - 1.6)], k); poly(c, qR(x + w + 0.22, a, b, FH - 2.2, FH - 1.6), shade(k, 0.86)); }
          poly(c, [W(x + w, y + d, FH), W(x + w, y + d + 0.22, FH - 1.6), W(x + w + 0.22, y + d, FH - 1.6)], side(aw));
        }
        if (o.band) {
          poly(c, qL(y + d, x, x + w, floors * FH - 2.2, floors * FH - 0.4), o.band);
          poly(c, qR(x + w, y, y + d, floors * FH - 2.2, floors * FH - 0.4), shade(o.band, 0.8));
        }
        const rz = flatRoof(c, this, floors * FH, o.band || wall, '#cdc8bf', 1.4, 0.06);
        acUnit(c, x + w * 0.62, y + d * 0.3, rz); if (w > 1.2) { acUnit(c, x + w * 0.62 - 0.36, y + d * 0.3, rz); duct(c, x + w * 0.2, y + d * 0.5, w * 0.3, 0.1, rz); }
        if (floors > 2) stairHouse(c, x + 0.12, y + 0.12, 0.3, 0.26, rz, 3.6, wall);
        if (o.sign) signText(c, this, floors * FH - 0.4, o.sign, o.signBg || (aw === '#ffffff' ? o.band : aw), '#fff');
      }
    });
  }
  // シャッター：横の桟と、上の庇、足元の警戒色
  function shutter(c, y, x0, x1, h) {
    poly(c, qL(y, x0 - 0.04, x1 + 0.04, 0, h + 0.4), '#6e7780'); poly(c, qL(y, x0, x1, 0, h), '#a9b1b8');
    for (let z = 0.8; z < h; z += 0.8) line(c, W(x0, y, z), W(x1, y, z), 'rgba(60,70,90,.3)', 0.3);
    poly(c, qL(y, x0, x1, h - 0.9, h), rgba(SHADOW, 0.3)); poly(c, qL(y, x0, x1, 0, 0.5), '#d9a92c');
    prism(c, x0 - 0.05, y, x1 - x0 + 0.1, 0.12, h + 0.3, 0.5, '#e6e9eb', '#c9ced3', '#959dab');
  }
  function factory(x, y, w, d, h, R, o = {}) {
    const wall = o.wall || pick(R, ['#d7d3c8', '#cfd6d9', '#d9d0c0', '#c7cdd1']);
    return addObj({
      x, y, w, d, ht: h + 8, kind: 'factory', top: h, rise: o.saw ? 4 : 0, vol: [boxPts(x, y, w, d, 0, h + (o.saw ? 3 : 0))],
      draw(c) {
        box(c, this, 0, h, wall, shade(wall, 0.9));
        // 波板
        for (let i = 1; i < w * 6; i++) line(c, W(x + i / 6, y + d, 0), W(x + i / 6, y + d, h), 'rgba(0,0,0,.07)', 0.4);
        for (let i = 1; i < d * 6; i++) line(c, W(x + w, y + i / 6, 0), W(x + w, y + i / 6, h), 'rgba(0,0,0,.08)', 0.4);
        // シャッター
        shutter(c, y + d, x + w * 0.12, x + w * 0.12 + Math.min(0.7, w * 0.3), Math.min(h * 0.6, 7));
        if (w > 2) shutter(c, y + d, x + w * 0.4, x + w * 0.4 + 0.7, Math.min(h * 0.6, 7));
        poly(c, qL(y + d, x, x + w, h - 0.8, h), o.signBg || '#4a6a8a'); poly(c, qR(x + w, y, y + d, h - 0.8, h), side(o.signBg || '#4a6a8a'));
        bandWin(c, { x, y, w, d }, h - FH - 0.5, 1, '#9db6c8');
        if (!o.saw) flatRoof(c, this, h, wall, mix(wall, '#8f979f', 0.35), 1.3, 0.05);
        if (!o.saw) for (let i = 0; i < Math.floor(w); i++) { acUnit(c, x + 0.25 + i * 0.7, y + d * 0.3, h - 1.3, 1.1); if (w > 2) duct(c, x + 0.3 + i * 0.7, y + d * 0.55, 0.1, d * 0.28, h - 1.3); }
        if (o.saw) sawRoof(c, this, h, shade(wall, 0.95));
        if (o.sign) signText(c, w > 2 ? { x, y, w: w * (o.signW || 0.55), d } : this, h - 1, o.sign, o.signBg || '#2c5282', '#fff'); // 大きい工場は煙突に隠れない西寄りに
      }
    });
  }
  function warehouse(x, y, w, d, h, R, o = {}) {
    const wall = o.wall || pick(R, ['#cfd3d6', '#d8cfc0', '#c4cbd0', '#bfc8c0']);
    const roof = o.roof || pick(R, ['#6f8196', '#7d8f7a', '#8a7a6a', '#5e7a8c']);
    return addObj({
      x, y, w, d, ht: h + 5, kind: 'warehouse', top: h, rise: 3.5, vol: [roofPts(x, y, w, d, h, 3.5, 'x')],
      draw(c) {
        box(c, this, 0, h, wall);
        for (let i = 0; i < Math.floor(w); i++) shutter(c, y + d, x + i + 0.2, x + i + 0.8, h * 0.6);
        c._wallR = side(wall); c._wallL = sunlit(wall);
        gable(c, this, h, 3.5, roof, 'x', { course: 9, vent: false, eave: 0.05 });
        for (let i = 1; i < w * 7; i++) line(c, W(x + i / 7, y + d / 2, h + 3.5), W(x + i / 7, y + d + 0.05, h - 0.3), i % 2 ? 'rgba(30,38,70,.16)' : 'rgba(255,255,255,.16)', 0.35);
      }
    });
  }
  function tank(cx, cy, r, h, col) {
    return addObj({
      x: cx - r, y: cy - r, w: 2 * r, d: 2 * r, ht: h + 4, kind: 'tank', pad: 6, vol: [circlePts(cx, cy, r, 0).concat(circlePts(cx, cy, r, h))],
      draw(c) {
        const rx = r * HW * Math.SQRT2, ry = r * HH * Math.SQRT2, p0 = W(cx, cy, 0), p1 = W(cx, cy, h);
        const g = c.createLinearGradient(p0[0] - rx, 0, p0[0] + rx, 0);
        g.addColorStop(0, shade(col, 0.94)); g.addColorStop(0.22, shade(col, 1.08)); g.addColorStop(0.55, shade(col, 0.92)); g.addColorStop(1, side(shade(col, 0.72)));
        c.beginPath(); c.ellipse(p0[0], p0[1], rx, ry, 0, 0, Math.PI); c.lineTo(p1[0] - rx, p1[1]); c.ellipse(p1[0], p1[1], rx, ry, 0, Math.PI, 0, true); c.closePath();
        c.fillStyle = g; c.fill(); c.strokeStyle = EDGE; c.lineWidth = 0.5; c.stroke();
        c.beginPath(); c.ellipse(p1[0], p1[1], rx, ry, 0, 0, Math.PI * 2); c.fillStyle = shade(col, 1.12); c.fill(); c.stroke();
        c.beginPath(); c.ellipse(p1[0], p1[1], rx * 0.6, ry * 0.6, 0, 0, Math.PI * 2); c.strokeStyle = 'rgba(0,0,0,.12)'; c.stroke();
        // 胴の継ぎ目と、縁の光、手すり
        for (const k of [0.33, 0.66]) { const q = W(cx, cy, h * k); c.beginPath(); c.ellipse(q[0], q[1], rx, ry, 0, 0, Math.PI); c.strokeStyle = 'rgba(38,47,92,.16)'; c.lineWidth = 0.4; c.stroke(); }
        c.beginPath(); c.ellipse(p1[0], p1[1] - 1.2, rx * 0.97, ry * 0.97, 0, 0, Math.PI * 2); c.strokeStyle = 'rgba(110,120,140,.75)'; c.lineWidth = 0.35; c.stroke();
        for (let i = 0; i < 18; i++) { const a = i * Math.PI / 9, ex = p1[0] + Math.cos(a) * rx * 0.97, ey = p1[1] + Math.sin(a) * ry * 0.97; line(c, [ex, ey], [ex, ey - 1.2], 'rgba(110,120,140,.75)', 0.3); }
        c.beginPath(); c.ellipse(p1[0], p1[1], rx, ry, 0, 0.2, Math.PI - 0.1); c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 0.6; c.stroke();
        // 階段
        c.beginPath(); c.moveTo(p0[0] - rx * 0.3, p0[1] + ry * 0.95); c.lineTo(p1[0] + rx * 0.5, p1[1] + ry * 0.85);
        c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 0.6; c.stroke();
      }
    });
  }
  function chimney(x, y, h, o = {}) {
    const ob = addObj({
      x, y, w: 0.3, d: 0.3, ht: h + 2, kind: 'chimney',
      draw(c) {
        const bands = 6;
        for (let i = 0; i < bands; i++) {
          const z0 = h * i / bands, col = (i % 2 === 0 || o.plain) ? '#d9d4cc' : '#d24b3e';
          prism(c, x, y, 0.3, 0.3, z0, h / bands, '#555', col, shade(col, 0.78));
        }
        poly(c, qT(x, y, x + 0.3, y + 0.3, h), '#333');
      }
    });
    EMITTERS.push({ x: x + 0.15, y: y + 0.15, z: h, t: Math.random(), rate: o.rate || 0.35, zone: curZone });
    return ob;
  }
  function tree(x, y, R, s = 1, col) {
    const c1 = col || pick(R, ['#4d9a4a', '#5aa64f', '#3f8a46', '#6aae55', '#4b9161']);
    const r = (3.2 + R() * 1.6) * s, th = 3 + R() * 2;
    addObj({
      x: x - 0.15, y: y - 0.15, w: 0.3, d: 0.3, ht: th + r * 2 + 2, kind: 'tree', pad: r + 2, vol: [circlePts(x, y, r / 23, th + r * 0.5).concat(circlePts(x, y, r / 32, th + r * 1.5)), boxPts(x - 0.03, y - 0.03, 0.06, 0.06, 0, th)],
      draw(c) {
        const p = W(x, y, 0), v = hash(x, y, 11);
        line(c, p, [p[0], p[1] - th - r * 0.4], '#6b4e34', 1.3); line(c, [p[0] - 0.35, p[1]], [p[0] - 0.35, p[1] - th], '#957250', 0.5);
        const cx = p[0], cy = p[1] - th - r * 0.85, dark = mix(shade(c1, 0.6), '#24407a', 0.22), light = mix(c1, '#fff2a8', 0.32);
        const ball = (dx, dy, k, col) => { c.beginPath(); c.arc(cx + dx * r, cy + dy * r, k * r, 0, 7); c.fillStyle = col; c.fill(); };
        if (v < 0.18) { // 針葉樹：三段の円錐
          for (let i = 0; i < 3; i++) {
            const yb = cy + r * (0.8 - i * 0.75), wd = r * (0.95 - i * 0.2), tp = yb - r * 1.25;
            c.beginPath(); c.moveTo(cx, tp); c.lineTo(cx + wd, yb); c.quadraticCurveTo(cx, yb + wd * 0.5, cx - wd, yb); c.closePath(); c.fillStyle = shade(c1, 0.72); c.fill();
            c.beginPath(); c.moveTo(cx, tp); c.lineTo(cx + wd * 0.1, yb + wd * 0.25); c.quadraticCurveTo(cx - wd * 0.6, yb + wd * 0.2, cx - wd, yb); c.closePath(); c.fillStyle = shade(c1, 1.02); c.fill();
          }
          return;
        }
        // 広葉樹：葉のかたまりを、暗い側から明るい側へ重ねる
        for (const [dx, dy, k] of [[0.42, 0.25, 0.62], [-0.45, 0.28, 0.6], [0, 0.35, 0.66], [0.12, -0.35, 0.72]]) ball(dx, dy, k, dark);
        for (const [dx, dy, k] of [[0.3, 0.05, 0.55], [-0.42, 0.12, 0.54], [-0.05, 0.12, 0.6], [-0.02, -0.42, 0.62]]) ball(dx, dy, k, c1);
        for (const [dx, dy, k] of [[-0.48, -0.02, 0.33], [-0.18, -0.55, 0.38], [0.2, -0.18, 0.26]]) ball(dx, dy, k, light);
        for (let i = 0; i < 9; i++) { const a = hash(x, i, 1) * 6.3, q = Math.sqrt(hash(y, i, 2)) * 0.85; ball(Math.cos(a) * q, Math.sin(a) * q - 0.08, 0.09, i % 2 ? rgba(light, 0.9) : rgba(dark, 0.55)); }
      }
    });
  }
  function greenhouse(x, y, w, d) {
    addObj({
      x, y, w, d, ht: 8, kind: 'greenhouse',
      draw(c) {
        prism(c, x, y, w, d, 0, 3, 'rgba(240,248,250,.9)', 'rgba(225,238,242,.92)', 'rgba(200,218,226,.92)', 'rgba(120,140,150,.4)');
        c._wallR = 'rgba(205,222,230,.95)'; c._wallL = 'rgba(230,240,244,.95)';
        gable(c, this, 3, 3, '#e6f1f4', 'x', { eave: 0, vent: false, course: 9 });
        for (let i = 0; i <= 6; i++) { const u = x + w * i / 6; line(c, W(u, y + d, 0), W(u, y + d, 3), 'rgba(120,145,155,.7)', 0.3); line(c, W(u, y + d, 3), W(u, y + d / 2, 6), 'rgba(120,145,155,.7)', 0.3); }
      }
    });
  }
  function playground(x, y) {
    return addObj({
      x, y, w: 0.8, d: 0.6, ht: 8, kind: 'play',
      draw(c) {
        prism(c, x, y, 0.15, 0.15, 0, 6, '#e74c3c', '#e74c3c', '#b03a2e');
        prism(c, x + 0.65, y, 0.15, 0.15, 0, 6, '#e74c3c', '#e74c3c', '#b03a2e');
        prism(c, x, y, 0.8, 0.15, 6, 0.8, '#f1c40f', '#f1c40f', '#c29d0b');
        poly(c, [W(x + 0.2, y + 0.3, 3), W(x + 0.6, y + 0.3, 3), W(x + 0.6, y + 0.6, 0), W(x + 0.2, y + 0.6, 0)], '#3498db');
      }
    });
  }

  /* ---------- 地域ごとの街区生成 ---------- */
  const fillSurf = (ox, oy, s, x0 = 0, y0 = 0, x1 = 3, y1 = 3) => { for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) setSurf(ox + i, oy + j, s); };
  function parking(ox, oy, tiles, R) {
    tiles.forEach(([i, j]) => {
      setSurf(ox + i, oy + j, 'parking');
      for (let k = 0; k < 3; k++) if (R() < 0.7) PARKED.push({ x: ox + i + 0.12 + k * 0.3, y: oy + j + 0.3, col: pick(R, CAR_COLORS) });
    });
  }

  const GEN = {
    A(ox, oy, R, key) {
      fillSurf(ox, oy, 'grass');
      if (key === '3,1') { // 小学校
        fillSurf(ox, oy, 'yard', 0, 2, 3, 3);
        Object.assign(apartment(ox + 0.15, oy + 0.25, 3.7, 1.25, 3, R, { wall: '#f2efe8', sign: '小学校', signBg: '#2b6cb0' }), { fac: 'school', site: { x: ox, y: oy, w: 4, d: 4 } });
        addObj({ // 時計塔
          x: ox + 1.75, y: oy + 0.55, w: 0.5, d: 0.5, ht: 30, kind: 'clock', vol: [boxPts(ox + 1.75, oy + 0.55, 0.5, 0.5, 15, 23)],
          draw(c) {
            const { x, y } = this;
            prism(c, x, y, 0.5, 0.5, 15, 8, '#e2ddd2', '#f2efe8', '#cfc9bd', EDGE);
            const p = W(x + 0.25, y + 0.5, 19); c.beginPath(); c.ellipse(p[0] - 2, p[1] - 1, 2.2, 2.6, 0, 0, 7); c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#333'; c.lineWidth = 0.4; c.stroke();
            line(c, [p[0] - 2, p[1] - 1], [p[0] - 2, p[1] - 2.8], '#333', 0.4); line(c, [p[0] - 2, p[1] - 1], [p[0] - 0.8, p[1] - 0.6], '#333', 0.4);
            c._wallR = '#cfc9bd'; c._wallL = '#f2efe8'; hipRoof(c, this, 23, 5, '#2b6cb0');
          }
        }).fac = 'school2';
        warehouse(ox + 2.5, oy + 1.65, 1.3, 0.7, 6, R, { wall: '#e8e1d0', roof: '#5b7a99' });
        for (let i = 0; i < 4; i++) tree(ox + 0.3 + i * 1.1, oy + 3.85, R, 0.8);
        return;
      }
      if (key === '5,0') { // 街区公園
        fillSurf(ox, oy, 'park', 0, 2, 3, 3);
        house(ox + 0.4, oy + 0.35, R); house(ox + 2.4, oy + 0.3, R);
        tree(ox + 1.8, oy + 1.5, R); playground(ox + 1.2, oy + 2.6).fac = 'park';
        addObj({ // 公園の看板
          x: ox + 0.2, y: oy + 2.15, w: 0.5, d: 0.1, ht: 10, kind: 'parksign',
          draw(c) { const { x, y } = this; prism(c, x + 0.05, y, 0.05, 0.05, 0, 4, '#6b4e34', '#6b4e34', '#5a412b'); prism(c, x + 0.4, y, 0.05, 0.05, 0, 4, '#6b4e34', '#6b4e34', '#5a412b'); prism(c, x, y, 0.5, 0.08, 4, 3, '#2f855a', '#38a169', '#2f855a'); }
        }).fac = 'park';
        for (let i = 0; i < 6; i++) tree(ox + 0.3 + R() * 3.4, oy + 2.2 + R() * 1.6, R, 0.9);
        return;
      }
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        const lx = ox + i * 2, ly = oy + j * 2;
        house(lx + 0.3 + R() * 0.3, ly + 0.25 + R() * 0.3, R);
        if (R() < 0.85) tree(lx + 1.65 + R() * 0.2, ly + 1.65 + R() * 0.2, R, 0.75);
      }
    },
    B(ox, oy, R, key) {
      fillSurf(ox, oy, 'grass');
      const special = Math.floor(R() * 4);
      for (let k = 0; k < 4; k++) {
        const i = k % 2, j = k >> 1, lx = ox + i * 2, ly = oy + j * 2;
        if (k === special && key !== '4,1') {
          setSurf(lx + 1, ly + 1, 'pave'); setSurf(lx, ly + 1, 'pave');
          shop(lx + 0.25, ly + 0.35, 1.4, 1.1, 1, R, { band: pick(R, ['#2f9e6a', '#2b6cb0', '#e67e22']), sign: 'コンビニ', awning: '#ffffff' }).fac = 'conbini';
        } else if (key === '4,1' && k === 0) { // 保育所
          setSurf(lx, ly + 1, 'yard'); setSurf(lx + 1, ly + 1, 'yard');
          Object.assign(addObj({
            x: lx + 0.25, y: ly + 0.25, w: 1.5, d: 0.9, ht: 14, kind: 'nursery',
            draw(c) {
              box(c, this, 0, FH, '#fff3d6');
              windows(c, this, 0, 1, { per: 1.5, color: '#f6ad55', hv: 0.5 });
              c._wallR = side('#fff3d6'); c._wallL = '#fff3d6';
              gable(c, this, FH, 4, '#ed8936', 'x');
              signText(c, this, FH - 1.2, '保育所', '#d69e2e', '#fff');
            }
          }), { fac: 'nursery', site: { x: lx, y: ly, w: 2, d: 2 } });
          playground(lx + 1.15, ly + 1.35);
        } else if (k === (special + 2) % 4) {
          apartment(lx + 0.2, ly + 0.3, 1.6, 1.1, 2, R, { per: 2, wall: '#efe8dc', balcony: true });
        } else {
          house(lx + 0.3 + R() * 0.3, ly + 0.3 + R() * 0.3, R);
          tree(lx + 1.7, ly + 1.7, R, 0.7);
        }
      }
    },
    H(ox, oy, R, key) {
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) setSurf(ox + i, oy + j, ((i >> 1) + (j >> 1) + (key === '0,1' ? 1 : 0)) % 2 ? 'field' : 'paddy');
      const corner = key === '1,0' ? [2, 2] : key === '0,1' ? [0, 2] : [2, 0];
      fillSurf(ox, oy, 'grass', corner[0], corner[1], corner[0] + 1, corner[1] + 1);
      const fx = ox + corner[0], fy = oy + corner[1];
      if (key === '1,0') { // 農産物直売所
        setSurf(fx, fy + 1, 'pave'); setSurf(fx + 1, fy + 1, 'pave');
        shop(fx + 0.25, fy + 0.25, 1.4, 0.9, 1, R, { wall: '#c89f6b', awning: '#5a8f3c', sign: '直売所', signBg: '#5a8f3c' }).fac = 'farmstand';
        PARKED.push({ x: fx + 0.4, y: fy + 1.45, col: '#e8e8e8' }, { x: fx + 1.1, y: fy + 1.45, col: '#c0392b' });
      } else {
        const b = { x: fx + 0.2, y: fy + 0.25, w: 1.5, d: 1.2 };
        addObj({
          ...b, ht: 22, kind: 'farmhouse',
          draw(c) { box(c, this, 0, 2 * FH, '#efe6d2'); windows(c, this, 0, 2, { per: 1 }); hipRoof(c, this, 2 * FH, 7, '#3e4a5c'); }
        });
        tree(fx + 1.8, fy + 1.7, R, 0.9);
      }
      // ビニールハウス
      const gx = corner[0] === 0 ? ox + 2.1 : ox + 0.1;
      greenhouse(gx, oy + (corner[1] === 0 ? 2.3 : 0.3), 1.7, 0.6);
      greenhouse(gx, oy + (corner[1] === 0 ? 3.1 : 1.1), 1.7, 0.6);
    },
    C(ox, oy, R, key) {
      fillSurf(ox, oy, 'grass');
      if (key === '3,2') { // 病院
        parking(ox, oy, [[0, 3], [1, 3], [2, 3], [3, 3]], R);
        Object.assign(apartment(ox + 0.2, oy + 0.2, 3.5, 2.2, 6, R, { wall: '#f5f6f7', cross: true, sign: '病院', signBg: '#2f855a', win: '#7fa0b8' }), { fac: 'hospital', site: { x: ox, y: oy, w: 4, d: 4 } });
        return;
      }
      apartment(ox + 0.2, oy + 0.25, 3.5, 1.0, 4 + Math.floor(R() * 2), R);
      apartment(ox + 0.2, oy + 2.3, 3.5, 1.0, 4 + Math.floor(R() * 2), R);
      for (let i = 0; i < 4; i++) tree(ox + 0.4 + i * 1.0, oy + 1.75, R, 0.7);
    },
    D(ox, oy, R, key) {
      fillSurf(ox, oy, 'grass');
      if (key === '2,3') { // スーパー
        parking(ox, oy, [[0, 2], [1, 2], [2, 2]], R);
        shop(ox + 0.2, oy + 0.2, 3.5, 1.6, 2, R, { wall: '#f1ece2', awning: '#e67e22', sign: 'スーパー', signBg: '#e67e22' });
        apartment(ox + 0.2, oy + 3.0, 2.6, 0.85, 7, R);
        tree(ox + 3.5, oy + 2.6, R, 0.8);
        return;
      }
      apartment(ox + 0.2, oy + 0.2, 2.0, 2.0, 7 + Math.floor(R() * 2), R);
      apartment(ox + 2.5, oy + 0.3, 1.3, 1.3, 2, R, { wall: '#dfe4e8', sign: '事務所', signBg: '#4a5568' });
      house(ox + 2.6, oy + 2.4, R);
      apartment(ox + 0.2, oy + 2.7, 1.8, 1.0, 5, R);
      tree(ox + 3.6, oy + 1.9, R, 0.7);
    },
    E(ox, oy, R, key) {
      fillSurf(ox, oy, 'grass');
      const v = (key.charCodeAt(0) + key.charCodeAt(2)) % 3;
      if (v === 0) {
        apartment(ox + 0.2, oy + 0.2, 1.8, 1.6, 8, R);
        tower(ox + 2.4, oy + 0.3, 1.3, 1.3, 7, R, { style: 'band', wall: '#efe2d0', sign: 'ホテル', signBg: '#6b46c1' }).fac = 'hotel';
        house(ox + 0.3, oy + 2.5, R); house(ox + 2.4, oy + 2.4, R);
      } else if (v === 1) {
        shop(ox + 0.2, oy + 0.3, 1.6, 1.2, 3, R, { sign: '店舗' });
        apartment(ox + 2.2, oy + 0.2, 1.6, 1.8, 6, R);
        apartment(ox + 0.2, oy + 2.4, 1.8, 1.2, 5, R);
        house(ox + 2.5, oy + 2.5, R);
      } else {
        apartment(ox + 0.2, oy + 0.2, 3.5, 1.1, 6, R);
        house(ox + 0.3, oy + 2.4, R); house(ox + 1.8, oy + 2.5, R);
        tree(ox + 3.5, oy + 3.4, R, 0.8);
      }
    },
    F(ox, oy, R, key) {
      fillSurf(ox, oy, 'pave');
      // 北西側（奥の街区を隠しやすい位置）には低い建物、高い建物は南東側へ
      if (key === '4,4') // 病院に近い街区なのでパチンコ店は置かない（風営法の距離制限）
        shop(ox + 0.2, oy + 0.3, 1.7, 1.4, 2, R, { wall: '#e9e4da', awning: '#3a6db5', sign: 'ボウリング', signBg: '#3a6db5' });
      else
        shop(ox + 0.2, oy + 0.3, 1.7, 1.4, 2, R, { wall: '#3b2f5c', band: '#ff4fa3', awning: '#ffd23f', sign: 'パチンコ', signBg: '#d6336c' }).fac = 'pachinko';
      shop(ox + 2.3, oy + 0.3, 1.4, 1.2, 4, R, { band: '#38b2ac', sign: 'カラオケ', signBg: '#319795' });
      tower(ox + 0.3, oy + 2.3, 1.5, 1.5, 7, R, { style: 'band', wall: '#dcdfe3' });
      apartment(ox + 2.2, oy + 2.1, 1.7, 1.7, 10, R);
    },
    G(ox, oy, R) {
      fillSurf(ox, oy, 'pave');
      // 幹線道路（東側）沿いにディーラーと整備工場
      apartment(ox + 0.2, oy + 0.2, 1.6, 1.8, 10, R);
      addObj({
        x: ox + 2.0, y: oy + 0.4, w: 1.8, d: 1.3, ht: 14, kind: 'dealer',
        draw(c) {
          glassFaces(c, this, 0, 8, '#a8d4ea');
          flatRoof(c, this, 8, '#dfe3e7', '#d5d9dd', 1.2);
          signText(c, this, 7, '自動車販売', '#c53030', '#fff');
        }
      });
      setSurf(ox + 2, oy + 2, 'parking'); setSurf(ox + 3, oy + 2, 'parking');
      for (let i = 0; i < 4; i++) PARKED.push({ x: ox + 2.15 + i * 0.45, y: oy + 2.35, col: pick(R, ['#c0392b', '#ecf0f1', '#2c3e50', '#2980b9']) });
      factory(ox + 0.3, oy + 2.6, 1.2, 1.1, 8, R, { sign: '整備工場', signBg: '#2d3748' }).fac = 'carrepair';
      warehouse(ox + 2.1, oy + 2.9, 1.7, 0.9, 8, R);
    },
    I(ox, oy, R) {
      fillSurf(ox, oy, 'pave');
      // 商店街：外周に3階建ての店舗、中央に複合ビル
      for (let i = 0; i < 4; i++) shop(ox + i * 0.98 + 0.06, oy + 0.08, 0.86, 0.86, 3, R);
      for (let i = 0; i < 4; i++) if (i !== 1) shop(ox + i * 0.98 + 0.06, oy + 3.0, 0.86, 0.86, 2 + Math.floor(R() * 2), R);
      shop(ox + 0.06, oy + 1.15, 0.86, 0.86, 3, R); shop(ox + 0.06, oy + 2.05, 0.86, 0.86, 2, R);
      apartment(ox + 1.2, oy + 1.2, 2.6, 1.5, 6, R, { sign: '商店街', signBg: '#d53f8c' });
    },
    J(ox, oy, R, key) {
      fillSurf(ox, oy, 'pave');
      if (key === '3,5') { // 駅ビルと駅前広場
        fillSurf(ox, oy, 'plaza', 0, 2, 3, 3);
        tower(ox + 0.15, oy + 0.1, 3.7, 1.5, 5, R, { style: 'band', wall: '#eae6de', glass: '#7f9fb8', sign: '駅', signBg: '#2b6cb0' });
        tower(ox + 2.6, oy + 2.4, 1.2, 1.3, 14, R, { glass: '#8ab0c8' });
        for (let i = 0; i < 3; i++) tree(ox + 0.5 + i * 0.7, oy + 3.6, R, 0.75);
        return;
      }
      if (key === '2,5') { // 百貨店
        tower(ox + 0.15, oy + 0.2, 2.4, 3.5, 9, R, { style: 'band', wall: '#efe7d8', glass: '#a58c6f', sign: '百貨店', signBg: '#8b1e3f' });
        tower(ox + 2.75, oy + 0.3, 1.1, 1.4, 22, R, { glass: '#86a9c6', antenna: true });
        tower(ox + 2.75, oy + 2.2, 1.1, 1.5, 12, R, { style: 'band', wall: '#d8dde2' });
        return;
      }
      if (key === '2,6') {
        tower(ox + 0.2, oy + 0.2, 2.0, 2.0, 30, R, { glass: '#6f97bf', heli: true });
        tower(ox + 2.5, oy + 0.4, 1.3, 1.5, 18, R, { style: 'band', wall: '#e2e2de' });
        tower(ox + 0.4, oy + 2.6, 1.6, 1.2, 12, R, { glass: '#93b4c4', sign: 'ホテル', signBg: '#553c9a' }).fac = 'hotel';
        tower(ox + 2.5, oy + 2.4, 1.3, 1.4, 9, R, { style: 'band', wall: '#ebe4d6', sign: '映画館', signBg: '#c53030' }).fac = 'theater';
        return;
      }
      tower(ox + 0.2, oy + 0.2, 1.7, 1.7, 24, R, { glass: '#7ea6c4', antenna: true });
      tower(ox + 2.3, oy + 0.3, 1.5, 1.5, 16, R, { style: 'band', wall: '#e4e1db', sign: '銀行', signBg: '#2c5282' });
      tower(ox + 0.3, oy + 2.3, 1.5, 1.4, 14, R, { glass: '#98b2c2' });
      // キャバレー（風俗営業）：商業地域のうち、学校・病院・保育所から離れた位置
      addObj({
        x: ox + 2.3, y: oy + 2.3, w: 1.5, d: 1.5, ht: 26, kind: 'cabaret',
        draw(c) {
          const { x, y, w, d } = this;
          box(c, this, 0, 3 * FH, '#2a1838', '#3b2250');
          bandWin(c, this, FH, 2, '#7a3d8f');
          for (let i = 0; i < 3; i++) {
            const z = 1 + i * FH;
            poly(c, qL(y + d, x, x + w, z + 3.4, z + 4), ['#ff4fd8', '#ffd23f', '#4fd1ff'][i]);
            poly(c, qR(x + w, y, y + d, z + 3.4, z + 4), ['#d13fb3', '#d1a92f', '#3fa9d1'][i]);
          }
          poly(c, qL(y + d, x + w * 0.35, x + w * 0.65, 0, 3.6), '#c9a227');
          prism(c, x + w * 0.2, y + d * 0.3, w * 0.6, 0.1, 3 * FH, 6, '#ff4fd8', '#ff7ae0', '#d13fb3');
          signText(c, this, 3 * FH + 4, 'キャバレー', '#9f3a9f', '#fff');
        }
      }).fac = 'cabaret';
    },
    K(ox, oy, R, key) {
      fillSurf(ox, oy, 'concrete');
      const v = (key.charCodeAt(0) + key.charCodeAt(2)) % 2;
      factory(ox + 0.2, oy + 0.2, 1.8, 1.5, 9, R, { saw: true, sign: v ? '町工場' : '印刷所', signBg: '#553c9a' });
      warehouse(ox + 2.3, oy + 0.3, 1.5, 1.4, 9, R);
      // 住宅も混在できる
      fillSurf(ox, oy, 'grass', 0, 2, 1, 3);
      if (v) { house(ox + 0.3, oy + 2.4, R); tree(ox + 1.6, oy + 3.6, R, 0.7); }
      else apartment(ox + 0.2, oy + 2.4, 1.6, 1.2, 4, R);
      factory(ox + 2.2, oy + 2.3, 1.6, 1.5, 7, R, { saw: R() < 0.5 });
      if (!v) chimney(ox + 3.5, oy + 2.0, 26, { rate: 0.2, plain: true });
    },
    L(ox, oy, R, key) {
      fillSurf(ox, oy, 'concrete');
      if (key === '0,7') { // 工業地域には住宅・寮も建てられる
        factory(ox + 0.2, oy + 0.2, 3.6, 1.8, 13, R, { saw: true, sign: '機械工場', signW: 1, signBg: '#2c5282' });
        apartment(ox + 0.2, oy + 2.4, 1.6, 1.2, 4, R, { wall: '#e7e2d6', sign: '社員寮', signBg: '#4a5568' }).fac = 'dorm';
        warehouse(ox + 2.2, oy + 2.4, 1.6, 1.3, 9, R);
        chimney(ox + 3.4, oy + 2.0, 44);
        return;
      }
      factory(ox + 0.2, oy + 0.2, 3.6, 2.0, 15, R, { saw: true, sign: pick(R, ['製鉄所', '化学工場', '自動車工場']), signBg: '#2c5282' });
      warehouse(ox + 0.3, oy + 2.6, 1.8, 1.2, 10, R);
      parking(ox, oy, [[2, 3], [3, 3]], R);
      chimney(ox + 3.3, oy + 2.45, 48);
      if (R() < 0.6) chimney(ox + 2.6, oy + 2.45, 40);
    },
    M(ox, oy, R, key) {
      fillSurf(ox, oy, 'concrete');
      if (key === '0,8' || key === '1,8') { // 石油タンク群
        tank(ox + 1.0, oy + 1.0, 0.85, 18, '#e8e6e1').fac = 'tank';
        tank(ox + 3.0, oy + 1.0, 0.8, 16, '#e2e6ea');
        tank(ox + 1.0, oy + 3.0, 0.8, 14, '#e8e6e1');
        tank(ox + 3.0, oy + 3.0, 0.6, 22, '#d9dee3');
        chimney(ox + 1.85, oy + 1.85, 56, { rate: 0.5 });
        return;
      }
      factory(ox + 0.2, oy + 0.2, 3.6, 2.2, 22, R, { sign: 'プラント', signBg: '#1a365d' });
      tank(ox + 0.9, oy + 3.2, 0.55, 12, '#d5d9dd');
      tank(ox + 2.0, oy + 3.2, 0.55, 12, '#d5d9dd');
      addObj({ // 配管ラック
        x: ox + 2.7, y: oy + 2.6, w: 1.1, d: 1.2, ht: 30, kind: 'plant',
        draw(c) {
          const { x, y } = this;
          for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) prism(c, x + i * 0.85, y + j * 0.95, 0.12, 0.12, 0, 16, '#888', '#9aa0a6', '#7a8086');
          prism(c, x, y, 1.0, 1.1, 8, 1.2, '#b8bec4', '#a0a7ae', '#868d94');
          prism(c, x, y, 1.0, 1.1, 16, 1.2, '#b8bec4', '#a0a7ae', '#868d94');
          prism(c, x + 0.35, y + 0.4, 0.3, 0.3, 17, 12, '#c9a227', '#e0b43a', '#b38f1f');
        }
      });
      chimney(ox + 3.55, oy + 2.3, 60, { rate: 0.5 });
    }
  };

  const CAR_COLORS = ['#e74c3c', '#ecf0f1', '#34495e', '#2980b9', '#f1c40f', '#95a5a6', '#16a085', '#d35400', '#ffffff', '#2c3e50', '#8e44ad'];

  function generate() {
    for (let by = 0; by < ROWS; by++) for (let bx = 0; bx < COLS; bx++) {
      const z = LAYOUT[by][bx];
      curZone = z;
      GEN[z](bx * PITCH + 1, by * PITCH + 1, rng(bx * 977 + by * 131 + 17), by + ',' + bx);
    }
    curZone = null;
    // 駅のホーム（線路上）
    const sx = 26;
    addObj({ x: sx, y: 15.02, w: 4, d: 0.24, ht: 14, kind: 'platformN', band: 1, keyAdj: -5, draw(c) { prism(c, sx, 15.02, 4, 0.24, 0, 2.2, '#d6d2c8', '#bfb9ad', '#a59f94'); } });
    addObj({
      x: sx, y: 15.74, w: 4, d: 0.24, ht: 14, kind: 'platformS', band: 1, keyAdj: 5,
      draw(c) {
        prism(c, sx, 15.74, 4, 0.24, 0, 2.2, '#d6d2c8', '#bfb9ad', '#a59f94');
        for (let i = 0; i < 4; i++) prism(c, sx + 0.4 + i, 15.84, 0.06, 0.06, 2.2, 7, '#777', '#888', '#666');
        prism(c, sx + 0.1, 15.62, 3.8, 0.45, 9.2, 0.8, '#5c7a99', '#4f6a85', '#435a71');
      }
    });
    // 街灯（商業・住居地域）と電柱（低層の住宅地）
    curZone = null;
    for (let by = 0; by < ROWS; by++) for (let bx = 1; bx < COLS; bx++) {
      const low = z => 'ABH'.includes(z), l = LAYOUT[by][bx - 1], r = LAYOUT[by][bx], px = bx * PITCH + 0.06, py = by * PITCH + 3;
      if (low(l) && low(r)) {
        addObj({
          x: px - 0.1, y: py - 0.1, w: 0.2, d: 0.2, ht: 24, kind: 'pole', vol: [boxPts(px - 0.03, py - 0.03, 0.06, 0.06, 0, 19)],
          draw(c) {
            line(c, W(px, py), W(px, py, 19), '#8f9299', 1.1); line(c, [W(px, py)[0] - 0.3, W(px, py)[1]], [W(px, py, 19)[0] - 0.3, W(px, py, 19)[1]], '#c9cbd0', 0.4);
            line(c, W(px - 0.16, py, 18), W(px + 0.16, py, 18), '#6b6e76', 0.7); line(c, W(px - 0.13, py, 16), W(px + 0.13, py, 16), '#6b6e76', 0.7);
            prism(c, px - 0.02, py - 0.04, 0.1, 0.1, 12, 2.6, '#c5c9ce', '#a9aeb5', '#80879a');
          }
        });
        const next = LAYOUT[by + 1];
        if (next && by !== 2 && low(next[bx - 1]) && low(next[bx])) addObj({
          x: px - 0.16, y: py, w: 0.32, d: PITCH, ht: 20, kind: 'wire', vol: [],
          draw(c) { for (const [o, z] of [[-0.14, 18], [0.14, 18], [0, 16]]) { const a = W(px + o, py, z), b = W(px + o, py + PITCH, z); c.beginPath(); c.moveTo(a[0], a[1]); c.quadraticCurveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 4, b[0], b[1]); c.strokeStyle = 'rgba(45,50,70,.55)'; c.lineWidth = 0.35; c.stroke(); } }
        });
      } else if ('CDEFGIJ'.includes(l) && 'CDEFGIJ'.includes(r)) for (const y of [py - 1, py + 1]) addObj({
        x: px - 0.1, y: y - 0.1, w: 0.4, d: 0.2, ht: 15, kind: 'lamp', vol: [boxPts(px - 0.02, y - 0.02, 0.04, 0.04, 0, 12)],
        draw(c) { line(c, W(px, y), W(px, y, 12), '#4d5563', 0.8); line(c, W(px, y, 12), W(px + 0.26, y, 12.6), '#4d5563', 0.7); line(c, W(px + 0.16, y, 12.2), W(px + 0.3, y, 12.5), '#fff3c4', 1); }
      });
    }
    // 港のクレーン
    addObj({
      x: 46.3, y: 7.2, w: 1.2, d: 1.2, ht: 60, kind: 'crane',
      draw(c) {
        const x = 46.3, y = 7.2, col = '#e05a3a';
        [[0, 0], [1.05, 0], [0, 1.05], [1.05, 1.05]].forEach(([i, j]) => prism(c, x + i, y + j, 0.15, 0.15, 0, 30, col, col, shade(col, 0.78)));
        prism(c, x, y, 1.2, 1.2, 28, 3, shade(col, 1.05), col, shade(col, 0.78));
        prism(c, x - 0.2, y + 0.45, 3.2, 0.3, 31, 2, shade(col, 1.05), col, shade(col, 0.78));
        line(c, W(x + 2.6, y + 0.6, 31), W(x + 2.6, y + 0.6, 14), '#333', 0.5);
        prism(c, x + 2.45, y + 0.45, 0.3, 0.3, 11, 3, '#f1c40f', '#f1c40f', '#c29d0b');
      }
    });
    // 岸壁のコンテナ
    for (let i = 0; i < 6; i++) {
      const cx = 46.15 + (i % 2) * 0.85, cy = 9.0 + Math.floor(i / 2) * 0.9;
      const col = ['#c0392b', '#2980b9', '#27ae60', '#e67e22', '#8e44ad', '#16a085'][i];
      addObj({ x: cx, y: cy, w: 0.7, d: 0.32, ht: 10, kind: 'container', draw(c) { prism(c, cx, cy, 0.7, 0.32, 0, 3.4, shade(col, 1.1), col, shade(col, 0.75), 'rgba(0,0,0,.25)'); prism(c, cx, cy, 0.7, 0.32, 3.4, 3.4, shade(col, 1.0), shade(col, 0.9), shade(col, 0.7), 'rgba(0,0,0,.25)'); for (let k = 1; k < 12; k++) line(c, W(cx + 0.7 * k / 12, cy + 0.32, 0.3), W(cx + 0.7 * k / 12, cy + 0.32, 6.5), 'rgba(10,15,40,.18)', 0.35); edgeLight(c, { x: cx, y: cy, w: 0.7, d: 0.32 }, 3.4, 3.4, 0.5); } });
    }
  }

  /* ============================================================
   * スプライト化
   * ============================================================ */
  // ほかの建物から受ける影を、屋根と南面に重ねる（東面はもともと日陰）
  function receiveShadows(c, o) {
    const zr = o.top + (o.rise || 0) / 2, y1 = o.y + o.d, onRoofs = [], onWall = [];
    for (const q of OBJS) {
      if (q === o || q.kind === 'wire' || q.x > o.x + o.w || q.y + q.d < o.y) continue;
      const reach = q.ht * SUN[0];
      if (q.x + q.w + reach < o.x || q.y - q.ht * -SUN[1] > y1) continue;
      for (const v of volumes(q)) {
        const zMax = Math.max(...v.map(a => a[2]));
        if (zMax > zr + 1) onRoofs.push(shadowAt(v, zr));
        if (Math.max(...v.map(a => a[1])) > y1 + 0.02) {
          const pts = v.map(([px, py, pz]) => { const t = Math.max(0, py - y1) / -SUN[1]; return [px + SUN[0] * t, pz - t]; });
          if (Math.max(...pts.map(a => a[1])) > 0.5) onWall.push(hull(pts.map(([px, pz]) => W(px, y1, pz))));
        }
      }
    }
    const paint = (list, clip) => {
      if (!list.length) return;
      c.save(); c.globalCompositeOperation = 'source-atop';
      c.beginPath(); clip.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.closePath(); c.clip();
      c.beginPath(); // 1つのパスにまとめ、影どうしが重なっても濃くしない
      list.forEach(h => { h.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.closePath(); });
      c.fillStyle = rgba(SHADOW, 0.36); c.fill(); c.restore();
    };
    const e = o.rise ? 0.1 : 0;
    paint(onRoofs, o.rise ? hull(roofPts(o.x - e, o.y - e, o.w + 2 * e, o.d + 2 * e, o.top - 1, o.rise + 1, 'x').slice(4).concat(roofPts(o.x - e, o.y - e, o.w + 2 * e, o.d + 2 * e, o.top - 1, o.rise + 1, 'y').slice(8)).map(p => W(...p))) : qT(o.x, o.y, o.x + o.w, y1, o.top));
    paint(onWall, qL(y1, o.x, o.x + o.w, 0, o.top));
  }
  // 引きの表示で使う半分の大きさの版（縮小しすぎによるちらつきを防ぐ）
  function halfSize(cv) {
    const h = document.createElement('canvas'); h.width = Math.max(1, Math.ceil(cv.width / 2)); h.height = Math.max(1, Math.ceil(cv.height / 2));
    const c = h.getContext('2d'); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(cv, 0, 0, cv.width / 2, cv.height / 2);
    return h;
  }
  function bake(o) {
    const pad = o.pad || 6;
    const minX = W(o.x, o.y + o.d)[0] - pad, maxX = W(o.x + o.w, o.y)[0] + pad;
    const minY = W(o.x, o.y, o.ht)[1] - pad, maxY = W(o.x + o.w, o.y + o.d)[1] + pad;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil((maxX - minX) * SS));
    cv.height = Math.max(1, Math.ceil((maxY - minY) * SS));
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.setTransform(SS, 0, 0, SS, -minX * SS, -minY * SS);
    c.lineJoin = 'round';
    o.draw(c);
    if (o.top) receiveShadows(c, o);
    o.cv = cv; o.lo = halfSize(cv); o.sx = minX; o.sy = minY; o.sw = cv.width / SS; o.sh = cv.height / SS;
    o.key = o.x + o.w / 2 + o.y + o.d / 2 + (o.keyAdj || 0);
    if (o.band === undefined) { const cy = o.y + o.d / 2; o.band = cy < RAIL_Y ? 0 : cy < RAIL_Y + 1 ? 1 : 2; }
  }
  function alphaAt(o, wx, wy) {
    if (wx < o.sx || wy < o.sy || wx >= o.sx + o.sw || wy >= o.sy + o.sh) return 0;
    if (!o.mask) o.mask = o.cv.getContext('2d').getImageData(0, 0, o.cv.width, o.cv.height).data;
    const px = Math.floor((wx - o.sx) * SS), py = Math.floor((wy - o.sy) * SS);
    return o.mask[(py * o.cv.width + px) * 4 + 3];
  }

  /* ============================================================
   * 地面（静的レイヤー）
   * ============================================================ */
  const SURF_COL = { grass: '#bcd89a', pave: '#d8d3c9', concrete: '#c8c5be', field: '#b6c873', paddy: '#93c9a4', park: '#a3d47f', parking: '#9da2a9', yard: '#d9c39c', plaza: '#e5dccd' };
  const DEFAULT_SURF = { A: 'grass', B: 'grass', H: 'field', C: 'grass', D: 'grass', E: 'grass', F: 'pave', G: 'pave', I: 'pave', J: 'pave', K: 'concrete', L: 'concrete', M: 'concrete' };
  const G_X0 = -MH * HW - 40, G_Y0 = -10;
  const G_W = (MW + MH) * HW + 80, G_H = (MW + MH) * HH + SLAB + 50;
  const GS = SS;

  // 建物の落ち影。重なっても濃くならないように、別の版に塗ってから一度に重ねる
  function drawShadows(c, w, h, alpha) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const s = cv.getContext('2d');
    s.setTransform(c.getTransform());
    s.beginPath(); // 台座の外には落とさない
    qT(0, 0, MW, MH, 0).forEach((p, i) => i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1])); s.clip();
    OBJS.forEach(o => volumes(o).forEach(v => poly(s, shadowAt(v, 0), SHADOW)));
    PARKED.forEach(p => poly(s, shadowAt(boxPts(p.x, p.y, 0.22, 0.38, 0, 3), 0), SHADOW));
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = alpha; c.drawImage(cv, 0, 0); c.restore();
    // 接地面のまわりの暗がり
    OBJS.forEach(o => {
      if (o.w < 0.6 || o.ht < 6) return;
      for (const e of [0.05, 0.1, 0.16]) poly(c, qT(o.x - e, o.y - e, o.x + o.w + e, o.y + o.d + e, 0), rgba(SHADOW, 0.09));
    });
  }

  // 台座：地層の断面・海の断面・木の台・机に落ちる影
  function drawBase(c) {
    for (let i = 9; i >= 0; i--) { const e = 0.1 + i * 0.07; poly(c, qT(-e + 0.6, -e, MW + e + 0.2, MH + e, -SLAB - 1), rgba('#1f2b4d', 0.045)); }
    const slab = (e, z1, z0, l, r) => { poly(c, qL(MH + e, -e, MW + e, z0, z1), l); poly(c, qR(MW + e, -e, MH + e, z0, z1), r); };
    const wave = (k, z, a) => z + Math.sin(k * 0.7 + z) * a + Math.sin(k * 1.9 + z * 3) * a * 0.5;
    slab(0, 0, -SLAB + 6, '#a9835a', '#7a5f55');
    const layers = [[-3.2, 0.5, '#8d6843', '#684e4a'], [-8, 0.9, '#74533a', '#553f42'], [-12.5, 0.7, '#5f4635', '#46363e']];
    for (const [z, a, l, r] of layers) {
      const P = [], Q = [];
      for (let k = 0; k <= MW; k += 0.5) P.push(W(k, MH, wave(k, z, a)));
      for (let k = MH; k >= 0; k -= 0.5) Q.push(W(MW, k, wave(MW + MH - k, z, a)));
      poly(c, [...P, W(MW, MH, -SLAB + 6), W(0, MH, -SLAB + 6)], l);
      poly(c, [...Q, W(MW, 0, -SLAB + 6), W(MW, MH, -SLAB + 6)], r);
    }
    for (let i = 0; i < 260; i++) { // 小石
      const L = i % 3 > 0, u = hash(i, 1) * (L ? MW : MH), z = -4 - hash(i, 2) * 10, p = L ? W(u, MH, z) : W(MW, u, z), k = 0.4 + hash(i, 3) * 0.7;
      c.beginPath(); c.ellipse(p[0], p[1], k * 1.3, k, 0, 0, 7); c.fillStyle = hash(i, 4) > 0.5 ? 'rgba(235,215,180,.4)' : 'rgba(40,26,24,.35)'; c.fill();
    }
    // 海の断面（透ける水）
    const wg = (p, h, l) => { const g = c.createLinearGradient(0, 0, l ? -0.4 * h : 0.4 * h, 0.8 * h); g.addColorStop(0, l ? '#58aedb' : '#3f86bd'); g.addColorStop(1, l ? '#1f5f97' : '#174a80'); c.save(); c.translate(p[0], p[1]); return g; };
    const gl = wg(W(LAND_W, MH), 10, true); poly(c, qL(MH, LAND_W, MW, -10, 0).map(q => { const o = W(LAND_W, MH); return [q[0] - o[0], q[1] - o[1]]; }), gl); c.restore();
    const gr = wg(W(MW, MH), 10, false); poly(c, qR(MW, 0, MH, -10, 0).map(q => { const o = W(MW, MH); return [q[0] - o[0], q[1] - o[1]]; }), gr); c.restore();
    line(c, W(LAND_W, MH), W(MW, MH), 'rgba(225,246,255,.85)', 0.8); line(c, W(MW, MH), W(MW, 0), 'rgba(205,232,250,.7)', 0.8);
    line(c, W(0, MH, -0.4), W(LAND_W, MH, -0.4), 'rgba(255,246,225,.7)', 0.8);
    // 木の台
    slab(0.25, -SLAB + 6, -SLAB, '#6d4a33', '#4c3536');
    poly(c, [W(-0.25, MH + 0.25, -SLAB + 6), W(MW + 0.25, MH + 0.25, -SLAB + 6), W(MW, MH, -SLAB + 6), W(0, MH, -SLAB + 6)], '#a77a55');
    poly(c, [W(MW + 0.25, MH + 0.25, -SLAB + 6), W(MW + 0.25, -0.25, -SLAB + 6), W(MW, 0, -SLAB + 6), W(MW, MH, -SLAB + 6)], '#8d6750');
    for (const z of [-SLAB + 4.4, -SLAB + 2.4]) { line(c, W(-0.25, MH + 0.25, z), W(MW + 0.25, MH + 0.25, z), 'rgba(30,15,10,.22)', 0.5); line(c, W(MW + 0.25, MH + 0.25, z), W(MW + 0.25, -0.25, z), 'rgba(20,10,20,.22)', 0.5); }
  }
  // 海面：岸から沖へ深くなる色と、波、岸の白い泡
  function drawSea(c) {
    const a = W(LAND_W, MH / 2), b = [a[0] + SEA_W * 0.4 * HW, a[1] - SEA_W * 0.8 * HW * -1];
    const g = c.createLinearGradient(a[0], a[1], b[0], b[1]);
    g.addColorStop(0, '#7cc8dc'); g.addColorStop(0.18, '#56a9d3'); g.addColorStop(0.6, '#3d8bc2'); g.addColorStop(1, '#2f74b0');
    poly(c, qT(LAND_W, 0, MW, MH, 0), g);
    for (let i = 0; i < 420; i++) {
      const x = LAND_W + 0.3 + hash(i, 5) * (SEA_W - 0.9), y = hash(i, 6) * MH, w = 0.12 + hash(i, 7) * 0.4, p = W(x, y), q = W(x + w, y);
      c.beginPath(); c.moveTo(p[0], p[1]); c.quadraticCurveTo((p[0] + q[0]) / 2, (p[1] + q[1]) / 2 - 1.1, q[0], q[1]); c.strokeStyle = i % 3 ? 'rgba(255,255,255,.26)' : 'rgba(20,70,125,.28)'; c.lineWidth = 0.5; c.stroke();
    }
    for (const [o, al, lw] of [[0.1, 0.8, 1.2], [0.28, 0.35, 0.7]]) {
      c.beginPath();
      for (let y = 0; y <= MH; y += 0.25) { const quay = tileAt(LAND_W, Math.min(MH - 1, Math.floor(y))) === 'quay', p = W(LAND_W + (quay ? 2 : 0) + o + Math.sin(y * 3.1) * 0.05, y); y ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]); }
      c.strokeStyle = `rgba(255,255,255,${al})`; c.lineWidth = lw; c.stroke();
    }
  }
  // 住宅地の生垣とブロック塀（高さが低いので地面の層に描く）
  function drawFences(c) {
    const seg = (x, y, w, d, hedge) => hedge ? prism(c, x, y, w, d, 0, 2.2, '#7dbb5c', '#5f9f4b', '#457a50') : prism(c, x, y, w, d, 0, 1.7, '#f0ece2', '#d5cfc2', '#a7a5ad');
    const ok = (x, y) => 'ABH'.includes(zoneAtTile(x, y) || '-') && SURF[x + ',' + y] === 'grass';
    for (let y = 0; y < MH; y++) for (let x = 0; x < LAND_W; x++) {
      if (!ok(x, y)) continue;
      const hedge = hash(Math.floor((x % PITCH - 1) / 2) + Math.floor(x / PITCH) * 7, Math.floor((y % PITCH - 1) / 2) + Math.floor(y / PITCH) * 5) > 0.45, gate = hash(x, y, 8) < 0.3;
      const m = x % PITCH, n = y % PITCH;
      if (n === 1) seg(x, y + 0.03, 1, 0.07, hedge);
      if (m === 1) seg(x + 0.03, y, 0.07, 1, hedge);
      if (m === 2 && ok(x + 1, y)) seg(x + 0.97, y, 0.05, 1, false);
      if (n === 2 && ok(x, y + 1)) seg(x, y + 0.97, 1, 0.05, false);
      if (m === 4 && !gate) seg(x + 0.9, y, 0.07, 1, hedge);
      if (n === 4 && !(gate && m !== 4)) seg(x, y + 0.9, 1, 0.07, hedge);
    }
  }

  function renderGround(strong) {
    const cv = document.createElement('canvas');
    cv.width = G_W * GS; cv.height = G_H * GS;
    const c = cv.getContext('2d');
    c.setTransform(GS, 0, 0, GS, -G_X0 * GS, -G_Y0 * GS);
    drawBase(c);
    drawSea(c);

    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
      const t = tileAt(x, y), q = qT(x, y, x + 1, y + 1, 0);
      if (t === 'sea') {
        continue;
      }
      if (t === 'quay') {
        poly(c, q, '#c2beb5', 'rgba(38,47,92,.12)');
        if (x === LAND_W + 1) { poly(c, qT(x + 0.86, y, x + 1, y + 1, 0), '#e0b93a'); for (let k = 0; k < 3; k++) poly(c, qT(x + 0.86, y + k / 3, x + 1, y + k / 3 + 0.16, 0), '#3d4048'); }
        continue;
      }
      if (t === 'road' || t === 'cross') {
        poly(c, q, '#6a6f79', '#6a6f79', 0.4);
        for (let k = 0; k < 14; k++) { const p = W(x + hash(x, y, k), y + hash(y, k, x)); c.fillStyle = k % 2 ? 'rgba(255,255,255,.09)' : 'rgba(20,24,50,.12)'; c.fillRect(p[0], p[1], 0.7, 0.4); }
        const hor = y % PITCH === 0, ver = x % PITCH === 0;
        if (hor && !ver) {
          poly(c, qT(x, y, x + 1, y + 0.12, 0), '#c9c5bb'); poly(c, qT(x, y + 0.88, x + 1, y + 1, 0), '#c9c5bb');
          line(c, W(x + 0.15, y + 0.5), W(x + 0.55, y + 0.5), '#f4f1e8', 0.7);
          if (x % PITCH === 1 || x % PITCH === 4) for (let k = 0; k < 4; k++) poly(c, qT(x + (x % PITCH === 1 ? 0.12 : 0.7), y + 0.18 + k * 0.18, x + (x % PITCH === 1 ? 0.3 : 0.88), y + 0.27 + k * 0.18, 0), '#e9e6de');
        } else if (ver && !hor && t === 'road') {
          poly(c, qT(x, y, x + 0.12, y + 1, 0), '#c9c5bb'); poly(c, qT(x + 0.88, y, x + 1, y + 1, 0), '#c9c5bb');
          line(c, W(x + 0.5, y + 0.15), W(x + 0.5, y + 0.55), '#f4f1e8', 0.7);
          if (y % PITCH === 1 || y % PITCH === 4) for (let k = 0; k < 4; k++) poly(c, qT(x + 0.18 + k * 0.18, y + (y % PITCH === 1 ? 0.12 : 0.7), x + 0.27 + k * 0.18, y + (y % PITCH === 1 ? 0.3 : 0.88), 0), '#e9e6de');
        }
        if (hor && ver) for (const [i, j] of [[0, 0], [0.88, 0], [0, 0.88], [0.88, 0.88]]) poly(c, qT(x + i, y + j, x + i + 0.12, y + j + 0.12, 0), '#c9c5bb');
        // 縁石：車道側に落ちる細い影と、歩道の光る縁
        if (hor && !ver) for (const [v, k] of [[0.12, 1], [0.88, 0]]) { line(c, W(x, y + v), W(x + 1, y + v), k ? 'rgba(25,30,60,.4)' : 'rgba(255,252,240,.75)', 0.5); }
        if (ver && !hor) for (const [v, k] of [[0.12, 1], [0.88, 0]]) { line(c, W(x + v, y), W(x + v, y + 1), k ? 'rgba(25,30,60,.4)' : 'rgba(255,252,240,.75)', 0.5); }
        if (t === 'cross') {
          poly(c, qT(x, y + 0.3, x + 1, y + 0.7, 0), '#7c7f84');
          line(c, W(x, y + 0.38), W(x + 1, y + 0.38), '#d0d0d0', 0.8); line(c, W(x, y + 0.62), W(x + 1, y + 0.62), '#d0d0d0', 0.8);
        }
        continue;
      }
      if (t === 'rail') {
        poly(c, q, '#a2988a');
        for (let k = 0; k < 4; k++) poly(c, qT(x + k * 0.25 + 0.06, y + 0.25, x + k * 0.25 + 0.14, y + 0.75, 0), '#6d5a48');
        line(c, W(x, y + 0.38), W(x + 1, y + 0.38), '#4d4d4d', 0.8); line(c, W(x, y + 0.62), W(x + 1, y + 0.62), '#4d4d4d', 0.8);
        continue;
      }
      const z = zoneAtTile(x, y), s = SURF[x + ',' + y] || DEFAULT_SURF[z];
      const base = SURF_COL[s];
      const zc = ZONES[z].color;
      const tone = mix(base, zc, strong ? 0.62 : 0.2);
      poly(c, q, tone, tone, 0.4);
      if (s === 'grass' || s === 'park' || s === 'yard') for (let k = 0; k < 16; k++) { // 芝や土のむら
        const p = W(x + hash(x, y, k + 20), y + hash(y, k, x + 40)), a = hash(k, x, y);
        c.fillStyle = a > 0.5 ? rgba(mix(tone, '#fffbd0', 0.5), 0.55) : rgba(mix(tone, '#1f5a3a', 0.45), 0.35);
        if (s === 'yard') c.fillRect(p[0], p[1], 0.8, 0.4); else { c.beginPath(); c.ellipse(p[0], p[1], 0.8 + a * 1.2, 0.4 + a * 0.5, 0, 0, 7); c.fill(); }
      }
      if (s === 'pave' || s === 'plaza') for (let k = 0; k < 4; k++) { line(c, W(x + k / 4, y), W(x + k / 4, y + 1), 'rgba(70,60,80,.12)', 0.3); line(c, W(x, y + k / 4), W(x + 1, y + k / 4), 'rgba(70,60,80,.12)', 0.3); }
      if (s === 'concrete') { line(c, W(x, y), W(x + 1, y), 'rgba(40,45,80,.14)', 0.35); line(c, W(x, y), W(x, y + 1), 'rgba(40,45,80,.14)', 0.35); }
      if (s === 'field') for (let k = 1; k < 5; k++) line(c, W(x + 0.08, y + k * 0.2), W(x + 0.92, y + k * 0.2), rgba('#6f8f2f', strong ? 0.25 : 0.55), 0.8);
      if (s === 'paddy') { for (let k = 1; k < 4; k++) for (let m = 1; m < 4; m++) { const p = W(x + k * 0.25, y + m * 0.25); c.fillStyle = rgba('#3f8f55', 0.6); c.fillRect(p[0] - 0.6, p[1] - 0.6, 1.2, 1.2); } }
      if (s === 'parking') for (let k = 1; k < 4; k++) line(c, W(x + k * 0.3, y + 0.15), W(x + k * 0.3, y + 0.55), 'rgba(255,255,255,.75)', 0.4);
if (s === 'yard' && x % PITCH === 4 && SURF[(x - 3) + ',' + y] === 'yard' && SURF[x + ',' + (y + 1)] !== 'yard') { // 校庭のトラック
        for (const k of [1, 0.82, 0.64]) {
          c.beginPath();
          for (let i = 0; i <= 40; i++) { const a = i / 40 * Math.PI * 2, p = W(x - 1 + Math.sign(Math.cos(a)) * 0.75 + Math.cos(a) * 0.72 * k, y + Math.sin(a) * 0.72 * k); i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]); }
          c.strokeStyle = 'rgba(255,255,255,.7)'; c.lineWidth = 0.5; c.stroke();
        }
      }
    }
    drawFences(c);
    drawShadows(c, cv.width, cv.height, strong ? 0.24 : 0.36);
    // 駐車中の車
    PARKED.forEach(p => drawCar(c, p.x, p.y, 0.22, 0.38, false, 1, p.col));
    // 街区の境界線
    for (let by = 0; by < ROWS; by++) for (let bx = 0; bx < COLS; bx++) {
      const z = LAYOUT[by][bx], x0 = bx * PITCH + 1, y0 = by * PITCH + 1;
      poly(c, qT(x0, y0, x0 + 4, y0 + 4, 0), null, strong ? shade(ZONES[z].color, 0.6) : 'rgba(255,255,255,.35)', strong ? 1.2 : 0.6);
    }
    return cv;
  }

  /* ============================================================
   * 動くもの（車・人・電車・船・煙）
   * ============================================================ */
  const isH = (x, y) => x >= 0 && x < LAND_W && y >= 0 && y < MH && y % PITCH === 0 && y !== RAIL_Y;
  const isV = (x, y) => x >= 0 && x < LAND_W && y >= 0 && y < MH && x % PITCH === 0;
  const canGo = (x, y, dx, dy) => dx ? (isH(x, y) && isH(x + dx, y)) : (isV(x, y) && isV(x, y + dy));
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  const vehicles = [], people = [];
  const train = { c: 10, v: 3.2, dir: 1, wait: 0, len: 6.1, stopped: false };
  const ship = { y: 3, dir: 1, wait: 0 };
  const smoke = [];

  // 道路タイル（周辺の用途地域で重み付け）
  const ROADS = [];
  const PEOPLE_W = { A: 1, B: 1, H: 0.4, C: 1.2, D: 1.3, E: 1.5, F: 2, G: 1, I: 3.5, J: 5, K: 0.8, L: 0.5, M: 0.15 };
  function nearZones(x, y) {
    const zs = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const z = zoneAtTile(x + dx, y + dy); if (z) zs.push(z); }
    return zs;
  }
  function initRoads() {
    for (let y = 0; y < MH; y++) for (let x = 0; x < LAND_W; x++) {
      if (!(isH(x, y) || isV(x, y))) continue;
      const zs = nearZones(x, y);
      const w = zs.length ? zs.reduce((s, z) => s + PEOPLE_W[z], 0) / zs.length : 0.5;
      ROADS.push({ x, y, w, zs });
    }
  }
  function pickRoad(R, filter) {
    const list = filter ? ROADS.filter(filter) : ROADS;
    const tot = list.reduce((s, r) => s + r.w, 0);
    let t = R() * tot;
    for (const r of list) { t -= r.w; if (t <= 0) return r; }
    return list[list.length - 1];
  }
  function validDirs(x, y, bounds) {
    return DIRS.filter(([dx, dy]) => canGo(x, y, dx, dy) && (!bounds || bounds(x + dx, y + dy)));
  }
  function makeAgent(kind, R, bounds, filter) {
    let r, ds;
    for (let tries = 0; tries < 50; tries++) {
      r = pickRoad(R, filter);
      ds = validDirs(r.x, r.y, bounds);
      if (ds.length && (!bounds || bounds(r.x, r.y))) break;
    }
    const [dx, dy] = pick(R, ds);
    const a = { kind, tx: r.x, ty: r.y, dx, dy, p: R(), bounds, ox: 0, oy: 0 };
    return a;
  }
  const VEH = {
    car: { len: 0.42, wid: 0.24, h: 3, sp: 1.6, lane: 0.22 },
    bus: { len: 0.8, wid: 0.27, h: 4.6, sp: 1.2, lane: 0.22 },
    truck: { len: 0.7, wid: 0.27, h: 4.8, sp: 1.15, lane: 0.22 },
    tractor: { len: 0.32, wid: 0.22, h: 3.4, sp: 0.55, lane: 0.22 }
  };
  function initAgents() {
    const R = rng(2024);
    const inBox = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    for (let i = 0; i < 64; i++) { const a = makeAgent('car', R); a.col = pick(R, CAR_COLORS); vehicles.push(a); }
    for (let i = 0; i < 5; i++) { const a = makeAgent('bus', R, inBox(15, 5, 40, 25)); a.col = pick(R, ['#2f855a', '#2b6cb0', '#dd6b20']); vehicles.push(a); }
    for (let i = 0; i < 16; i++) { const a = makeAgent('truck', R, inBox(25, 0, 45, 30), r => r.x >= 30); a.col = pick(R, ['#2b6cb0', '#c53030', '#718096', '#f6e05e', '#e2e8f0']); vehicles.push(a); }
    for (let i = 0; i < 3; i++) { const a = makeAgent('tractor', R, inBox(0, 0, 10, 10)); a.col = '#d14a2a'; vehicles.push(a); }
    for (let i = 0; i < 190; i++) {
      const a = makeAgent('person', R);
      a.side = R() < 0.5 ? 1 : -1; a.sp = 0.22 + R() * 0.18;
      a.col = pick(R, ['#e53e3e', '#3182ce', '#38a169', '#d69e2e', '#805ad5', '#2d3748', '#ed64a6', '#f7fafc', '#dd6b20']);
      a.hair = pick(R, ['#2d2a26', '#4a3a2a', '#1a1a1a', '#7a6a5a']);
      people.push(a);
    }
  }

  function gateClosed(x) {
    const t0 = train.c - train.len / 2 - 2.2, t1 = train.c + train.len / 2 + 2.2;
    return x + 1 > t0 && x < t1;
  }

  function stepAgent(a, dt, isPerson) {
    const spec = isPerson ? null : VEH[a.kind];
    const sp = isPerson ? a.sp : spec.sp;
    // 前方の車・踏切の確認
    if (!isPerson) {
      const nx = a.tx + a.dx, ny = a.ty + a.dy;
      if (ny === RAIL_Y && a.dy && a.p > 0.25 && a.p < 0.6 && gateClosed(nx)) return;
      const bx = a.tx + 0.5 + a.dx * a.p, by = a.ty + 0.5 + a.dy * a.p;
      for (const b of vehicles) {
        if (b === a || b.dx !== a.dx || b.dy !== a.dy) continue;
        const cx = b.tx + 0.5 + b.dx * b.p, cy = b.ty + 0.5 + b.dy * b.p;
        const ahead = (cx - bx) * a.dx + (cy - by) * a.dy;
        const lat = Math.abs((cx - bx) * a.dy - (cy - by) * a.dx);
        if (lat < 0.2 && ahead > 0 && ahead < (spec.len + VEH[b.kind].len) / 2 + 0.12) return;
      }
    }
    a.p += sp * dt;
    while (a.p >= 1) {
      a.p -= 1; a.tx += a.dx; a.ty += a.dy;
      let ds = validDirs(a.tx, a.ty, a.bounds).filter(([dx, dy]) => !(dx === -a.dx && dy === -a.dy));
      if (isPerson && Math.random() < 0.04) ds = [];
      if (!ds.length) { a.dx = -a.dx; a.dy = -a.dy; if (!canGo(a.tx, a.ty, a.dx, a.dy)) { const v = validDirs(a.tx, a.ty, a.bounds); if (v.length) [a.dx, a.dy] = v[0]; } }
      else {
        const straight = ds.find(([dx, dy]) => dx === a.dx && dy === a.dy);
        const [dx, dy] = (straight && Math.random() < 0.55) ? straight : ds[Math.floor(Math.random() * ds.length)];
        a.dx = dx; a.dy = dy;
      }
    }
    // 車線（左側通行）・歩道
    const lane = isPerson ? 0.43 * a.side : spec.lane;
    const tx = a.dy * lane, ty = -a.dx * lane;
    const k = Math.min(1, dt * 7);
    a.ox += (tx - a.ox) * k; a.oy += (ty - a.oy) * k;
    a.x = a.tx + 0.5 + a.dx * a.p + a.ox;
    a.y = a.ty + 0.5 + a.dy * a.p + a.oy;
  }

  function updateTrain(dt) {
    const ST = 28, MIN = 3.3, MAX = LAND_W - 3.3;
    if (train.wait > 0) { train.wait -= dt; return; }
    const prev = train.c;
    train.c += train.v * train.dir * dt;
    if (!train.stopped && (prev - ST) * (train.c - ST) <= 0) { train.c = ST; train.wait = 3.5; train.stopped = true; return; }
    if (train.c > MAX || train.c < MIN) {
      train.c = Math.max(MIN, Math.min(MAX, train.c)); train.dir *= -1; train.wait = 2.5; train.stopped = false;
    }
  }
  function updateShip(dt) {
    if (ship.wait > 0) { ship.wait -= dt; return; }
    const prev = ship.y;
    ship.y += ship.dir * 0.6 * dt;
    if ((prev - 8.5) * (ship.y - 8.5) <= 0 && ship.dir > 0) { ship.wait = 6; }
    if (ship.y > MH - 2.5) ship.dir = -1;
    if (ship.y < 1.5) ship.dir = 1;
  }
  function updateSmoke(dt) {
    for (const e of EMITTERS) {
      e.t += dt;
      if (e.t > e.rate) { e.t = 0; smoke.push({ x: e.x, y: e.y, z: e.z, age: 0, life: 5 + Math.random() * 2, r: 1.6 + Math.random(), zone: e.zone }); }
    }
    for (let i = smoke.length - 1; i >= 0; i--) {
      const s = smoke[i];
      s.age += dt; s.z += 7 * dt; s.x += 0.12 * dt; s.y -= 0.22 * dt; s.r += 1.2 * dt;
      if (s.age > s.life) smoke.splice(i, 1);
    }
  }

  // 乗用車：車体・キャビンの窓・前後のライト。dir は進む向き（+1 なら x か y の増える向き）
  function drawCar(c, x, y, w, d, hor, dir, col) {
    poly(c, qT(x - 0.02, y - 0.02, x + w + 0.03, y + d + 0.03, 0), rgba(SHADOW, 0.35));
    prism(c, x, y, w, d, 0.7, 1.7, mix(col, '#ffffff', 0.16), col, side(col), 'rgba(20,26,50,.28)');
    const face = hor ? 'R' : 'L', b = { x, y, w, d }, cr = hor ? d : w, o0 = hor ? y : x;
    for (const u of [0.18, 0.72]) { // 車輪
      const L = qL(y + d, x + w * u - 0.02, x + w * u + 0.05, 0.1, 1.2), R = qR(x + w, y + d * u - 0.02, y + d * u + 0.05, 0.1, 1.2);
      poly(c, hor ? L : R, '#23262e');
    }
    for (const u of [0.06, 0.74]) poly(c, onFace(b, face, o0 + cr * u, o0 + cr * (u + 0.2), 1.3, 1.9), dir > 0 ? '#fff6cf' : '#c8322b');
    const L = hor ? w : d, a = dir > 0 ? 0.14 : 0.3, m = 0.02;
    const cx = hor ? x + L * a : x + m, cy = hor ? y + m : y + L * a, cw = hor ? L * 0.56 : w - 2 * m, cd = hor ? d - 2 * m : L * 0.56;
    prism(c, cx, cy, cw, cd, 2.4, 1.5, mix(col, '#ffffff', 0.3), '#5f7d95', '#3c5270');
    const p0 = qL(cy + cd, cx, cx + cw, 2.4, 3.9), mid = hor ? cx + cw * 0.5 : 0;
    if (hor) poly(c, qL(cy + cd, mid - 0.01, mid + 0.01, 2.4, 3.9), col);
    line(c, p0[3], p0[2], 'rgba(255,255,255,.7)', 0.3);
  }
  // 描画（動くもの）
  function drawVehicle(c, a) {
    const s = VEH[a.kind];
    const hor = a.dx !== 0;
    const w = hor ? s.len : s.wid, d = hor ? s.wid : s.len;
    const x = a.x - w / 2, y = a.y - d / 2;
    const col = a.col;
    poly(c, shadowAt(boxPts(x, y, w, d, 0, s.h), 0), rgba(SHADOW, 0.32));
    if (a.kind === 'car') {
      drawCar(c, x, y, w, d, hor, hor ? a.dx : a.dy, col);
    } else if (a.kind === 'bus') {
      prism(c, x, y, w, d, 0.6, s.h, shade(col, 1.1), col, shade(col, 0.72), 'rgba(0,0,0,.3)');
      bandWin(c, { x, y, w, d }, 0.6 + 0.4, 1, '#cfe6f3');
      poly(c, qT(x, y, x + w, y + d, s.h + 0.6), '#f7fafc', EDGE);
    } else if (a.kind === 'truck') {
      const front = 0.24;
      const fx = hor ? (a.dx > 0 ? x + w - front : x) : x, fy = hor ? y : (a.dy > 0 ? y + d - front : y);
      const bx = hor ? (a.dx > 0 ? x : x + front) : x, by = hor ? y : (a.dy > 0 ? y : y + front);
      const bw = hor ? w - front : w, bd = hor ? d : d - front;
      const draws = [
        () => prism(c, bx, by, bw, bd, 0.6, s.h, '#eef0f2', '#dfe3e6', '#bfc5ca', 'rgba(0,0,0,.3)'),
        () => prism(c, fx, fy, hor ? front : w, hor ? d : front, 0.6, s.h * 0.7, shade(col, 1.08), col, shade(col, 0.72), 'rgba(0,0,0,.3)')
      ];
      // 奥にあるほうから描く
      ((hor && a.dx > 0) || (!hor && a.dy > 0)) ? (draws[0](), draws[1]()) : (draws[1](), draws[0]());
    } else if (a.kind === 'tractor') {
      for (const u of [0.12, 0.62]) prism(c, hor ? x + w * u : x - 0.02, hor ? y - 0.02 : y + d * u, hor ? w * 0.3 : w + 0.04, hor ? d + 0.04 : d * 0.3, 0, u > 0.5 ? 2 : 2.8, '#3a3d46', '#2a2d35', '#1f222b');
      prism(c, x, y, w, d, 1, 2.2, shade(col, 1.05), col, side(col), 'rgba(20,26,50,.3)');
      prism(c, x + w * 0.3, y + d * 0.3, w * 0.4, d * 0.4, 3.2, 3, 'rgba(220,235,240,.7)', 'rgba(200,220,230,.7)', 'rgba(170,190,200,.7)');
    }
  }
  function drawPerson(c, a, t) {
    const p = W(a.x, a.y, 0);
    const bob = Math.abs(Math.sin(t * 9 + a.p * 20)) * 0.5;
    c.beginPath(); c.ellipse(p[0], p[1], 1.4, 0.7, 0, 0, Math.PI * 2); c.fillStyle = 'rgba(0,0,0,.18)'; c.fill();
    c.fillStyle = '#2d3748'; c.fillRect(p[0] - 0.7, p[1] - 2.2 - bob, 1.4, 2.2);
    c.fillStyle = a.col; c.fillRect(p[0] - 0.9, p[1] - 4.6 - bob, 1.8, 2.6);
    c.beginPath(); c.arc(p[0], p[1] - 5.5 - bob, 0.95, 0, Math.PI * 2); c.fillStyle = '#f2d2b6'; c.fill();
    c.beginPath(); c.arc(p[0], p[1] - 5.8 - bob, 0.9, Math.PI, 0); c.fillStyle = a.hair; c.fill();
  }
  function trainCars() {
    const out = [], n = 4, cl = train.len / n;
    for (let i = 0; i < n; i++) {
      const x0 = train.c - train.len / 2 + i * cl + 0.04;
      out.push({ x: x0, y: 15.31, w: cl - 0.08, d: 0.38, key: x0 + cl / 2 + 15.5, band: 1, head: (train.dir > 0 && i === n - 1) || (train.dir < 0 && i === 0) });
    }
    return out;
  }
  function drawTrainCar(c, b) {
    prism(c, b.x, b.y, b.w, b.d, 1.2, 6.2, '#cfd5db', '#e7ebef', '#b8c0c8', 'rgba(0,0,0,.3)');
    poly(c, qL(b.y + b.d, b.x, b.x + b.w, 2.2, 2.9), '#2f9e6a');
    poly(c, qR(b.x + b.w, b.y, b.y + b.d, 2.2, 2.9), '#278556');
    const n = 5;
    for (let i = 0; i < n; i++) { const xa = b.x + b.w * (i + 0.2) / n, xb = b.x + b.w * (i + 0.8) / n; poly(c, qL(b.y + b.d, xa, xb, 3.6, 6.0), '#3f5366'); }
    poly(c, qR(b.x + b.w, b.y + 0.06, b.y + b.d - 0.06, 3.6, 6.0), '#34495c');
  }
  function drawShip(c) {
    const x = 48.6, y = ship.y - 1.4, w = 1.1, d = 2.8;
    poly(c, [W(x, y + d, 0), W(x + w, y + d, 0), W(x + w, y + d + 0.4, 3.5), W(x, y + d + 0.4, 3.5)], '#a33b2a');
    prism(c, x, y, w, d, -1, 4.5, '#5d4c45', '#a33b2a', '#842f22', 'rgba(0,0,0,.3)');
    poly(c, qT(x + 0.08, y + 0.1, x + w - 0.08, y + d - 0.1, 3.55), '#7b6b5f');
    prism(c, x + 0.15, y + 0.2, 0.8, 0.6, 3.5, 6, '#f7fafc', '#edf2f7', '#cbd5e0', EDGE);
    bandWin(c, { x: x + 0.15, y: y + 0.2, w: 0.8, d: 0.6 }, 3.5 + 1, 1, '#4a5568');
    const cols = ['#c0392b', '#2980b9', '#27ae60', '#e67e22'];
    for (let i = 0; i < 4; i++) prism(c, x + 0.15, y + 1.0 + i * 0.42, 0.8, 0.38, 3.5, 3, shade(cols[i], 1.1), cols[i], shade(cols[i], 0.75), 'rgba(0,0,0,.25)');
    // 航跡
    const p = W(x + w / 2, y - 0.2, 0);
    c.beginPath(); c.ellipse(p[0], p[1], 7, 2.5, 0.45, 0, Math.PI * 2); c.fillStyle = 'rgba(255,255,255,.18)'; c.fill();
  }
  function drawGates(c) {
    for (let x = 0; x < LAND_W; x += PITCH) {
      const closed = gateClosed(x);
      for (const [gx, gy, dir] of [[x + 0.05, RAIL_Y - 0.08, 1], [x + 0.95, RAIL_Y + 1.08, -1]]) {
        const base = W(gx, gy, 0), top = W(gx, gy, 6);
        line(c, base, top, '#333', 0.8);
        const end = closed ? W(gx + 0.85 * dir, gy, 5) : W(gx + 0.1 * dir, gy, 13);
        c.save(); c.setLineDash([1.5, 1.5]); line(c, W(gx, gy, 5), end, '#e53e3e', 1.1); c.restore();
        line(c, W(gx, gy, 5), end, 'rgba(255,255,255,.6)', 0.3);
        if (closed && Math.floor(performance.now() / 400) % 2) { c.beginPath(); c.arc(top[0], top[1], 1.2, 0, 7); c.fillStyle = '#ff3b30'; c.fill(); }
      }
    }
  }

  /* ============================================================
   * カメラ・入力
   * ============================================================ */
  const stage = document.getElementById('stage');
  const canvas = document.getElementById('city');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const tagsEl = document.getElementById('tags');
  const card = document.getElementById('card');
  const hoverTip = document.getElementById('hover');
  const statusEl = document.getElementById('status');
  const btnPause = document.getElementById('btnPause');

  const cam = { zoom: 1, x: 0, y: 0 };
  let userMoved = false;
  let VW = 0, VH = 0, DPR = 1;
  const BOUNDS = { x0: W(0, MH)[0] - 10, x1: W(MW, 0)[0] + 10, y0: -150, y1: W(MW, MH)[1] + SLAB + 10 };

  function resize() {
    const r = stage.getBoundingClientRect();
    VW = r.width; VH = r.height; DPR = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(VW * DPR); canvas.height = Math.round(VH * DPR);
    overlay.setAttribute('viewBox', `0 0 ${VW} ${VH}`);
  }
  function fit() {
    const pad = 20, top = 50;
    const z = Math.min((VW - pad * 2) / (BOUNDS.x1 - BOUNDS.x0), (VH - top - pad) / (BOUNDS.y1 - BOUNDS.y0));
    cam.zoom = Math.max(0.3, z);
    cam.x = (VW - (BOUNDS.x1 - BOUNDS.x0) * cam.zoom) / 2 - BOUNDS.x0 * cam.zoom;
    cam.y = top + (VH - top - pad - (BOUNDS.y1 - BOUNDS.y0) * cam.zoom) / 2 - BOUNDS.y0 * cam.zoom;
    if (VW < 860) { // スマホ：全体だと小さすぎるので、駅を中心に拡大して表示（ドラッグで周囲を見られる）
      const f = Math.min(2.2, Math.max(1, 0.62 / cam.zoom));
      const [sx, sy] = toScreen(...W(28, 15, 0));
      zoomAt(f, sx, sy);
      const [nx, ny] = toScreen(...W(24, 15, 0));
      cam.x += VW / 2 - nx; cam.y += (VH + top) / 2 - ny;
    }
  }
  const toScreen = (wx, wy) => [cam.x + wx * cam.zoom, cam.y + wy * cam.zoom];
  const toWorld = (sx, sy) => [(sx - cam.x) / cam.zoom, (sy - cam.y) / cam.zoom];
  function zoomAt(f, sx, sy) {
    const nz = Math.max(0.35, Math.min(5, cam.zoom * f));
    const [wx, wy] = toWorld(sx, sy);
    cam.zoom = nz; cam.x = sx - wx * nz; cam.y = sy - wy * nz;
  }

  // ピック
  let sorted = [];
  function pickAt(sx, sy) {
    const [wx, wy] = toWorld(sx, sy);
    for (let i = sorted.length - 1; i >= 0; i--) {
      const o = sorted[i];
      if (!o.cv || !o.zone || (xray && TALL.has(o.kind))) continue;
      if (alphaAt(o, wx, wy) > 60) return { zone: o.zone, fac: o.fac || null };
    }
    const gx = (wx / HW + wy / HH) / 2, gy = (wy / HH - wx / HW) / 2;
    return { zone: zoneAtTile(Math.floor(gx), Math.floor(gy)), fac: null };
  }
  const pickZone = (sx, sy) => pickAt(sx, sy).zone;

  const pointers = new Map();
  let drag = null, moved = false, pinch = null;
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (pointers.size === 1) { drag = { x: e.offsetX, y: e.offsetY, cx: cam.x, cy: cam.y }; moved = false; }
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: cam.zoom }; drag = null; moved = true;
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt((pinch.z * d / pinch.d) / cam.zoom, (a.x + b.x) / 2, (a.y + b.y) / 2); userMoved = true;
      return;
    }
    if (drag) {
      const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) { moved = true; canvas.classList.add('dragging'); }
      if (moved) { cam.x = drag.cx + dx; cam.y = drag.cy + dy; userMoved = true; }
      return;
    }
    if (e.pointerType === 'mouse') { const h = pickAt(e.offsetX, e.offsetY); setHover(h.zone, e.offsetX, e.offsetY, h.fac); }
  });
  const endPointer = e => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (drag && !moved && pointers.size === 0) {
      const hit = pickAt(e.offsetX, e.offsetY);
      if (hit.fac) { selectFac(hit.fac === selectedFac ? null : hit.fac); }
      else if (!hit.zone && selectedFac) selectFac(null);
      else {
        select(hit.zone && hit.zone === selected ? null : hit.zone);
        if (selected && VW < 860) ensureVisible(selected);
      }
    }
    if (pointers.size === 0) { drag = null; canvas.classList.remove('dragging'); }
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); drag = null; pinch = null; });
  canvas.addEventListener('pointerleave', () => setHover(null));
  canvas.addEventListener('wheel', e => { e.preventDefault(); userMoved = true; zoomAt(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY); }, { passive: false });

  let hovered = null;
  function setHover(z, x, y, fac) {
    hovered = z;
    if (!z) { hoverTip.hidden = true; return; }
    hoverTip.hidden = false;
    hoverTip.textContent = fac ? `${FACILITIES[fac].name}（${ZONES[z].short}）` : ZONES[z].name;
    hoverTip.style.left = x + 'px'; hoverTip.style.top = y + 'px';
  }

  /* ============================================================
   * UI：凡例・カード・リーダーライン
   * ============================================================ */
  let selected = null, strongColor = false, showTags = true, paused = false, xray = false;
  const TALL = new Set(['tower', 'apt', 'chimney', 'tank', 'factory', 'plant', 'clock', 'cabaret']);
  const legend = document.getElementById('legend');
  const legendBtns = {};

  // 地域ごとの街区と代表点
  const ZBLOCKS = {}, REP = {};
  function initZoneInfo() {
    ZONE_ORDER.forEach(z => ZBLOCKS[z] = []);
    for (let by = 0; by < ROWS; by++) for (let bx = 0; bx < COLS; bx++) ZBLOCKS[LAYOUT[by][bx]].push([bx, by]);
    ZONE_ORDER.forEach(z => {
      const bl = ZBLOCKS[z];
      const mx = bl.reduce((s, b) => s + b[0], 0) / bl.length, my = bl.reduce((s, b) => s + b[1], 0) / bl.length;
      let best = bl[0], bd = 1e9;
      bl.forEach(b => { const d = (b[0] - mx) ** 2 + (b[1] - my) ** 2; if (d < bd) { bd = d; best = b; } });
      REP[z] = { bx: best[0], by: best[1], x: best[0] * PITCH + 3, y: best[1] * PITCH + 3 };
    });
  }
  function neighborsOf(z) {
    const set = new Set();
    for (let by = 0; by < ROWS; by++) for (let bx = 0; bx < COLS; bx++) {
      if (LAYOUT[by][bx] !== z) continue;
      for (const [dx, dy] of DIRS) { const r = LAYOUT[by + dy]; const n = r && r[bx + dx]; if (n && n !== z) set.add(n); }
    }
    return ZONE_ORDER.filter(n => set.has(n));
  }

  function buildLegend() {
    const groups = ['住居系', '商業系', '工業系'];
    groups.forEach(g => {
      const h = document.createElement('div'); h.className = 'grp'; h.textContent = g; legend.appendChild(h);
      ZONE_ORDER.filter(z => ZONES[z].group === g).forEach(z => {
        const b = document.createElement('button');
        b.type = 'button'; b.style.setProperty('--zc', ZONES[z].color);
        b.innerHTML = `<span class="sw"></span><span>${ZONES[z].name}</span><small>${ZBLOCKS[z].length}街区</small>`;
        b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', () => { select(selected === z ? null : z, b); if (selected) ensureVisible(z); });
        const hv = on => () => { hovered = on ? z : (hovered === z ? null : hovered); };
        b.addEventListener('mouseenter', hv(true)); b.addEventListener('mouseleave', hv(false));
        b.addEventListener('focus', () => { if (b.matches(':focus-visible')) hv(true)(); }); b.addEventListener('blur', hv(false));
        legend.appendChild(b); legendBtns[z] = b;
      });
    });
  }
  function buildChecks() {
    const ul = document.getElementById('checks');
    ADJ_RULES.forEach(rule => {
      const bad = [];
      for (let by = 0; by < ROWS; by++) for (let bx = 0; bx < COLS; bx++) {
        const z = LAYOUT[by][bx];
        if (!rule.a.includes(z)) continue;
        for (const [dx, dy] of DIRS) { const r = LAYOUT[by + dy]; const n = r && r[bx + dx]; if (n && rule.b.includes(n)) bad.push(`${ZONES[z].short}–${ZONES[n].short}`); }
      }
      const li = document.createElement('li');
      li.innerHTML = bad.length ? `<span class="bad">要確認 ${bad.length}件</span> ${rule.label}` : `<span class="ok">✓ 隣接なし</span> ${rule.label}`;
      ul.appendChild(li);
    });
  }

  const tagEls = {};
  function buildTags() {
    ZONE_ORDER.forEach(z => {
      const t = document.createElement('button');
      t.type = 'button'; t.className = 'tag'; t.style.setProperty('--zc', ZONES[z].color); t.textContent = ZONES[z].short;
      t.title = ZONES[z].name;
      t.setAttribute('aria-label', ZONES[z].name);
      t.addEventListener('click', () => select(selected === z ? null : z, t));
      t.addEventListener('focus', () => { if (t.matches(':focus-visible')) hovered = z; }); t.addEventListener('blur', () => { if (hovered === z) hovered = null; });
      t.dataset.z = z; tagsEl.appendChild(t); tagEls[z] = t;
    });
  }

  // 高さ規制の断面図（南側道路 → 敷地 → 北側の隣地）。数値は代表例
  const SECTION = {
    A: { abs: 10, road: 1.25, north: [5, 1.25] }, B: { abs: 10, road: 1.25, north: [5, 1.25] }, H: { abs: 10, road: 1.25, north: [5, 1.25] },
    C: { road: 1.25, north: [10, 1.25], adj: [20, 1.25] }, D: { road: 1.25, north: [10, 1.25], adj: [20, 1.25] },
    E: { road: 1.25, adj: [20, 1.25] }, F: { road: 1.25, adj: [20, 1.25] }, G: { road: 1.25, adj: [20, 1.25] },
    I: { road: 1.5, adj: [31, 2.5] }, J: { road: 1.5, adj: [31, 2.5] }, K: { road: 1.5, adj: [31, 2.5] }, L: { road: 1.5, adj: [31, 2.5] }, M: { road: 1.5, adj: [31, 2.5] }
  };
  function sectionSvg(z) {
    const s = SECTION[z], col = ZONES[z].color;
    const Wd = 300, Hd = 150, g = 132, k = 4.4, road = 8, site = 24, x0 = 12; // 1m = k px
    const X = m => x0 + m * k, Y = h => g - h * k, maxH = 28;
    const lim = d => { // 道路の反対側からの距離 d（m）での高さ上限
      let h = maxH;
      if (s.road) h = Math.min(h, s.road * d);
      const back = road + site - d; // 北側境界までの距離
      if (s.north) h = Math.min(h, s.north[0] + s.north[1] * back);
      if (s.adj) h = Math.min(h, s.adj[0] + s.adj[1] * back);
      if (s.abs) h = Math.min(h, s.abs);
      return h;
    };
    let env = `M${X(road)},${Y(0)}`;
    for (let d = road; d <= road + site + 0.01; d += 0.5) env += ` L${X(d)},${Y(lim(d))}`;
    env += ` L${X(road + site)},${Y(0)} Z`;
    // 輪郭線は図の上端（省略部分）を描かない
    let edge = `M${X(road)},${Y(0)}`, pen = true;
    for (let d = road; d <= road + site + 0.01; d += 0.5) {
      const h = lim(d), top = h >= maxH - 0.01;
      edge += `${(top && !pen) ? ' M' : ' L'}${X(d)},${Y(h)}`; pen = !top;
    }
    edge += ` L${X(road + site)},${Y(0)}`;
    const notes = [];
    if (!s.abs) notes.push(`図の上端（${maxH}m）より上は省略しています（絶対高さの制限はありません）`);
    if (s.adj && s.adj[0] >= maxH) notes.push(`隣地斜線は高さ${s.adj[0]}mを超える部分にかかります`);
    if (s.north && !s.abs) notes.push('北側斜線は日影規制が指定された区域では適用されません');
    const lines = [];
    if (s.road) lines.push(`<line x1="${X(0)}" y1="${Y(0)}" x2="${X(maxH / s.road)}" y2="${Y(maxH)}" class="l"/><text x="${X(0) + 2}" y="${Y(maxH) + 10}">道路斜線 ${s.road}</text>`);
    if (s.north) lines.push(`<line x1="${X(road + site)}" y1="${Y(s.north[0])}" x2="${X(road + site - (maxH - s.north[0]) / s.north[1])}" y2="${Y(maxH)}" class="l"/><text x="${X(road + site) + 3}" y="${Y(s.north[0]) + 3}">北側斜線 ${s.north[0]}m+${s.north[1]}</text>`);
    if (s.adj && s.adj[0] < maxH) lines.push(`<line x1="${X(road + site)}" y1="${Y(s.adj[0])}" x2="${X(road + site - (maxH - s.adj[0]) / s.adj[1])}" y2="${Y(maxH)}" class="l"/><text x="${X(road + site) + 3}" y="${Y(s.adj[0]) + 3}">隣地斜線 ${s.adj[0]}m+${s.adj[1]}</text>`);
    if (s.abs) lines.push(`<line x1="${X(road)}" y1="${Y(s.abs)}" x2="${X(road + site)}" y2="${Y(s.abs)}" class="l abs"/><text x="${X(road + site) + 3}" y="${Y(s.abs) + 12}">絶対高さ 10m（12m）</text>`);
    return `<figure class="section"><svg viewBox="0 0 ${Wd} ${Hd}" overflow="hidden" role="img" aria-label="${ZONES[z].short}の高さ制限の断面イメージ">
      <path d="${env}" fill="${rgba(col, 0.35)}" stroke="none"/>
      <path d="${edge}" fill="none" stroke="${col}" stroke-width="1.5"/>
      ${[10, 20].map(h => `<line x1="${x0 - 4}" y1="${Y(h)}" x2="${X(road + site)}" y2="${Y(h)}" stroke="#ccd3db" stroke-width=".5"/><text x="${x0 + 1}" y="${Y(h) - 2}" class="tick">${h}m</text>`).join('')}

      ${lines.join('')}
      <line x1="4" y1="${g}" x2="${Wd - 4}" y2="${g}" stroke="#555"/>
      <rect x="${X(0)}" y="${g}" width="${road * k}" height="6" fill="#777"/>
      <text x="${X(0)}" y="${Hd - 4}">道路8m</text><text x="${X(road + site / 2)}" y="${Hd - 4}" text-anchor="middle">敷地（南 → 北）</text><text x="${X(road + site) + 3}" y="${Hd - 4}">北側の隣地</text>
    </svg><figcaption>色の部分が建てられる高さの目安（道路幅8m・奥行24mの例。日影規制・容積率・道路斜線の適用距離は含まない）。${notes.join('。')}${notes.length ? '。' : ''}</figcaption></figure>`;
  }
  const DIFF = {
    A: '二低層と比べると、単独の店舗が建てられません（店舗兼用住宅の50㎡以下のみ）。',
    B: '一低層と違い、150㎡以下・2階以下のコンビニや飲食店が建てられます。',
    H: '一低層・二低層と同じ高さの規制で、農産物直売所や農家レストラン（500㎡以下）が建てられます。',
    C: '二中高と比べると、事務所が建てられず、店舗も500㎡以下に限られます。',
    D: '一中高と違い、1,500㎡以下・2階以下の店舗や事務所が建てられます。',
    E: '二住と比べると、店舗・事務所は3,000㎡以下で、カラオケ・パチンコは建てられません。',
    F: '一住と違い、カラオケ・パチンコや10,000㎡以下の店舗が建てられます。',
    G: '二住と違い、300㎡を超える車庫、作業場150㎡までの自動車修理工場（二住は50㎡まで）、倉庫業の倉庫、客席200㎡未満の劇場が建てられます。',
    I: '商業と比べると、容積率は500%までで、キャバレー等は建てられません。',
    J: '近隣商業と違い、容積率は最大1,300%。日影規制の対象にもなりません。',
    K: '工業と比べると、危険性の大きい工場は建てられませんが、学校や病院、ホテルが建てられます。',
    L: '準工業と違い、危険性の大きい工場も建てられますが、学校・病院・ホテルは建てられません。',
    M: '工業と違い、住宅（寮を含む）や店舗も建てられない、工場のための地域です。'
  };
  function esc(s) { return String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); }
  function renderCard(z) {
    const Z = ZONES[z];
    const nb = neighborsOf(z);
    card.style.setProperty('--zc', Z.color);
    card.innerHTML = `
      <header>
        <span class="group">${Z.group}</span>
        <h3 id="cardTitle" tabindex="-1">${Z.name}</h3>
        <button class="close" type="button" aria-label="閉じる">×</button>
      </header>
      <p class="purpose">${esc(Z.purpose)}<small>都市計画法 第9条第${Z.art}項</small></p>
      <div class="stats">
        <div class="stat"><b>建ぺい率（指定の選択肢）</b><span>${Z.kenpei}</span></div>
        <div class="stat"><b>容積率（指定の選択肢）</b><span>${Z.yoseki}</span></div>
      </div>
      <p class="note-s">${esc(KENPEI_NOTE)} 実際の値は自治体が上の選択肢から指定します。</p>
      ${DIFF[z] ? `<section class="diff"><h4>似た地域との違い</h4><p>${esc(DIFF[z])}</p></section>` : ''}
      <section><h4>高さ・形のルール</h4>${sectionSvg(z)}<ul>${Z.height.map(h => `<li>${esc(h)}</li>`).join('')}</ul></section>
      <section><h4>建てられるものの例</h4><div class="chips">${Z.ok.map(s => `<span class="chip ok">○ ${esc(s)}</span>`).join('')}</div></section>
      <section><h4>建てられないものの例</h4><div class="chips">${Z.ng.map(s => `<span class="chip ng">× ${esc(s)}</span>`).join('')}</div></section>
      <section><h4>ジオラマの見どころ</h4><p class="look">${esc(Z.look)}</p></section>
      <section class="neighbors"><h4>この街で隣り合う地域</h4><div class="chips">${nb.map(n => `<button type="button" data-z="${n}"><i style="background:${ZONES[n].color}"></i>${ZONES[n].short}</button>`).join('')}</div></section>`;
    card.querySelector('.close').addEventListener('click', () => select(null));
    card.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => { select(b.dataset.z, legendBtns[b.dataset.z]); ensureVisible(b.dataset.z); }));
    card.scrollTop = 0;
  }
  let returnFocus = null;
  function select(z, from) {
    const hadFocusInCard = card.contains(document.activeElement);
    selected = z || null;
    if (selected) { selectedFac = null; syncFacButtons(); }
    Object.entries(legendBtns).forEach(([k, b]) => { b.classList.toggle('on', k === selected); b.setAttribute('aria-pressed', String(k === selected)); });
    if (selected || !selectedFac) statusEl.textContent = selected ? `${ZONES[selected].name}を表示中` : '';
    if (selected) {
      card.hidden = false;
      renderCard(selected);
      returnFocus = (from && from.offsetParent !== null) ? from : legendBtns[selected];
      // キーボード操作で開いたときは見出しへフォーカスを移す
      if (from && (from.matches(':focus-visible') || hadFocusInCard)) card.querySelector('#cardTitle').focus({ preventScroll: true });
    } else if (!selectedFac) {
      card.hidden = true;
      if (hadFocusInCard && returnFocus && document.contains(returnFocus)) (returnFocus.offsetParent !== null ? returnFocus : (returnFocus.closest('.pin') ? (facBtns[returnFocus.dataset.f] || legendBtns.A) : (legendBtns[returnFocus.dataset.z] || legendBtns.A))).focus({ preventScroll: true });
    }
  }
  /* ---------- 法的に意味のある施設 ---------- */
  const TILE_M = 10; // 距離表示用：1マス ≒ 10m とみなす
  const FAC_OBJS = {};      // 施設 → オブジェクト一覧
  let selectedFac = null, showPins = true;
  const pinEls = {}, facBtns = {};
  const center = o => [o.x + o.w / 2, o.y + o.d / 2];
  function initFacilities() {
    OBJS.forEach(o => { if (o.fac === 'school2') o.fac = 'school'; else if (o.fac) (FAC_OBJS[o.fac] = FAC_OBJS[o.fac] || []).push(o); });
  }
  // 風俗営業等から最も近い保護対象施設
  const siteOf = o => o.site || { x: o.x, y: o.y, w: o.w, d: o.d };
  function rectGap(a, b) { // 2つの矩形のすき間（a の最寄り点, b の最寄り点, 距離）
    const ax = Math.max(a.x, Math.min(b.x + b.w, a.x + a.w)), bx = Math.max(b.x, Math.min(ax, b.x + b.w));
    const ay = Math.max(a.y, Math.min(b.y + b.d, a.y + a.d)), by = Math.max(b.y, Math.min(ay, b.y + b.d));
    const pa = [Math.max(a.x, Math.min(bx, a.x + a.w)), Math.max(a.y, Math.min(by, a.y + a.d))];
    return { pa, pb: [bx, by], d: Math.hypot(pa[0] - bx, pa[1] - by) };
  }
  function nearestProtected(o) {
    let best = null;
    Object.keys(FACILITIES).filter(f => FACILITIES[f].protected).forEach(f => (FAC_OBJS[f] || []).forEach(p => {
      const g = rectGap(o, siteOf(p)), d = g.d * TILE_M;
      if (!best || d < best.d) best = { d, f, o: p, pa: g.pa, pb: g.pb };
    }));
    return best;
  }
  function facAnchor(f) {
    const o = FAC_OBJS[f][0], [cx, cy] = center(o);
    return toScreen(...W(cx, cy, Math.min(o.ht, 40)));
  }
  function buildFacilities() {
    const list = document.getElementById('facilities');
    Object.entries(FACILITIES).forEach(([f, F]) => {
      if (!FAC_OBJS[f]) return;
      const pin = document.createElement('button');
      pin.type = 'button'; pin.className = 'pin'; pin.textContent = F.icon;
      pin.style.setProperty('--fc', F.color);
      pin.setAttribute('aria-label', F.name); pin.title = F.name;
      pin.addEventListener('click', () => selectFac(selectedFac === f ? null : f, pin));
      pin.dataset.f = f; tagsEl.appendChild(pin); pinEls[f] = pin;
      const b = document.createElement('button');
      b.type = 'button'; b.style.setProperty('--fc', F.color); b.setAttribute('aria-pressed', 'false');
      b.innerHTML = `<span class="ficon">${F.icon}</span><span>${F.name}</span>`;
      b.addEventListener('click', () => { selectFac(selectedFac === f ? null : f, b); if (selectedFac) ensureVisibleAt(facAnchor(f)); });
      list.appendChild(b); facBtns[f] = b;
    });
  }
  function syncFacButtons() {
    Object.entries(facBtns).forEach(([k, b]) => { b.classList.toggle('on', k === selectedFac); b.setAttribute('aria-pressed', String(k === selectedFac)); });
    Object.entries(pinEls).forEach(([k, p]) => { p.classList.toggle('on', k === selectedFac); p.setAttribute('aria-pressed', String(k === selectedFac)); });
  }
  function renderFacCard(f) {
    const F = FACILITIES[f], objs = FAC_OBJS[f];
    const zonesHere = [...new Set(objs.map(o => o.zone))];
    let dist = '';
    if (F.adult) {
      const n = objs.map(nearestProtected).filter(Boolean).sort((a, b) => a.d - b.d)[0];
      if (n) dist = `<p class="dist">このジオラマで最も近い保護対象施設（${FACILITIES[n.f].name}）の敷地まで <b>約${Math.round(n.d / 10) * 10}m</b>（1マス≒10mとして概算）。地図の点線は保護対象施設の敷地から100mの範囲です（実際の距離は条例で決まり、100〜200mなど地域で異なります）。</p>`;
    } else if (F.protected) {
      dist = `<p class="dist">地図の点線は、この施設の敷地から100mの範囲の例です。条例で定める距離（地域により異なる）の中では、風俗営業やパチンコ店は営業できません。</p>`;
    }
    card.style.setProperty('--zc', F.color);
    card.innerHTML = `
      <header>
        <span class="group">施設</span>
        <h3 id="cardTitle" tabindex="-1"><span class="ficon big">${F.icon}</span>${esc(F.name)}</h3>
        <button class="close" type="button" aria-label="閉じる">×</button>
      </header>
      <section><h4>建てられる用途地域（地図にも色で表示）</h4>
        <div class="matrix">${ZONE_ORDER.map((z, i) => { const m = F.matrix[i]; return `<span class="m m${'○▲×'.indexOf(m)}" title="${ZONES[z].name}：${MARK_LABEL[m]}"><i style="background:${ZONES[z].color}"></i>${ZONES[z].short}<b>${m}</b></span>`; }).join('')}</div>
        <p class="note-s">○ 建てられる　▲ 規模などの条件付きで建てられる　× 建てられない${F.adult ? '<br>※建築基準法で建てられても、風営法の条例で住居系の地域や保護対象施設の近くでは営業できないことが多く、建築と営業の可否は別に判断されます。' : ''}</p>
      </section>
      ${dist}
      <section><h4>ポイント</h4><ul>${F.points.map(t => `<li>${esc(t)}</li>`).join('')}</ul></section>
      <section><h4>関係する法律</h4><div class="chips">${F.laws.map(l => `<span class="chip law">${esc(l)}</span>`).join('')}</div></section>
      <section class="neighbors"><h4>このジオラマで置いている地域</h4><div class="chips">${zonesHere.map(n => `<button type="button" data-z="${n}"><i style="background:${ZONES[n].color}"></i>${ZONES[n].short}</button>`).join('')}</div></section>`;
    card.querySelector('.close').addEventListener('click', () => selectFac(null));
    card.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => { select(b.dataset.z, legendBtns[b.dataset.z]); ensureVisible(b.dataset.z); }));
    card.scrollTop = 0;
  }
  function selectFac(f, from) {
    const hadFocusInCard = card.contains(document.activeElement);
    selectedFac = f || null;
    if (selectedFac) {
      selected = null;
      Object.values(legendBtns).forEach(b => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
    }
    syncFacButtons();
    statusEl.textContent = selectedFac ? `${FACILITIES[selectedFac].name}を表示中` : '';
    if (selectedFac) {
      card.hidden = false;
      renderFacCard(selectedFac);
      returnFocus = (from && from.offsetParent !== null) ? from : facBtns[selectedFac];
      if (from && (from.matches(':focus-visible') || hadFocusInCard)) card.querySelector('#cardTitle').focus({ preventScroll: true });
      if (VW < 860) ensureVisibleAt(facAnchor(selectedFac));
    } else if (!selected) {
      card.hidden = true;
      if (hadFocusInCard && returnFocus && document.contains(returnFocus)) (returnFocus.offsetParent !== null ? returnFocus : (returnFocus.closest('.pin') ? (facBtns[returnFocus.dataset.f] || legendBtns.A) : (legendBtns[returnFocus.dataset.z] || legendBtns.A))).focus({ preventScroll: true });
    }
  }
  function ensureVisibleAt(p) {
    if (VW < 860) { cam.x += VW / 2 - p[0]; cam.y += Math.max(130, VH * 0.32) - p[1]; return; }
    if (p[0] < 40 || p[0] > VW - 40 || p[1] < 60 || p[1] > VH - 40) { cam.x += VW / 2 - p[0]; cam.y += VH / 2 - p[1]; }
  }
  // 地図上の表示：建てられる地域の色分けと、保護対象施設から100mの円
  const MARK_COL = ['rgba(56,161,105,.42)', 'rgba(236,201,75,.5)', 'rgba(229,62,62,.32)'];
  function drawFacOverlay(c, f) {
    const F = FACILITIES[f];
    for (let by = 0; by < ROWS; by++) for (let bx = 0; bx < COLS; bx++) {
      const z = LAYOUT[by][bx], m = '○▲×'.indexOf(F.matrix[ZONE_ORDER.indexOf(z)]);
      const x0 = bx * PITCH + 1, y0 = by * PITCH + 1;
      poly(c, qT(x0, y0, x0 + 4, y0 + 4, 0), MARK_COL[m]);
    }
    // ×・▲の街区には記号も重ねて、色だけに頼らない
    for (let by = 0; by < ROWS; by++) for (let bx = 0; bx < COLS; bx++) {
      const mk = F.matrix[ZONE_ORDER.indexOf(LAYOUT[by][bx])];
      if (mk === '○') continue;
      const p = W(bx * PITCH + 3, by * PITCH + 3, 0);
      c.font = 'bold 14px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,.85)'; c.strokeText(mk, p[0], p[1]);
      c.fillStyle = mk === '×' ? '#9b2c2c' : '#8a6500'; c.fillText(mk, p[0], p[1]);
    }
    if (F.adult || F.protected) {
      const r = 100 / TILE_M;
      Object.keys(FACILITIES).filter(k => FACILITIES[k].protected).forEach(k => (FAC_OBJS[k] || []).forEach(o => {
        const st = siteOf(o), pts = [];
        const corners = [[st.x + st.w, st.y + st.d, 0], [st.x, st.y + st.d, Math.PI / 2], [st.x, st.y, Math.PI], [st.x + st.w, st.y, Math.PI * 1.5]];
        corners.forEach(([cx, cy, a0]) => { for (let i = 0; i <= 8; i++) { const a = a0 + i / 8 * Math.PI / 2; pts.push(W(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0)); } });
        poly(c, pts, 'rgba(214,51,108,.10)');
        c.save(); c.setLineDash([5, 4]); poly(c, pts, null, '#d6336c', 1.4); c.restore();
        poly(c, qT(st.x, st.y, st.x + st.w, st.y + st.d, 0), null, '#d6336c', 1.2);
      }));
      if (F.adult) (FAC_OBJS[f] || []).forEach(o => {
        const n = nearestProtected(o); if (!n) return;
        const a = W(...n.pa, 0), b = W(...n.pb, 0);
        line(c, a, b, '#fff', 3.5); line(c, a, b, '#d6336c', 1.6);
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], label = `約${Math.round(n.d / 10) * 10}m`;
        c.font = 'bold 11px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.lineWidth = 3; c.strokeStyle = '#fff'; c.strokeText(label, m[0], m[1] - 8); c.fillStyle = '#9f1f55'; c.fillText(label, m[0], m[1] - 8);
      });
    }
  }
  function ensureVisible(z) {
    const r = REP[z], p = toScreen(...W(r.x, r.y, 0));
    if (VW < 860) { cam.x += VW / 2 - p[0]; cam.y += Math.max(110, VH * 0.3) - p[1]; return; } // スマホはカードの上に地点を出す
    if (p[0] < 40 || p[0] > VW - 40 || p[1] < 60 || p[1] > VH - 40) { cam.x += VW / 2 - p[0]; cam.y += VH / 2 - p[1]; }
  }

  let lastSvg = '';
  let tagW = {}; // ラベルの幅（文字数で決まるので一度だけ測る。フォント読み込み後に測り直す）
  if (document.fonts) document.fonts.ready.then(() => { tagW = {}; }), document.fonts.addEventListener && document.fonts.addEventListener('loadingdone', () => { tagW = {}; });
  function updateOverlay() {
    // ラベル
    // ラベルが近いときは上にずらして重ならないようにする
    const pts = ZONE_ORDER.map(z => { const r = REP[z]; const [sx, sy] = toScreen(...W(r.x, r.y, 0)); return { z, sx, sy, h: 30 }; });
    const placed = [];
    pts.slice().sort((a, b) => b.sy - a.sy).forEach(p => {
      const w = 34 + ZONES[p.z].short.length * 11;
      let guard = 0;
      while (guard++ < 6 && placed.some(q => Math.abs(q.sx - p.sx) < (q.w + w) / 2 + 4 && Math.abs((q.sy - q.h) - (p.sy - p.h)) < 24)) p.h += 24;
      p.w = w; placed.push(p);
    });
    let svg = '';
    pts.forEach(({ z, sx, sy, h }) => {
      const el = tagEls[z];
      if (!showTags) { el.style.display = 'none'; return; }
      el.style.display = '';
      el.style.left = sx + 'px'; el.style.top = (sy - h) + 'px';
      el.classList.toggle('dim', (!!selected && z !== selected) || !!selectedFac);
      const op = (selected && z !== selected) || selectedFac ? 0.3 : 0.9;
      svg += `<line x1="${sx}" y1="${sy}" x2="${sx}" y2="${sy - h}" stroke="${ZONES[z].color}" stroke-width="2" opacity="${op}"/><circle cx="${sx}" cy="${sy}" r="3" fill="#fff" stroke="${ZONES[z].color}" stroke-width="2" opacity="${op}"/>`;
    });
    // 施設のピン（地域ラベルと重なるときは横にずらし、細い線で元の位置とつなぐ）
    const tagRects = showTags ? pts.map(({ z, sx, sy, h }) => { const w = tagW[z] || (tagW[z] = tagEls[z].offsetWidth) || 60; return { l: sx - w / 2 - 3, r: sx + w / 2 + 3, t: sy - h - 29, b: sy - h + 3 }; }) : [];
    const PIN = VW < 860 ? 28 : 24, pinRects = [];
    Object.entries(pinEls).forEach(([f, el]) => {
      if (!showPins) { el.style.display = 'none'; return; }
      el.style.display = '';
      const [ax, ay] = facAnchor(f);
      const onStage = (x, y) => x - PIN / 2 >= 0 && x + PIN / 2 <= VW && y - 8 - PIN >= 0 && y - 8 <= VH;
      const hit = (x, y) => tagRects.some(t => x + PIN / 2 > t.l && x - PIN / 2 < t.r && y - 8 > t.t && y - 8 - PIN < t.b) ||
        pinRects.some(([px, py]) => Math.abs(px - x) < PIN + 2 && Math.abs(py - y) < PIN + 2);
      let sx = ax, sy = ay;
      const bounded = onStage(ax, ay); // 画面外の施設は画面内に引き込まない
      if (hit(ax, ay)) {
        search: for (const dy of [0, -16, 16, -32, 32]) for (let dx = 0; dx <= 160; dx += 8) for (const x of dx ? [ax - dx, ax + dx] : [ax]) {
          if ((dx || dy) && (!bounded || onStage(x, ay + dy)) && !hit(x, ay + dy)) { sx = x; sy = ay + dy; break search; }
        }
      }
      pinRects.push([sx, sy]);
      if (sx !== ax || sy !== ay) svg += `<line x1="${ax}" y1="${ay}" x2="${sx}" y2="${sy - 8 - PIN / 2}" stroke="${FACILITIES[f].color}" stroke-width="1.5" opacity="${(selected || (selectedFac && f !== selectedFac)) ? 0.3 : 0.8}"/>`;
      el.style.left = sx + 'px'; el.style.top = (sy - 8) + 'px';
      el.classList.toggle('dim', (!!selectedFac && f !== selectedFac) || !!selected);
    });
    // 選択中のリーダーライン
    if ((selected || selectedFac) && !card.hidden) {
      const col = selected ? ZONES[selected].color : FACILITIES[selectedFac].color;
      let px, py;
      if (selected) { const r = REP[selected]; [px, py] = toScreen(...W(r.x, r.y, 0)); }
      else [px, py] = facAnchor(selectedFac);
      const narrow = VW < 860;
      let ax, ay, d;
      if (narrow) {
        card.style.maxHeight = ''; // PC幅で付けた高さ上限を外し、スマホ用CSS（50%）を効かせる
        const cr = card.getBoundingClientRect(), sr = stage.getBoundingClientRect();
        ax = Math.max(cr.left - sr.left + 20, Math.min(cr.right - sr.left - 20, px)); ay = cr.top - sr.top;
        d = `M${px},${py} L${ax},${ay}`;
      } else {
        card.style.maxHeight = (VH - 80) + 'px';
        const cw = card.offsetWidth, ch = card.offsetHeight;
        // 施設カードは、地図上の100mの円（保護対象施設）を隠さない側に置く
        let refX = px;
        if (selectedFac && (FACILITIES[selectedFac].adult || FACILITIES[selectedFac].protected)) {
          const ps = Object.keys(FACILITIES).filter(k => FACILITIES[k].protected).flatMap(k => FAC_OBJS[k] || []).map(o => toScreen(...W(...center(o), 0))[0]);
          if (ps.length) refX = (px + ps.reduce((a, b) => a + b, 0) / ps.length) / 2;
        }
        const left = refX > VW / 2;
        const cx = left ? 16 : VW - cw - 16;
        const cy = Math.max(64, Math.min(VH - ch - 16, py - ch / 2 - 40));
        card.style.left = cx + 'px'; card.style.top = cy + 'px';
        ax = left ? cx + cw : cx; ay = Math.max(cy + 24, Math.min(cy + ch - 24, py - 60));
        const ex = left ? ax + 36 : ax - 36;
        d = `M${px},${py} L${ex},${ay} L${ax},${ay}`;
      }
      const pulse = 6 + Math.sin(simT * 4) * 2;
      svg += `<path d="${d}" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round" opacity=".85"/>`;
      svg += `<path d="${d}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round"/>`;
      svg += `<circle cx="${px}" cy="${py}" r="${pulse + 4}" fill="none" stroke="${col}" stroke-width="2" opacity=".5"/>`;
      svg += `<circle cx="${px}" cy="${py}" r="5" fill="${col}" stroke="#fff" stroke-width="2"/>`;
      svg += `<circle cx="${ax}" cy="${ay}" r="3.5" fill="${col}"/>`;
    }
    if (svg !== lastSvg) { overlay.innerHTML = svg; lastSvg = svg; }
  }

  document.getElementById('btnColor').addEventListener('click', e => { strongColor = !strongColor; e.currentTarget.setAttribute('aria-pressed', strongColor); });
  document.getElementById('btnTags').addEventListener('click', e => { showTags = !showTags; if (!showTags && returnFocus && returnFocus.classList.contains('tag')) returnFocus = legendBtns[returnFocus.dataset.z] || returnFocus; e.currentTarget.setAttribute('aria-pressed', showTags); });
  document.getElementById('btnXray').addEventListener('click', e => { xray = !xray; e.currentTarget.setAttribute('aria-pressed', xray); });
  document.getElementById('btnPause').addEventListener('click', e => setPaused(!paused));
  function setPaused(v) { paused = v; btnPause.textContent = paused ? '再生' : '一時停止'; btnPause.title = paused ? '動きを再開' : '動きを一時停止'; }
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) setPaused(true);
  document.getElementById('btnZoomIn').addEventListener('click', () => { userMoved = true; zoomAt(1.25, VW / 2, VH / 2); });
  document.getElementById('btnZoomOut').addEventListener('click', () => { userMoved = true; zoomAt(0.8, VW / 2, VH / 2); });
  document.getElementById('btnFit').addEventListener('click', () => { userMoved = false; fit(); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape') { if (selected) select(null); else if (selectedFac) selectFac(null); } });

  /* ============================================================
   * メインループ
   * ============================================================ */
  let groundNatural, groundStrong;

  function drawSelection(c, z, t, strokeOnly) {
    const col = ZONES[z].color;
    ZBLOCKS[z].forEach(([bx, by]) => {
      const x0 = bx * PITCH + 1, y0 = by * PITCH + 1;
      const q = qT(x0 - 0.1, y0 - 0.1, x0 + 4.1, y0 + 4.1, 0);
      if (!strokeOnly) poly(c, q, rgba(col, 0.45));
      c.save(); c.setLineDash([4, 3]); c.lineDashOffset = -simT * 12;
      poly(c, q, null, strokeOnly ? rgba(col, 0.9) : '#fff', strokeOnly ? 1.5 : 2.2);
      c.restore();
      if (!strokeOnly) poly(c, q, null, col, 1);
    });
  }

  const byDepth = (a, b) => a.band - b.band || a.key - b.key;
  function mergeSorted(a, b) {
    const out = new Array(a.length + b.length);
    let i = 0, j = 0, k = 0;
    while (i < a.length && j < b.length) out[k++] = byDepth(a[i], b[j]) <= 0 ? a[i++] : b[j++];
    while (i < a.length) out[k++] = a[i++];
    while (j < b.length) out[k++] = b[j++];
    return out;
  }
  let last = performance.now(), simT = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!paused) {
      simT += dt;
      vehicles.forEach(a => stepAgent(a, dt, false));
      people.forEach(a => stepAgent(a, dt, true));
      updateTrain(dt); updateShip(dt); updateSmoke(dt);
    }
    const t = now / 1000;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(DPR * cam.zoom, 0, 0, DPR * cam.zoom, DPR * cam.x, DPR * cam.y);
    ctx.imageSmoothingEnabled = true;

    // 地面
    const far = DPR * cam.zoom < SS * 0.55; // 引きの表示
    const gs = strongColor ? groundStrong : groundNatural, g = far ? gs.lo : gs.cv;
    ctx.drawImage(g, G_X0, G_Y0, G_W, G_H);
    // 波
    for (let i = 0; i < 14; i++) {
      const wx = LAND_W + 0.5 + ((i * 37) % 6), wy = ((i * 53 + simT * 0.8) % (MH - 1)) + 0.5;
      const a = W(wx, wy), b = W(wx + 0.5, wy);
      line(ctx, a, b, 'rgba(255,255,255,.45)', 0.6);
    }
    if (hovered && hovered !== selected) drawSelection(ctx, hovered, t, true);
    if (selected) drawSelection(ctx, selected, t, false);
    if (selectedFac) drawFacOverlay(ctx, selectedFac);

    // 描画リスト
    const dyn = [];
    vehicles.forEach(a => dyn.push({ key: a.x + a.y, band: a.y < RAIL_Y ? 0 : a.y < RAIL_Y + 1 ? 1 : 2, v: a }));
    people.forEach(a => dyn.push({ key: a.x + a.y, band: a.y < RAIL_Y ? 0 : a.y < RAIL_Y + 1 ? 1 : 2, p: a }));
    trainCars().forEach(b => dyn.push({ key: b.key, band: 1, tr: b }));
    dyn.push({ key: 48.6 + ship.y, band: ship.y < RAIL_Y ? 0 : 2, ship: true });
    dyn.push({ key: 1e6, band: 1, gates: true });
    dyn.sort(byDepth);
    sorted = mergeSorted(OBJS, dyn);

    for (const o of sorted) {
      if (o.cv) {
        const dimmed = selected ? o.zone !== selected : selectedFac ? o.fac !== selectedFac : false;
        const a = (dimmed ? 0.32 : 1) * (xray && TALL.has(o.kind) && !(selectedFac && o.fac === selectedFac) ? 0.22 : 1);
        if (a < 1) ctx.globalAlpha = a;
        if (far) ctx.drawImage(o.lo, o.sx, o.sy, o.lo.width * 2 / SS, o.lo.height * 2 / SS); else ctx.drawImage(o.cv, o.sx, o.sy, o.sw, o.sh);
        if (a < 1) ctx.globalAlpha = 1;
      } else if (o.v) drawVehicle(ctx, o.v);
      else if (o.p) drawPerson(ctx, o.p, simT);
      else if (o.tr) drawTrainCar(ctx, o.tr);
      else if (o.ship) drawShip(ctx);
      else if (o.gates) drawGates(ctx);
    }
    // 煙
    for (const s of smoke) {
      const p = W(s.x, s.y, s.z), a = 0.45 * (1 - s.age / s.life);
      ctx.beginPath(); ctx.arc(p[0], p[1], s.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(235,235,235,${selected && s.zone !== selected ? a * 0.4 : a})`; ctx.fill();
    }
    updateOverlay();
    requestAnimationFrame(frame);
  }

  /* ============================================================
   * 起動
   * ============================================================ */
  generate();
  OBJS.forEach(bake);
  OBJS.sort((a, b) => a.band - b.band || a.key - b.key);
  const withHalf = cv => ({ cv, lo: halfSize(cv) });
  groundNatural = withHalf(renderGround(false));
  groundStrong = withHalf(renderGround(true));
  initRoads(); initAgents(); initZoneInfo(); initFacilities();
  buildLegend(); buildChecks(); buildTags(); buildFacilities();
  document.getElementById('btnPins').addEventListener('click', e => { showPins = !showPins; if (!showPins && returnFocus && returnFocus.classList.contains('pin')) returnFocus = facBtns[returnFocus.dataset.f] || returnFocus; e.currentTarget.setAttribute('aria-pressed', showPins); });
  resize(); fit();
  // アドレスバーの出入りなど高さだけの変化では視点を保つ。幅が変わったか未操作なら全体表示し直す
  window.addEventListener('resize', () => {
    const pw = VW, ph = VH;
    const [cx, cy] = toWorld(pw / 2, ph / 2);
    resize();
    if (!userMoved || Math.abs(VW - pw) > 40) { fit(); if (selected) ensureVisible(selected); }
    else { cam.x += VW / 2 - toScreen(cx, cy)[0]; cam.y += VH / 2 - toScreen(cx, cy)[1]; }
  });
  // 動作確認用
  window.__diorama = { FAC_OBJS, nearestProtected, selectFac, facAnchor, get selectedFac() { return selectedFac; }, pickAt, get paused() { return paused; }, get cam() { return { ...cam }; }, select, ZONES, LAYOUT, neighborsOf, fit, pickZone, toScreen, W, REP, ZBLOCKS, SIGN_STATS, setXray(v) { xray = v; }, get selected() { return selected; } };
  requestAnimationFrame(frame);
})();
