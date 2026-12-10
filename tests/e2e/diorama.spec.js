// 用途地域ジオラマ（index.html）の E2E テスト
const { test, expect, fileUrl, loadData } = require('./fixtures');

const D = loadData();
const GROUP_ORDER = ['住居系', '商業系', '工業系'].flatMap(g => D.ZONE_ORDER.filter(z => D.ZONES[z].group === g));
const legendBtn = (page, z) => page.locator('#legend button').nth(GROUP_ORDER.indexOf(z));
const open = async page => { await page.goto(fileUrl('index.html')); await page.waitForFunction(() => window.__diorama && window.__diorama.SIGN_STATS); };
// 地域 z の代表街区の中心の画面座標（canvas 内の座標）
const repPoint = (page, z) => page.evaluate(z => { const d = window.__diorama, r = d.REP[z]; return d.toScreen(...d.W(r.x, r.y, 0)); }, z);
// 施設 f の建物の上で、pickAt がその施設を返す点を探す
const facPoint = (page, f) => page.evaluate(f => {
  const d = window.__diorama, [ax, ay] = d.facAnchor(f);
  for (let r = 0; r < 60; r += 2) for (let a = 0; a < 360; a += 15) {
    const x = ax + r * Math.cos(a * Math.PI / 180), y = ay + r * Math.sin(a * Math.PI / 180);
    if (d.pickAt(x, y).fac === f) return [x, y];
  }
  return null;
}, f);
async function clickCanvas(page, [x, y]) {
  const b = await page.locator('#city').boundingBox();
  await page.mouse.click(b.x + x, b.y + y);
}

