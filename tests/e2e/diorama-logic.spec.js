// ジオラマ（index.html）の判定と入力の細部
// ミューテーションテストで生き残った変異（踏切・全体表示・地面のクリック判定・ホバー・ドラッグのしきい値など）を潰すために足したテスト
const { test, expect, fileUrl } = require('./fixtures');

const open = async page => { await page.goto(fileUrl('index.html')); await page.waitForFunction(() => window.__diorama && window.__diorama.SIGN_STATS); };
const canvasBox = page => page.locator('#city').boundingBox();
// ラベルやピンに重ならず、キャンバスが直接受け取る点で、pickZone が want（省略時は何かの地域）を返す点
const canvasPoint = (page, want) => page.evaluate(want => {
  const d = window.__diorama, c = document.getElementById('city'), cr = c.getBoundingClientRect();
  for (let x = 20; x < cr.width - 20; x += 7) for (let y = 60; y < cr.height - 20; y += 7) {
    const z = d.pickZone(x, y);
    if (document.elementFromPoint(cr.x + x, cr.y + y) === c && z && (!want || z === want) && d.pickZone(x + 3, y + 2) === z && !d.pickAt(x, y).fac) return [x, y];
  }
  return null;
}, want);

test('地面の種類：区画・道路・線路・踏切・岸壁・海', async ({ page }) => {
  await open(page);
  const t = (x, y) => page.evaluate(([x, y]) => window.__diorama.tileAt(x, y), [x, y]);
  expect(await t(2, 2)).toBe('lot');
  expect(await t(5, 2)).toBe('road');
  expect(await t(2, 10)).toBe('road');
  expect(await t(3, 15)).toBe('rail');
  expect(await t(10, 15)).toBe('cross');
  expect(await t(46, 6)).toBe('quay');
  expect(await t(47, 11)).toBe('quay');
  expect(await t(47, 12)).toBe('sea');
  expect(await t(46, 5)).toBe('sea');
  expect(await t(48, 8)).toBe('sea');
  expect(await t(52, 30)).toBe('sea');
  for (const [x, y] of [[-1, 0], [0, -1], [53, 0], [0, 31]]) expect(await t(x, y), `${x},${y}`).toBeNull();
});

test('踏切：列車の前後2.2マスにかかる踏切だけ閉まる', async ({ page }) => {
  await open(page);
  await page.click('#btnPause'); // 列車を止める
  const res = await page.evaluate(() => {
    const d = window.__diorama, out = {};
    d.train.len = 6;
    // 踏切 x=10 のマス [10, 11) と、列車＋余白 [c-5.2, c+5.2) が重なるか
    for (const c of [4.8, 4.81, 15.2, 16.19, 16.2, 10]) { d.train.c = c; out[c] = d.gateClosed(10); }
    d.train.c = 30; out.far = [0, 5, 10, 15, 20].map(x => d.gateClosed(x));
    out.near = [25, 30, 35].map(x => d.gateClosed(x));
    return out;
  });
  expect(res['4.8']).toBe(false);   // 後端 4.8+5.2=10 → 10 < 10 ではない
  expect(res['4.81']).toBe(true);
  expect(res['15.2']).toBe(true);
  expect(res['16.19']).toBe(true);  // 前端 16.19-5.2=10.99 < 11
  expect(res['16.2']).toBe(false);
  expect(res['10']).toBe(true);
  expect(res.far).toEqual([false, false, false, false, false]);
  expect(res.near).toEqual([true, true, true]);
});

test('全体表示：PC幅では街全体が画面に収まり、左右の余白が等しい', async ({ page }) => {
  for (const vp of [{ width: 1400, height: 860 }, { width: 1200, height: 1000 }, { width: 1600, height: 600 }]) {
    await page.setViewportSize(vp);
    await open(page);
    const r = await page.evaluate(() => {
      const d = window.__diorama, c = document.getElementById('city').getBoundingClientRect();
      // 街の四隅（地面の角）の画面座標
      const pts = [[0, 0], [53, 0], [0, 31], [53, 31]].map(([x, y]) => d.toScreen(...d.W(x, y, 0)));
      return { pts, w: c.width, h: c.height, zoom: d.cam.zoom };
    });
    const xs = r.pts.map(p => p[0]), ys = r.pts.map(p => p[1]);
    for (const x of xs) { expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(r.w); }
    for (const y of ys) { expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(r.h); }
    const left = Math.min(...xs), right = r.w - Math.max(...xs);
    expect(Math.abs(left - right)).toBeLessThan(4);
    // 幅か高さのどちらかでぴったり（余白 20px 前後）
    expect(Math.min(left, r.h - Math.max(...ys))).toBeLessThan(60);
  }
});

test('全体表示：スマホ幅では駅のあたりを拡大して中央に置く @mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const r = await page.evaluate(() => {
    const d = window.__diorama, c = document.getElementById('city').getBoundingClientRect();
    return { p: d.toScreen(...d.W(24, 15, 0)), w: c.width, h: c.height, zoom: d.cam.zoom };
  });
  expect(r.p[0]).toBeCloseTo(r.w / 2, 0);
  expect(r.p[1]).toBeCloseTo((r.h + 50) / 2, 0);
  expect(r.zoom).toBeGreaterThanOrEqual(0.6);
  await page.click('#btnFit');
  const z2 = await page.evaluate(() => window.__diorama.cam.zoom);
  expect(z2).toBeCloseTo(r.zoom, 5);
});

test('拡大縮小はカーソルの下の地点を動かさない', async ({ page }) => {
  await open(page);
  const b = await canvasBox(page);
  for (const [sx, sy, dy] of [[200, 300, -300], [700, 500, 400]]) {
    const w0 = await page.evaluate(([sx, sy]) => { const c = window.__diorama.cam; return [(sx - c.x) / c.zoom, (sy - c.y) / c.zoom]; }, [sx, sy]);
    await page.mouse.move(b.x + sx, b.y + sy);
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(50);
    const p = await page.evaluate(w => window.__diorama.toScreen(w[0], w[1]), w0);
    expect(p[0]).toBeCloseTo(sx, 0);
    expect(p[1]).toBeCloseTo(sy, 0);
  }
  // ホイールでページはスクロールしない
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('地面のクリック判定：建物のない区画はその地域、道路は地域なし', async ({ page }) => {
  await open(page);
  await page.click('#btnXray');
  const r = await page.evaluate(() => {
    const d = window.__diorama, out = { lots: 0, lotOk: 0, roads: 0, roadNull: 0 };
    // 拡大して建物の少ない点を多く取る
    for (let x = 1; x < 45; x++) for (let y = 1; y < 30; y++) {
      const kind = d.tileAt(x, y);
      const [sx, sy] = d.toScreen(...d.W(x + 0.5, y + 0.5, 0));
      const z = d.pickZone(sx, sy);
      if (kind === 'lot') { out.lots++; if (z === d.LAYOUT[Math.floor(y / 5)][Math.floor(x / 5)]) out.lotOk++; }
      if (kind === 'road' && x % 5 === 0 && y % 5 === 0) { out.roads++; if (z === null) out.roadNull++; }
    }
    return out;
  });
  // 建物に隠れる区画もあるが、大半は自分の地域になる
  expect(r.lotOk / r.lots).toBeGreaterThan(0.6);
  expect(r.roadNull / r.roads).toBeGreaterThan(0.3);
});

test('マウスを乗せると地域名、施設なら施設名（地域の略称）が出て、外れると消える', async ({ page }) => {
  await open(page);
  const b = await canvasBox(page);
  const pt = await page.evaluate(() => { const d = window.__diorama, r = d.REP.B; return d.toScreen(...d.W(r.x, r.y, 0)); });
  await page.mouse.move(b.x + pt[0], b.y + pt[1]);
  const z = await page.evaluate(([x, y]) => window.__diorama.pickAt(x, y), pt);
  const hover = page.locator('#hover');
  await expect(hover).toBeVisible();
  const name = await page.evaluate(h => h.fac ? `${FACILITIES[h.fac].name}（${ZONES[h.zone].short}）` : ZONES[h.zone].name, z);
  await expect(hover).toHaveText(name);
  const pos = await hover.evaluate(e => [parseFloat(e.style.left), parseFloat(e.style.top)]);
  expect(pos[0]).toBeCloseTo(pt[0], -1); expect(pos[1]).toBeCloseTo(pt[1], -1);
  // 施設の上
  const fp = await page.evaluate(() => {
    const d = window.__diorama, [ax, ay] = d.facAnchor('school');
    for (let r = 0; r < 60; r += 2) for (let a = 0; a < 360; a += 15) { const x = ax + r * Math.cos(a * Math.PI / 180), y = ay + r * Math.sin(a * Math.PI / 180); if (d.pickAt(x, y).fac === 'school') return [x, y]; }
  });
  await page.mouse.move(b.x + fp[0], b.y + fp[1]);
  const zs = await page.evaluate(([x, y]) => window.__diorama.pickAt(x, y).zone, fp);
  await expect(hover).toHaveText(await page.evaluate(z => `${FACILITIES.school.name}（${ZONES[z].short}）`, zs));
  // キャンバスの外へ
  await page.mouse.move(b.x + b.width + 50, b.y + 10);
  await expect(hover).toBeHidden();
});

test('4px 以内の小さなずれはクリック、それを超えるとドラッグ', async ({ page }) => {
  await open(page);
  const b = await canvasBox(page);
  const pt = await canvasPoint(page);
  const zd = await page.evaluate(([x, y]) => window.__diorama.pickZone(x, y), pt);
  expect(zd).toBeTruthy();
  const cam0 = await page.evaluate(() => window.__diorama.cam);
  await page.mouse.move(b.x + pt[0], b.y + pt[1]);
  await page.mouse.down();
  await page.mouse.move(b.x + pt[0] + 1, b.y + pt[1] + 1);
  await page.mouse.up();
  expect(await page.evaluate(() => window.__diorama.selected)).toBe(zd);
  expect(await page.evaluate(() => window.__diorama.cam)).toEqual(cam0);
  await page.mouse.move(b.x + pt[0], b.y + pt[1]);
  await page.mouse.down();
  await page.mouse.move(b.x + pt[0] + 3, b.y + pt[1] + 2);
  await page.mouse.up();
  // 5px 動いたのでドラッグ（選択は変わらない）
  expect(await page.evaluate(() => window.__diorama.selected)).toBe(zd);
  const cam1 = await page.evaluate(() => window.__diorama.cam);
  expect(cam1.x - cam0.x).toBeCloseTo(3, 0);
  expect(cam1.y - cam0.y).toBeCloseTo(2, 0);
});

test('施設を選んだまま道路など地域のない所をクリックすると閉じる', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__diorama.selectFac('hospital'));
  // 海の上（地域なし）
  const sea = await page.evaluate(() => { const d = window.__diorama; return d.toScreen(...d.W(51, 28, 0)); });
  expect(await page.evaluate(([x, y]) => window.__diorama.pickAt(x, y), sea)).toEqual({ zone: null, fac: null });
  const b = await canvasBox(page);
  await page.mouse.click(b.x + sea[0], b.y + sea[1]);
  expect(await page.evaluate(() => window.__diorama.selectedFac)).toBe(null);
  await expect(page.locator('#card')).toBeHidden();
  // 地域を選んだまま海をクリックしても閉じる
  await page.evaluate(() => window.__diorama.select('A'));
  await page.mouse.click(b.x + sea[0], b.y + sea[1]);
  expect(await page.evaluate(() => window.__diorama.selected)).toBe(null);
});