test.describe('読み込みと一覧', () => {
  test('隣接チェックと凡例・ラベルが data どおり @mobile', async ({ page }) => {
    await open(page);
    // 凡例：地域名と街区数
    const btns = page.locator('#legend button');
    await expect(btns).toHaveCount(D.ZONE_ORDER.length);
    const counts = await page.evaluate(() => Object.fromEntries(Object.entries(window.__diorama.ZBLOCKS).map(([z, b]) => [z, b.length])));
    const layoutCounts = {};
    for (const row of await page.evaluate(() => window.__diorama.LAYOUT)) for (const z of [...row]) layoutCounts[z] = (layoutCounts[z] || 0) + 1;
    expect(counts).toEqual(layoutCounts);
    const order = ['住居系', '商業系', '工業系'].flatMap(g => D.ZONE_ORDER.filter(z => D.ZONES[z].group === g));
    expect(await btns.evaluateAll(els => els.map(e => e.querySelector('span:nth-child(2)').textContent + '/' + e.querySelector('small').textContent)))
      .toEqual(order.map(z => `${D.ZONES[z].name}/${counts[z]}街区`));
    // 隣接チェック：data の規則を Node 側で数え直す
    const layout = await page.evaluate(() => window.__diorama.LAYOUT);
    const expected = D.ZONES && require('vm').runInNewContext(require('fs').readFileSync(require('path').join(__dirname, '../../js/zones.js'), 'utf8') + ';ADJ_RULES').map(rule => {
      let bad = 0;
      layout.forEach((row, by) => [...row].forEach((z, bx) => {
        if (!rule.a.includes(z)) return;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = layout[by + dy] && layout[by + dy][bx + dx]; if (n && rule.b.includes(n)) bad++; }
      }));
      return (bad ? `要確認 ${bad}件` : '✓ 隣接なし') + ' ' + rule.label;
    });
    expect(await page.$$eval('#checks li', els => els.map(e => e.textContent))).toEqual(expected);
    // 地域ラベルは 13 個のボタン
    await expect(page.locator('#tags .tag')).toHaveCount(D.ZONE_ORDER.length);
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test('neighborsOf は対称で、LAYOUT の上下左右の隣だけを返す', async ({ page }) => {
    await open(page);
    const { layout, nb } = await page.evaluate(() => ({ layout: window.__diorama.LAYOUT, nb: Object.fromEntries(Object.keys(window.__diorama.ZONES).map(z => [z, window.__diorama.neighborsOf(z)])) }));
    const exp = {};
    for (const z of D.ZONE_ORDER) exp[z] = new Set();
    layout.forEach((row, y) => [...row].forEach((z, x) => {
      for (const [dx, dy] of [[1, 0], [0, 1]]) { const n = layout[y + dy] && layout[y + dy][x + dx]; if (n && n !== z) { exp[z].add(n); exp[n].add(z); } }
    }));
    for (const z of D.ZONE_ORDER) expect(nb[z]).toEqual(D.ZONE_ORDER.filter(n => exp[z].has(n)));
  });
});

test.describe('地域を選ぶ', () => {
  test('凡例から選ぶとカード、Escape で閉じてフォーカスが戻る', async ({ page }) => {
    await open(page);
    for (const z of ['A', 'E', 'L']) {
      const Z = D.ZONES[z];
      const btn = legendBtn(page, z);
      await btn.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#card')).toBeVisible();
      await expect(page.locator('#cardTitle')).toHaveText(Z.name);
      await expect(page.locator('#cardTitle')).toBeFocused();
      await expect(page.locator('#status')).toHaveText(`${Z.name}を表示中`);
      await expect(btn).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#legend button[aria-pressed=true]')).toHaveCount(1);
      await expect(page.locator('#card .purpose small')).toHaveText(`都市計画法 第9条第${Z.art}項`);
      await expect(page.locator('#card .chip.ok')).toHaveText(Z.ok.map(s => `○ ${s}`));
      await expect(page.locator('#card .chip.ng')).toHaveText(Z.ng.map(s => `× ${s}`));
      const nb = await page.evaluate(z => window.__diorama.neighborsOf(z), z);
      expect(await page.$$eval('#card .neighbors [data-z]', els => els.map(e => e.dataset.z))).toEqual(nb);
      expect(await page.evaluate(() => window.__diorama.selected)).toBe(z);
      await page.keyboard.press('Escape');
      await expect(page.locator('#card')).toBeHidden();
      await expect(btn).toBeFocused();
      await expect(btn).toHaveAttribute('aria-pressed', 'false');
      await expect(page.locator('#status')).toHaveText('');
    }
  });

  test('カードの「隣り合う地域」から移り、× で閉じる', async ({ page }) => {
    await open(page);
    await legendBtn(page, 'E').click();
    const nb = await page.evaluate(() => window.__diorama.neighborsOf('E'));
    await page.click(`#card .neighbors [data-z="${nb[0]}"]`);
    await expect(page.locator('#cardTitle')).toHaveText(D.ZONES[nb[0]].name);
    expect(await page.evaluate(() => window.__diorama.selected)).toBe(nb[0]);
    await page.click('#card .close');
    await expect(page.locator('#card')).toBeHidden();
    expect(await page.evaluate(() => window.__diorama.selected)).toBe(null);
    // 凡例をもう一度押すと閉じる（トグル）
    const b = legendBtn(page, 'K');
    await b.click(); await expect(page.locator('#card')).toBeVisible();
    await b.click(); await expect(page.locator('#card')).toBeHidden();
  });

  test('地図をクリックした地域が選ばれ、同じ所で閉じる', async ({ page }) => {
    await open(page);
    for (const z of ['B', 'J', 'M']) {
      const pt = await repPoint(page, z);
      expect(await page.evaluate(([x, y]) => window.__diorama.pickZone(x, y), pt)).toBe(z);
      await clickCanvas(page, pt);
      await expect(page.locator('#cardTitle')).toHaveText(D.ZONES[z].name);
      await clickCanvas(page, pt);
      await expect(page.locator('#card')).toBeHidden();
    }
  });

  test('右クリックやドラッグでは選ばない', async ({ page }) => {
    await open(page);
    const pt = await repPoint(page, 'C');
    const b = await page.locator('#city').boundingBox();
    await page.mouse.click(b.x + pt[0], b.y + pt[1], { button: 'right' });
    expect(await page.evaluate(() => window.__diorama.selected)).toBe(null);
    const cam0 = await page.evaluate(() => window.__diorama.cam);
    await page.mouse.move(b.x + pt[0], b.y + pt[1]);
    await page.mouse.down();
    await page.mouse.move(b.x + pt[0] + 60, b.y + pt[1] + 30, { steps: 5 });
    await expect(page.locator('#city')).toHaveClass(/dragging/);
    await page.mouse.up();
    await expect(page.locator('#city')).not.toHaveClass(/dragging/);
    const cam1 = await page.evaluate(() => window.__diorama.cam);
    expect(cam1.x - cam0.x).toBeCloseTo(60, 0);
    expect(cam1.y - cam0.y).toBeCloseTo(30, 0);
    expect(await page.evaluate(() => window.__diorama.selected)).toBe(null);
  });
});

test.describe('カメラ', () => {
  test('拡大・縮小・全体、ホイール、上下限', async ({ page }) => {
    await open(page);
    const cam = () => page.evaluate(() => window.__diorama.cam);
    const z0 = (await cam()).zoom;
    await page.click('#btnZoomIn');
    expect((await cam()).zoom).toBeCloseTo(z0 * 1.25, 5);
    await page.click('#btnZoomOut');
    expect((await cam()).zoom).toBeCloseTo(z0, 5);
    // 画面中央の地点は拡大しても動かない
    const center = await page.evaluate(() => { const r = document.getElementById('city').getBoundingClientRect(); return [r.width / 2, r.height / 2]; });
    const before = await page.evaluate(([x, y]) => window.__diorama.pickZone(x, y), center);
    await page.evaluate(() => { for (let i = 0; i < 20; i++) document.getElementById('btnZoomIn').click(); });
    expect((await cam()).zoom).toBe(5);
    expect(await page.evaluate(([x, y]) => window.__diorama.pickZone(x, y), center)).toBe(before);
    await page.evaluate(() => { for (let i = 0; i < 30; i++) document.getElementById('btnZoomOut').click(); });
    expect((await cam()).zoom).toBeCloseTo(0.3, 5);
    await page.click('#btnFit');
    expect((await cam()).zoom).toBeCloseTo(z0, 5);
    const b = await page.locator('#city').boundingBox();
    await page.mouse.move(b.x + 300, b.y + 300);
    await page.mouse.wheel(0, -200);
    await expect.poll(async () => (await cam()).zoom).toBeCloseTo(z0 * Math.exp(200 * 0.0015), 3);
  });

  test('ピンチで指が重なっても視点が壊れない', async ({ browser }) => {
    // CDP のタッチ入力は hasTouch のデスクトップ幅で安定して pointer イベントになる
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, hasTouch: true });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const mutant = process.env.__STRYKER_ACTIVE_MUTANT__;
    if (mutant !== undefined) await page.addInitScript(id => { window.__stryker__ = { activeMutant: id }; }, mutant);
    await open(page);
    const c = await ctx.newCDPSession(page);
    const box = await page.locator('#city').boundingBox();
    const T = (type, pts) => c.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x: box.x + x, y: box.y + y, id })) });
    const cam = () => page.evaluate(() => window.__diorama.cam);
    const z0 = (await cam()).zoom;
    await T('touchStart', [[400, 400, 0]]);
    await T('touchStart', [[400, 400, 0], [400, 400, 1]]);
    await T('touchMove', [[400, 400, 0], [402, 400, 1]]);
    const zMid = (await cam()).zoom;
    expect(zMid).toBeCloseTo(Math.min(5, z0 * 2), 3); // 指の間隔 1px（0 は 1 とみなす）→ 2px で2倍
    await T('touchMove', [[400, 400, 0], [400, 400, 1]]);
    const c1 = await cam();
    for (const v of Object.values(c1)) expect(Number.isFinite(v)).toBe(true);
    await T('touchEnd', []);
    await expect(page.locator('#city')).not.toHaveClass(/dragging/);
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('リサイズ：幅が変われば全体表示、高さだけなら視点を保つ', async ({ page }) => {
    await open(page);
    await page.click('#btnZoomIn');
    const pickC = () => page.evaluate(() => { const r = document.getElementById('city').getBoundingClientRect(); return window.__diorama.pickZone(r.width / 2, r.height / 2); });
    const zc = await pickC(), z = (await page.evaluate(() => window.__diorama.cam)).zoom;
    await page.setViewportSize({ width: 1400, height: 820 });
    await page.waitForTimeout(50);
    expect(await pickC()).toBe(zc);
    expect((await page.evaluate(() => window.__diorama.cam)).zoom).toBe(z);
    await page.setViewportSize({ width: 1000, height: 820 });
    await page.waitForTimeout(50);
    expect((await page.evaluate(() => window.__diorama.cam)).zoom).not.toBe(z);
  });

  test('スマホで施設を選んだまま回転しても、施設がカードに隠れない @mobile', async ({ page }) => {
    await open(page);
    await page.evaluate(() => { window.__diorama.selectFac('cabaret'); });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(80);
    const [, y] = await page.evaluate(() => window.__diorama.facAnchor('cabaret'));
    const card = await page.locator('#card').boundingBox();
    const stage = await page.locator('#city').boundingBox();
    expect(stage.y + y).toBeLessThan(card.y);
  });
});