test('右・中ボタンでは選ばず、ドラッグもしない', async ({ page }) => {
  await open(page);
  const b = await canvasBox(page);
  const pt = await canvasPoint(page, 'C');
  const cam0 = await page.evaluate(() => window.__diorama.cam);
  for (const button of ['right', 'middle']) {
    await page.mouse.move(b.x + pt[0], b.y + pt[1]);
    await page.mouse.down({ button });
    await page.mouse.move(b.x + pt[0] + 40, b.y + pt[1] + 40, { steps: 4 });
    await page.mouse.up({ button });
    expect(await page.evaluate(() => window.__diorama.selected), button).toBe(null);
  }
  const cam1 = await page.evaluate(() => window.__diorama.cam);
  expect(cam1).toEqual(cam0);
});

test('キャンバスを直接クリックすると、その地域が選ばれ、もう一度で閉じる（全地域）', async ({ page }) => {
  await open(page);
  const b = await canvasBox(page);
  for (const z of ['A', 'B', 'H', 'C', 'D', 'E', 'F', 'G', 'I', 'J', 'K', 'L', 'M']) {
    const pt = await canvasPoint(page, z);
    expect(pt, z).not.toBeNull();
    await page.mouse.click(b.x + pt[0], b.y + pt[1]);
    expect(await page.evaluate(() => window.__diorama.selected), z).toBe(z);
    await expect(page.locator('#cardTitle')).toHaveText(await page.evaluate(z => ZONES[z].name, z));
    await page.mouse.click(b.x + pt[0], b.y + pt[1]);
    expect(await page.evaluate(() => window.__diorama.selected)).toBe(null);
  }
});