test.describe('施設', () => {
  test('風俗営業等は保護対象施設から100m以上離れている', async ({ page }) => {
    await open(page);
    const rows = await page.evaluate(() => {
      const d = window.__diorama;
      return Object.entries(d.FAC_OBJS).filter(([f]) => FACILITIES[f].adult).flatMap(([f, objs]) => objs.map(o => { const n = d.nearestProtected(o); return { f, d: n && n.d, near: n && n.f }; }));
    });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) { expect(r.d, `${r.f} → ${r.near}`).toBeGreaterThanOrEqual(100); expect(D.ZONES && r.near).toBeTruthy(); }
  });

  test('施設はその施設が「建てられる」地域にだけ置かれている', async ({ page }) => {
    await open(page);
    const placed = await page.evaluate(() => Object.fromEntries(Object.entries(window.__diorama.FAC_OBJS).map(([f, objs]) => [f, objs.map(o => o.zone)])));
    for (const [f, zones] of Object.entries(placed)) for (const z of zones) {
      const m = FACILITIES_MATRIX(f)[D.ZONE_ORDER.indexOf(z)];
      expect(m, `${f} @ ${z}`).not.toBe('×');
    }
  });

  test('施設ボタンでカード・距離表示、Escape でボタンへ戻る', async ({ page }) => {
    await open(page);
    const btn = page.locator('#facilities button').first();
    await btn.focus(); await page.keyboard.press('Enter');
    const f = await page.evaluate(() => window.__diorama.selectedFac);
    expect(f).toBeTruthy();
    await expect(page.locator('#card')).toBeVisible();
    await expect(page.locator('#cardTitle')).toBeFocused();
    await expect(page.locator('#card .matrix .m')).toHaveCount(D.ZONE_ORDER.length);
    await page.keyboard.press('Escape');
    await expect(page.locator('#card')).toBeHidden();
    await expect(btn).toBeFocused();
    // 地域を選ぶと施設の選択は外れる
    await page.evaluate(f => window.__diorama.selectFac(f), f);
    await page.evaluate(() => window.__diorama.select('A'));
    expect(await page.evaluate(() => [window.__diorama.selectedFac, window.__diorama.selected])).toEqual([null, 'A']);
  });

  test('建物を透かしても、選んだ施設はクリックで閉じられる', async ({ page }) => {
    await open(page);
    await page.click('#btnXray');
    await expect(page.locator('#btnXray')).toHaveAttribute('aria-pressed', 'true');
    // 透かしの対象（高い建物）にある施設：ホテル（tower）・危険物タンク・キャバレー
    for (const f of ['hotel', 'tank', 'cabaret']) {
      expect(await facPoint(page, f), `${f} は選ぶ前は透けて選べない`).toBeNull();
      await page.evaluate(f => window.__diorama.selectFac(f), f);
      const pt = await facPoint(page, f);
      expect(pt, `${f} を選んだら地図上でクリックできる`).not.toBeNull();
      await clickCanvas(page, pt);
      expect(await page.evaluate(() => window.__diorama.selectedFac)).toBe(null);
      await expect(page.locator('#card')).toBeHidden();
    }
  });

  test('透かしていないときは、地図上の施設の建物をクリックで選べる', async ({ page }) => {
    await open(page);
    for (const f of ['hotel', 'school', 'hospital', 'tank']) {
      const pt = await facPoint(page, f);
      expect(pt, f).not.toBeNull();
      await clickCanvas(page, pt);
      expect(await page.evaluate(() => window.__diorama.selectedFac)).toBe(f);
      await expect(page.locator('#status')).toHaveText(`${await page.evaluate(f => FACILITIES[f].name, f)}を表示中`);
      await clickCanvas(page, pt);
      expect(await page.evaluate(() => window.__diorama.selectedFac)).toBe(null);
    }
  });
});