test('スマホでタップして選ぶと、その地域がカードに隠れない位置へ動く @mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const b = await canvasBox(page);
  const pt = await canvasPoint(page, 'K');
  const cam0 = await page.evaluate(() => window.__diorama.cam);
  await page.mouse.click(b.x + pt[0], b.y + pt[1]);
  expect(await page.evaluate(() => window.__diorama.selected)).toBe('K');
  const cam1 = await page.evaluate(() => window.__diorama.cam);
  expect(cam1).not.toEqual(cam0);
});

test('地域の代表点（ラベルの位置）は、その地域の街区の重心にいちばん近い街区の中心', async ({ page }) => {
  await open(page);
  const { REP, ZBLOCKS } = await page.evaluate(() => ({ REP: window.__diorama.REP, ZBLOCKS: window.__diorama.ZBLOCKS }));
  for (const [z, bl] of Object.entries(ZBLOCKS)) {
    const mx = bl.reduce((s, b) => s + b[0], 0) / bl.length, my = bl.reduce((s, b) => s + b[1], 0) / bl.length;
    const dist = b => (b[0] - mx) ** 2 + (b[1] - my) ** 2;
    const best = Math.min(...bl.map(dist));
    const r = REP[z];
    expect(bl.some(b => b[0] === r.bx && b[1] === r.by), z).toBe(true);
    expect(dist([r.bx, r.by]), z).toBeCloseTo(best, 9);
    // 同じ距離なら先に見つかった街区（左上から順）
    expect([r.bx, r.by]).toEqual(bl.find(b => Math.abs(dist(b) - best) < 1e-9));
    expect([r.x, r.y]).toEqual([r.bx * 5 + 3, r.by * 5 + 3]);
  }
});

test('凡例は住居系・商業系・工業系の見出しの下に地域を並べる', async ({ page }) => {
  await open(page);
  const items = await page.$$eval('#legend > *', els => els.map(e => e.classList.contains('grp') ? '#' + e.textContent : e.querySelector('span:nth-child(2)').textContent));
  const zs = await page.evaluate(() => ZONE_ORDER.map(z => [ZONES[z].group, ZONES[z].name]));
  const exp = [];
  for (const g of ['住居系', '商業系', '工業系']) { exp.push('#' + g); for (const [gg, n] of zs) if (gg === g) exp.push(n); }
  expect(items).toEqual(exp);
});

test('隣接チェック：低層住居の隣に商業地域を置くと「要確認」になる', async ({ page }) => {
  // 配置を1マスだけ変えた複製を作って開く（H と B の隣に J）
  const fs = require('fs'), path = require('path'), os = require('os');
  const { ROOT } = require('./fixtures');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diorama-'));
  fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(dir, 'index.html'));
  for (const d of ['css', 'js']) fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true });
  const mf = path.join(dir, 'js', 'main.js');
  const src = fs.readFileSync(mf, 'utf8');
  expect(src).toContain("'HHBCEIKLM'");
  fs.writeFileSync(mf, src.replace("'HHBCEIKLM'", "'HHJCEIKLM'"));
  await page.goto('file://' + path.join(dir, 'index.html'));
  await page.waitForFunction(() => window.__diorama && window.__diorama.SIGN_STATS);
  const items = await page.$$eval('#checks li', els => els.map(e => [e.querySelector('span').className, e.querySelector('span').textContent]));
  expect(items).toEqual([['bad', '要確認 2件'], ['ok', '✓ 隣接なし'], ['ok', '✓ 隣接なし']]);
  expect(await page.evaluate(() => window.__diorama.neighborsOf('J'))).toEqual(expect.arrayContaining(['H', 'B']));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('凡例やラベルにマウス・キーボードで乗ると、その地域を強調する', async ({ page }) => {
  await open(page);
  const hovered = () => page.evaluate(() => window.__diorama.hovered);
  const btns = page.locator('#legend button');
  await btns.nth(3).hover();
  const z3 = await page.evaluate(() => ['住居系', '商業系', '工業系'].flatMap(g => ZONE_ORDER.filter(z => ZONES[z].group === g))[3]);
  expect(await hovered()).toBe(z3);
  await page.mouse.move(2, 2);
  expect(await hovered()).toBe(null);
  // マウスで押しただけ（focus-visible でない）では強調しない
  await btns.nth(0).click();
  await page.mouse.move(2, 2);
  expect(await hovered()).toBe(null);
  await page.keyboard.press('Escape');
  // キーボードでラベルへ移ると強調、離れると戻る
  await page.locator('#tags .tag[data-z="K"]').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => document.activeElement.dataset.z)).toBe('K');
  expect(await hovered()).toBe('K');
  await page.keyboard.press('Tab');
  expect(await hovered()).not.toBe('K');
  // ラベルを押すと選び、もう一度で閉じる
  await page.locator('#tags .tag[data-z="G"]').click();
  expect(await page.evaluate(() => window.__diorama.selected)).toBe('G');
  await page.locator('#tags .tag[data-z="G"]').click();
  expect(await page.evaluate(() => window.__diorama.selected)).toBe(null);
  // 凡例から選ぶとその地域が見える位置へ動く（拡大して外へずらしてから）
  for (let i = 0; i < 6; i++) await page.click('#btnZoomIn');
  await page.evaluate(() => { const d = window.__diorama; d.select(null); });
  const before = await page.evaluate(() => window.__diorama.cam);
  await btns.nth(12).click();
  expect(await page.evaluate(() => window.__diorama.cam)).not.toEqual(before);
});

test('凡例・ラベルのボタンは type=button で地域の色を持つ', async ({ page }) => {
  await open(page);
  const rows = await page.$$eval('#legend button, #tags .tag', els => els.map(e => [e.type, e.style.getPropertyValue('--zc') !== '']));
  for (const r of rows) expect(r).toEqual(['button', true]);
  await expect(page.locator('#legend button[aria-pressed=false]')).toHaveCount(13);
});

test('カード：高さのルール・似た地域との違い', async ({ page }) => {
  await open(page);
  const Zs = await page.evaluate(() => ZONE_ORDER.map(z => [z, ZONES[z].height]));
  let diffs = 0;
  for (const [z, height] of Zs) {
    await page.evaluate(z => window.__diorama.select(z), z);
    const lis = await page.$$eval('#card section', secs => { const s = secs.find(x => x.querySelector('h4') && x.querySelector('h4').textContent === '高さ・形のルール'); return [...s.querySelectorAll(':scope > ul > li')].map(l => l.textContent); });
    expect(lis, z).toEqual(height);
    const d = await page.$$('#card .diff p');
    if (d.length) { diffs++; expect((await d[0].textContent()).length).toBeGreaterThan(10); }
    expect(await page.$eval('#card', e => e.style.getPropertyValue('--zc'))).toBe(await page.evaluate(z => ZONES[z].color, z));
  }
  expect(diffs).toBeGreaterThan(5);
});

test('マウスで選んでもフォーカスは動かさず、キーボードならカードの見出しへ', async ({ page }) => {
  await open(page);
  await page.locator('#legend button').nth(0).click();
  await expect(page.locator('#cardTitle')).not.toBeFocused();
  await expect(page.locator('#legend button').nth(0)).toHaveClass(/\bon\b/);
  await expect(page.locator('#legend button.on')).toHaveCount(1);
  // カードの中から閉じたときだけフォーカスを戻す
  await page.locator('#card .close').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#legend button').nth(0)).toBeFocused();
  // 地域を選ぶと施設の選択は外れ、施設ボタンの押下状態も戻る
  await page.locator('#facilities button').nth(0).click();
  await expect(page.locator('#facilities button').nth(0)).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.__diorama.select('A'));
  await expect(page.locator('#facilities button[aria-pressed=true]')).toHaveCount(0);
  await expect(page.locator('#status')).toHaveText(await page.evaluate(() => `${ZONES.A.name}を表示中`));
  // 施設を選んだまま地域の選択を外しても、施設の案内は消さない
  await page.evaluate(() => { window.__diorama.select(null); window.__diorama.selectFac('hotel'); window.__diorama.select(null); });
  await expect(page.locator('#status')).toHaveText(await page.evaluate(() => `${FACILITIES.hotel.name}を表示中`));
  await expect(page.locator('#card')).toBeVisible();
});