test.describe('動き', () => {
  test('一時停止ボタン', async ({ page }) => {
    await open(page);
    await expect(page.locator('#btnPause')).toHaveText('一時停止');
    await page.click('#btnPause');
    await expect(page.locator('#btnPause')).toHaveText('再生');
    expect(await page.evaluate(() => window.__diorama.paused)).toBe(true);
    await page.click('#btnPause');
    expect(await page.evaluate(() => window.__diorama.paused)).toBe(false);
  });

  test('動きを減らす設定：開いたときに止まり、途中の切り替えにも合わせる', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    expect(await page.evaluate(() => window.__diorama.paused)).toBe(true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(() => page.evaluate(() => window.__diorama.paused)).toBe(false);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => page.evaluate(() => window.__diorama.paused)).toBe(true);
  });

  test('一時停止中は踏切の警報灯も点滅しない', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    const shots = [];
    for (let i = 0; i < 4; i++) { shots.push((await page.locator('#city').screenshot()).toString('base64')); await page.waitForTimeout(220); }
    expect(new Set(shots).size).toBe(1);
  });
});

// zones.js の FACILITIES.matrix（Node 側）
function FACILITIES_MATRIX(f) {
  const ctx = require('vm').createContext({});
  require('vm').runInContext(require('fs').readFileSync(require('path').join(__dirname, '../../js/zones.js'), 'utf8') + ';this.F = FACILITIES', ctx);
  return ctx.F[f].matrix;
}