test('ラベルから開いてラベルを隠したら、Escape で凡例の同じ地域へ戻る', async ({ page }) => {
  await open(page);
  const tag = page.locator('#tags .tag[data-z="E"]');
  await tag.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#cardTitle')).toBeFocused();
  await page.click('#btnTags');
  await page.locator('#cardTitle').focus();
  await page.keyboard.press('Escape');
  const order = await page.evaluate(() => ['住居系', '商業系', '工業系'].flatMap(g => ZONE_ORDER.filter(z => ZONES[z].group === g)));
  await expect(page.locator('#legend button').nth(order.indexOf('E'))).toBeFocused();
});

test('ピンから開いてピンを隠したら、Escape で施設の一覧へ戻る', async ({ page }) => {
  await open(page);
  const pin = page.locator('#tags .pin[data-f="school"]');
  await pin.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#cardTitle')).toBeFocused();
  expect(await page.evaluate(() => window.__diorama.selectedFac)).toBe('school');
  await page.click('#btnPins');
  await expect(page.locator('#btnPins')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#cardTitle').focus();
  await page.keyboard.press('Escape');
  const focused = await page.evaluate(() => document.activeElement.closest('#facilities') !== null && document.activeElement.textContent);
  expect(focused).toContain(await page.evaluate(() => FACILITIES.school.name));
});

test('矩形のすき間：重なれば0、横・縦・斜めの距離と最寄り点', async ({ page }) => {
  await open(page);
  const g = (a, b) => page.evaluate(([a, b]) => window.__diorama.rectGap(a, b), [a, b]);
  const A = { x: 0, y: 0, w: 2, d: 2 };
  expect(await g(A, { x: 1, y: 1, w: 3, d: 3 })).toMatchObject({ d: 0 });
  // 横に離れている：最寄り点は縦方向の重なり（0.5〜1.5）の中の同じ高さ
  const h = await g(A, { x: 5, y: 0.5, w: 1, d: 1 });
  expect([h.d, h.pa[0], h.pb[0], h.pa[1] === h.pb[1]]).toEqual([3, 2, 5, true]);
  expect(h.pa[1]).toBeGreaterThanOrEqual(0.5); expect(h.pa[1]).toBeLessThanOrEqual(1.5);
  const v = await g(A, { x: 0.5, y: 6, w: 1, d: 1 });
  expect([v.d, v.pa[1], v.pb[1], v.pa[0] === v.pb[0]]).toEqual([4, 2, 6, true]);
  expect(v.pa[0]).toBeGreaterThanOrEqual(0.5); expect(v.pa[0]).toBeLessThanOrEqual(1.5);
  expect(await g(A, { x: 5, y: 6, w: 1, d: 1 })).toEqual({ pa: [2, 2], pb: [5, 6], d: 5 });
  expect(await g(A, { x: -4, y: -3, w: 1, d: 1 })).toEqual({ pa: [0, 0], pb: [-3, -2], d: Math.hypot(3, 2) });
  // 向きを入れ替えても距離は同じ
  expect((await g({ x: 5, y: 6, w: 1, d: 1 }, A)).d).toBe(5);
});

test('最寄りの保護対象施設：施設の敷地の上なら0m、距離は1マス10m', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const d = window.__diorama, out = [];
    for (const f of Object.keys(FACILITIES).filter(f => FACILITIES[f].protected)) for (const p of d.FAC_OBJS[f] || []) {
      const site = p.site || { x: p.x, y: p.y, w: p.w, d: p.d };
      const on = d.nearestProtected({ x: site.x + site.w / 2, y: site.y + site.d / 2, w: 0.1, d: 0.1 });
      const away = d.nearestProtected({ x: site.x + site.w + 3, y: site.y, w: 0.1, d: 0.1 });
      out.push({ f, on: on.d, away: away.d, onF: on.f });
    }
    return out;
  });
  expect(r.length).toBeGreaterThan(2);
  for (const x of r) {
    expect(x.on, x.f).toBe(0);
    expect(x.away, x.f).toBeLessThanOrEqual(30 + 1e-9);
  }
});

test('ピン：施設ごとに1つ、押すと選び、もう一度で閉じる。一覧のボタンも同じ', async ({ page }) => {
  await open(page);
  const facs = await page.evaluate(() => Object.keys(window.__diorama.FAC_OBJS));
  await expect(page.locator('#tags .pin')).toHaveCount(facs.length);
  for (const pin of await page.$$('#tags .pin')) expect(await pin.evaluate(e => [e.type, e.style.getPropertyValue('--fc') !== ''])).toEqual(['button', true]);
  const p = page.locator('#tags .pin[data-f="hospital"]');
  await p.click();
  expect(await page.evaluate(() => window.__diorama.selectedFac)).toBe('hospital');
  await p.click();
  expect(await page.evaluate(() => window.__diorama.selectedFac)).toBe(null);
  const names = await page.$$eval('#facilities button', els => els.map(e => [e.type, e.getAttribute('aria-pressed'), e.querySelector('.ficon').textContent, e.querySelector('span:nth-child(2)').textContent]));
  const exp = await page.evaluate(() => Object.keys(FACILITIES).filter(f => window.__diorama.FAC_OBJS[f]).map(f => ['button', 'false', FACILITIES[f].icon, FACILITIES[f].name]));
  expect(names).toEqual(exp);
  // 一覧のボタン：拡大して施設が画面外にあるときは、選ぶと施設が見える位置へ動く
  for (let i = 0; i < 12; i++) await page.click('#btnZoomIn');
  const idx = await page.evaluate(() => Object.keys(FACILITIES).filter(f => window.__diorama.FAC_OBJS[f]).indexOf('tank'));
  await page.locator('#facilities button').nth(idx).click();
  const [x, y] = await page.evaluate(() => window.__diorama.facAnchor('tank'));
  const c = await page.locator('#city').boundingBox();
  expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(c.width);
  expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(c.height);
  await page.locator('#facilities button').nth(idx).click();
  expect(await page.evaluate(() => window.__diorama.selectedFac)).toBe(null);
});

test('施設カード：表・距離の説明・ポイント・法律・置いている地域', async ({ page }) => {
  await open(page);
  const facs = await page.evaluate(() => Object.keys(window.__diorama.FAC_OBJS));
  for (const f of facs) {
    await page.evaluate(f => window.__diorama.selectFac(f), f);
    const exp = await page.evaluate(f => {
      const d = window.__diorama, F = FACILITIES[f], objs = d.FAC_OBJS[f];
      const n = F.adult ? objs.map(d.nearestProtected).filter(Boolean).sort((a, b) => a.d - b.d)[0] : null;
      return { F, n: n && { name: FACILITIES[n.f].name, m: Math.round(n.d / 10) * 10 }, zones: [...new Set(objs.map(o => o.zone))], marks: ZONE_ORDER.map((z, i) => F.matrix[i]) };
    }, f);
    await expect(page.locator('#cardTitle')).toContainText(exp.F.name);
    await expect(page.locator('#card .matrix b')).toHaveText(exp.marks);
    const cls = await page.$$eval('#card .matrix .m', els => els.map(e => e.className));
    expect(cls).toEqual(exp.marks.map(m => `m m${'○▲×'.indexOf(m)}`));
    const dist = page.locator('#card .dist');
    if (exp.F.adult) {
      await expect(dist).toContainText(`（${exp.n.name}）`);
      await expect(dist.locator('b')).toHaveText(`約${exp.n.m}m`);
      await expect(page.locator('#card .note-s')).toContainText('建築と営業の可否は別');
    } else if (exp.F.protected) {
      await expect(dist).toContainText('この施設の敷地から100mの範囲の例');
    } else {
      await expect(dist).toHaveCount(0);
      await expect(page.locator('#card .note-s')).not.toContainText('建築と営業');
    }
    await expect(page.locator('#card section', { hasText: 'ポイント' }).locator('li')).toHaveText(exp.F.points);
    await expect(page.locator('#card .chip.law')).toHaveText(exp.F.laws);
    expect(await page.$$eval('#card .neighbors [data-z]', els => els.map(e => e.dataset.z))).toEqual(exp.zones);
    // 押下状態（一覧のボタンとピン）
    await expect(page.locator('#facilities button.on')).toHaveCount(1);
    await expect(page.locator('#facilities button[aria-pressed=true]')).toHaveCount(1);
    await expect(page.locator(`#tags .pin.on[data-f="${f}"]`)).toHaveCount(1);
    await expect(page.locator('#tags .pin[aria-pressed=true]')).toHaveCount(1);
  }
  // 置いている地域のボタンで地域へ、× で閉じる
  await page.evaluate(() => window.__diorama.selectFac('hotel'));
  const z = await page.$eval('#card .neighbors [data-z]', e => e.dataset.z);
  await page.click('#card .neighbors [data-z]');
  expect(await page.evaluate(() => [window.__diorama.selected, window.__diorama.selectedFac])).toEqual([z, null]);
  await expect(page.locator('#facilities button.on, #tags .pin.on')).toHaveCount(0);
  await page.evaluate(() => window.__diorama.selectFac('hotel'));
  await page.click('#card .close');
  expect(await page.evaluate(() => window.__diorama.selectedFac)).toBe(null);
  await expect(page.locator('#card')).toBeHidden();
  await expect(page.locator('#status')).toHaveText('');
});

test('施設を選んだときの視点：PCは画面の端に近いときだけ中央へ、スマホは上寄りの定位置へ', async ({ page }) => {
  await open(page);
  const idx = f => page.evaluate(f => Object.keys(FACILITIES).filter(k => window.__diorama.FAC_OBJS[k]).indexOf(f), f);
  const c = await page.locator('#city').boundingBox();
  // 画面内にあるとき：動かさない
  const cam0 = await page.evaluate(() => window.__diorama.cam);
  const i = await idx('school');
  const a0 = await page.evaluate(() => window.__diorama.facAnchor('school'));
  expect(a0[0] > 40 && a0[0] < c.width - 40 && a0[1] > 60 && a0[1] < c.height - 40).toBe(true);
  await page.locator('#facilities button').nth(i).click();
  expect(await page.evaluate(() => window.__diorama.cam)).toEqual(cam0);
  await page.locator('#facilities button').nth(i).click();
  // 端の近く（右端から 30px）に寄せてから選ぶ：画面中央へ
  const b = await page.locator('#city').boundingBox();
  const [ax, ay] = a0;
  await page.mouse.move(b.x + 300, b.y + 300); await page.mouse.down();
  await page.mouse.move(b.x + 300 + (b.width - 30 - ax), b.y + 300, { steps: 5 }); await page.mouse.up();
  await page.locator('#facilities button').nth(i).click();
  const a1 = await page.evaluate(() => window.__diorama.facAnchor('school'));
  expect(a1[0]).toBeCloseTo(c.width / 2, 0);
  expect(a1[1]).toBeCloseTo(c.height / 2, 0);
  // スマホ
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#btnFit');
  await page.evaluate(() => window.__diorama.selectFac(null));
  await page.locator('#facilities button').nth(await idx('nursery')).click();
  const m = await page.locator('#city').boundingBox();
  const a2 = await page.evaluate(() => window.__diorama.facAnchor('nursery'));
  expect(a2[0]).toBeCloseTo(m.width / 2, 0);
  expect(a2[1]).toBeCloseTo(Math.max(130, m.height * 0.32), 0);
});

test('地域を選んだときの視点：PCは端に近いときだけ中央へ、スマホはカードの上の定位置へ', async ({ page }) => {
  await open(page);
  const rep = z => page.evaluate(z => { const d = window.__diorama, r = d.REP[z]; return d.toScreen(...d.W(r.x, r.y, 0)); }, z);
  const order = await page.evaluate(() => ['住居系', '商業系', '工業系'].flatMap(g => ZONE_ORDER.filter(z => ZONES[z].group === g)));
  const c = await page.locator('#city').boundingBox();
  const cam0 = await page.evaluate(() => window.__diorama.cam);
  await page.locator('#legend button').nth(order.indexOf('E')).click();
  expect(await page.evaluate(() => window.__diorama.cam)).toEqual(cam0);
  await page.keyboard.press('Escape');
  // 上端の近く（上から 30px）へずらしてから選ぶ
  const p = await rep('E');
  await page.mouse.move(c.x + 300, c.y + 400); await page.mouse.down();
  await page.mouse.move(c.x + 300, c.y + 400 + (30 - p[1]), { steps: 5 }); await page.mouse.up();
  await page.locator('#legend button').nth(order.indexOf('E')).click();
  const p1 = await rep('E');
  expect(p1[0]).toBeCloseTo(c.width / 2, 0);
  expect(p1[1]).toBeCloseTo(c.height / 2, 0);
  // スマホ
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#btnFit');
  await page.evaluate(() => window.__diorama.select(null));
  await page.locator('#legend button').nth(order.indexOf('M')).click();
  const m = await page.locator('#city').boundingBox();
  const p2 = await rep('M');
  expect(p2[0]).toBeCloseTo(m.width / 2, 0);
  expect(p2[1]).toBeCloseTo(Math.max(110, m.height * 0.3), 0);
});
