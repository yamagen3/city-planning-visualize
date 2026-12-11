// 生まれ選択シム（sim.html）の表示の細部：色・指標のバー・法の説明・年表・結末・履歴・ツールチップの位置
// ミューテーションテストで「表示が壊れても気づけない」部分を見つけて足したテスト
const { test, expect, fileUrl, loadData } = require('./fixtures');

const D = loadData();
const SC = Object.fromEntries(D.SCENARIOS.map(s => [s.id, s]));
// js/sim.js の mix と同じ計算（色を base へ t だけ寄せる）。期待値の計算用
function mix(hex, t, base = '#ffffff') {
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const a = p(hex), b = p(base);
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
const label = k => D.SIM_METERS.find(m => m.key === k).label;

test('区画の色は地域の色を白へ45%寄せたもの、縁は70%', async ({ page }) => {
  const sc = SC.kunitachi;
  await page.goto(fileUrl('sim.html', '#s=kunitachi&z=A&c=0'));
  const tiles = await page.$$eval('.sim-svg .cell', els => els.map(e => [+e.dataset.r * 3 + +e.dataset.c, e.querySelector('.tile').getAttribute('fill'), e.querySelector('.tile').getAttribute('stroke')]).sort((a, b) => a[0] - b[0]).map(x => x.slice(1)));
  const zs = sc.grid.flat().map(c => c.z); zs[4] = 'A';
  expect(tiles).toEqual(zs.map(z => [mix(D.ZONES[z].color, .45), mix(D.ZONES[z].color, .7)]));
  // 描く順は奥（北西）から手前（南東）
  const order = await page.$$eval('.sim-svg .cell', els => els.map(e => `${e.dataset.r}${e.dataset.c}`));
  expect(order).toEqual(['00', '10', '01', '20', '11', '02', '21', '12', '22']);
  // 凡例：この地図にある地域を ZONE_ORDER の順に
  const legend = await page.$$eval('.sim-legend li', els => els.map(e => e.textContent));
  expect(legend).toEqual(D.ZONE_ORDER.filter(z => zs.includes(z)).map(z => D.ZONES[z].name));
  const sw = await page.$$eval('.sim-legend i', els => els.map(e => e.style.getPropertyValue('--zc')));
  expect(sw).toEqual(D.ZONE_ORDER.filter(z => zs.includes(z)).map(z => D.ZONES[z].color));
  // 生まれの帯の色
  expect(await page.$eval('.sim-maphead .sim-born', e => e.style.getPropertyValue('--zc'))).toBe(D.ZONES.A.color);
});

test('mix は 0 で元の色、1 で base、shade は黒へ寄せる', async ({ page }) => {
  // 東面（shade .32）と南面（shade .1）の色が建物の色から計算どおり
  await page.goto(fileUrl('sim.html', '#s=kosugi&z=E&c=0'));
  const fills = await page.$$eval('.sim-svg .bld polygon', els => els.map(e => e.getAttribute('fill')));
  expect(fills).toContain(mix('#efe6d6', .32, '#000000'));
  expect(fills).toContain(mix('#efe6d6', .1, '#000000'));
  expect(fills).toContain(mix('#efe6d6', .25));
  expect(mix('#123456', 0)).toBe('#123456');
  expect(mix('#123456', 1)).toBe('#ffffff');
});

test('指標のバーの幅・増減の色、比較のバー', async ({ page }) => {
  const sc = SC.kosugi;
  await page.goto(fileUrl('sim.html', '#s=kosugi&z=E&c=1'));
  const rows = await page.$$eval('.sim-meters li', els => els.map(e => ({ w: e.querySelector('.bar i').style.width, b: e.querySelector('.val b') ? [e.querySelector('.val b').className, e.querySelector('.val b').textContent] : null, now: +e.querySelector('[role=meter]').getAttribute('aria-valuenow'), min: e.querySelector('[role=meter]').getAttribute('aria-valuemin'), max: e.querySelector('[role=meter]').getAttribute('aria-valuemax') })));
  for (const r of rows) {
    expect(r.w).toBe(`${r.now}%`);
    expect([r.min, r.max]).toEqual(['0', '100']);
    if (r.b) expect(r.b[0]).toBe(r.b[1].startsWith('+') ? 'up' : 'down');
  }
  const d1 = sc.chapters[1].delta || {};
  expect(rows.filter(r => r.b).length).toBe(Object.values(d1).filter(Boolean).length);
  await page.evaluate(() => window.__sim.go(99));
  const cmp = await page.$$eval('.compare li', els => els.map(e => ({ before: e.querySelector('.bar.before').title, after: e.querySelector('.bars .bar:not(.before)').title, wb: e.querySelector('.bar.before i').style.width, wa: e.querySelector('.bars .bar:not(.before) i').style.width, cls: e.querySelector('.val b') ? e.querySelector('.val b').className : '' })));
  for (const c of cmp) {
    const a = +c.before.replace('はじめ ', ''), b = +c.after.replace('おわり ', '');
    expect(c.wb).toBe(`${a}%`); expect(c.wa).toBe(`${b}%`);
    expect(c.cls).toBe(b > a ? 'up' : b < a ? 'down' : '');
  }
  await expect(page.locator('.sim-key')).toHaveText('はじめ おわり');
});

test('法の説明：できる／できない／注記と、章で変わった地域のルール', async ({ page }) => {
  // 章の changes に地域の変更がある章を探す
  let found = null;
  for (const sc of D.SCENARIOS) sc.chapters.forEach((ch, i) => { if (!found && ch.law && (ch.changes || []).some(c => c.z) && i < sc.chapters.length) found = { sc, ch, i }; });
  const { sc, ch, i } = found;
  await page.goto(fileUrl('sim.html', `#s=${sc.id}&z=${sc.births[0]}&c=${i}`));
  const law = ch.law;
  await expect(page.locator('.sim-law > .can li')).toHaveText((law.can || []).map(t => '○' + t));
  await expect(page.locator('.sim-law > .cannot li')).toHaveText((law.cannot || []).map(t => '×' + t));
  if (law.note) await expect(page.locator('.sim-law > .note')).toHaveText(law.note);
  const zs = [...new Set(ch.changes.filter(c => c.z).map(c => c.z))];
  await expect(page.locator('.zref summary')).toHaveText(zs.map(z => `${D.ZONES[z].name}のおもなルール`));
  const first = page.locator('.zref').first();
  await first.locator('summary').click();
  await expect(first.locator('.can li')).toHaveText(D.ZONES[zs[0]].ok.slice(0, 3).map(t => '○' + t));
  await expect(first.locator('.cannot li')).toHaveText(D.ZONES[zs[0]].ng.slice(0, 3).map(t => '×' + t));
  await expect(page.locator('.sim-law b[aria-label=できる]').first()).toBeVisible();
  // 法の記述もなく地域も変わらない章では箱を出さない
  let none = null;
  for (const s of D.SCENARIOS) s.chapters.forEach((c, k) => { if (!none && !c.law && !(c.changes || []).some(x => x.z)) none = [s, k]; });
  if (none) { await page.goto(fileUrl('sim.html', `#s=${none[0].id}&z=${none[0].births[0]}&c=${none[1]}`)); await expect(page.locator('.sim-law')).toHaveCount(0); }
});

test('年表：年と題名の読み上げ、結末の印', async ({ page }) => {
  const sc = SC.nerima;
  await page.goto(fileUrl('sim.html', '#s=nerima&z=A&c=2'));
  const btns = await page.$$eval('.sim-timeline button', els => els.map(e => [e.getAttribute('aria-label'), e.className, e.textContent]));
  expect(btns).toEqual([...sc.chapters.map((ch, s) => [`${ch.year}年 ${ch.title}`, s === 2 ? 'on' : s < 2 ? 'done' : '', String(ch.year)]), ['結末', '', '結末']]);
  await page.evaluate(() => window.__sim.go(99));
  await expect(page.locator('.sim-timeline [aria-current=step]')).toHaveText('結末');
  await expect(page.locator('.sim-timeline [data-step]:not(.done)')).toHaveCount(1);
});

test('結末：学び・参考にした出来事・参考資料・ポスターの説明', async ({ page }) => {
  const sc = SC.kunitachi;
  await page.goto(fileUrl('sim.html', `#s=kunitachi&z=A&c=${sc.chapters.length}`));
  await expect(page.locator('.sim-ending .lesson')).toHaveText('学び' + sc.ending.lesson);
  await expect(page.locator('.sim-ending .ib')).toHaveText('参考にした出来事：' + sc.inspiredBy);
  await expect(page.locator('.sim-ending > .text')).toHaveText(sc.ending.text);
  const links = await page.$$eval('.sim-refs a', els => els.map(a => [a.textContent, a.getAttribute('href'), a.target, a.rel]));
  expect(links).toEqual(sc.refs.map(r => [r.label, r.url, '_blank', 'noopener']));
  const def = D.SIM_ART.cities.kunitachi.def;
  expect(await page.$eval('.sim-poster img', i => i.alt)).toBe(`「${sc.title}」の記念ポスター（${D.SIM_ART.names[def]}のイラスト）`);
  await expect(page.locator('.sim-ending .sim-tone')).toHaveText({ good: '発展', bad: '混乱', mixed: '明暗' }[sc.tone]);
  await expect(page.locator('.sim-ending .sim-tone')).toHaveClass(new RegExp(`tone-${sc.tone}`));
  // 家族の紹介は最初の章だけ
  await page.goto(fileUrl('sim.html', '#s=kunitachi&z=A&c=1'));
  await expect(page.locator('.family')).toHaveCount(0);
});

test('選択画面：要約・参考・ポスター、選び直すとスタートへ', async ({ page }) => {
  const multi = D.ZONE_ORDER.find(z => D.SCENARIOS.filter(s => s.births.includes(z)).length > 1);
  const list = D.SCENARIOS.filter(s => s.births.includes(multi));
  await page.goto(fileUrl('sim.html', `#z=${multi}`));
  await expect(page.locator('.sim-slist .sm')).toHaveText(list.map(s => s.summary));
  await expect(page.locator('.sim-slist .ib')).toHaveText(list.filter(s => s.inspiredBy).map(s => '参考：' + s.inspiredBy));
  const srcs = await page.$$eval('.sim-slist .po img', els => els.map(i => i.getAttribute('src')));
  expect(srcs).toEqual(list.map(s => `img/sim/poster-s/${s.id}.${D.SIM_ART.cities[s.id].def}.webp`));
  await expect(page.locator('.sim-born')).toHaveText(`生まれ：${D.ZONES[multi].name}`);
  // スタート画面のカード
  await page.goto(fileUrl('sim.html'));
  const sc = D.SCENARIOS[0];
  const card = page.locator(`.sim-slist [data-start="${sc.id}"]`);
  expect(await card.locator('.th img').getAttribute('src')).toBe(`img/sim/thumb/${sc.id}.${D.SIM_ART.cities[sc.id].def}.webp`);
  expect(await card.locator('.zs i').evaluateAll(els => els.map(e => e.title))).toEqual(sc.births.map(z => D.ZONES[z].name));
  await expect(card.locator('.sim-tone')).toHaveText({ good: '発展', bad: '混乱', mixed: '明暗' }[sc.tone]);
  const strip = await page.$$eval('.sim-hero img', els => els.slice(0, 3).map(i => i.getAttribute('src')));
  expect(strip).toEqual(D.SCENARIOS.slice(0, 3).map(s => `img/sim/poster-s/${s.id}.${D.SIM_ART.cities[s.id].def}.webp`));
});

test('地方のない話は「その他」にまとめる', async ({ page }) => {
  await page.goto(fileUrl('sim.html'));
  await page.evaluate(() => { SCENARIOS.push({ id: '__e2e__', title: '地方なし', place: 'どこか', births: ['A'], tone: 'good', grid: SCENARIOS[0].grid, meters: SCENARIOS[0].meters, chapters: SCENARIOS[0].chapters, ending: { title: 'x' } }); window.__sim.state.info = null; });
  await page.click('[data-zone="M"]'); // 再描画
  const regions = await page.$$eval('.sim-region', els => els.map(e => e.textContent));
  expect(regions[regions.length - 1]).toBe('その他');
  await expect(page.locator('.sim-region').last().locator('+ ul [data-start]')).toHaveCount(1);
  await expect(page.locator('[data-zone="A"] small')).toHaveText(`${D.SCENARIOS.filter(s => s.births.includes('A')).length + 1}話`);
});

test('画面の移動で履歴を積み、章の移動では積まない', async ({ page }) => {
  await page.goto(fileUrl('sim.html'));
  const len = () => page.evaluate(() => history.length);
  const l0 = await len();
  await page.click('.sim-slist [data-start="kyoto"]');
  expect(await len()).toBe(l0 + 1);
  await page.click('[data-next]'); await page.click('[data-next]');
  expect(await len()).toBe(l0 + 1);
  await page.evaluate(() => window.__sim.go(99));
  await page.click('[data-home]');
  expect(await len()).toBe(l0 + 2);
  expect(await page.evaluate(() => location.hash)).toBe('');
});

test('マウスを動かすとツールチップがカーソルの右下、背景が少し動く', async ({ page }) => {
  await page.goto(fileUrl('sim.html', '#s=kosugi&z=E&c=0'));
  const tile = await page.locator('.cell[data-r="2"][data-c="0"] .tile').boundingBox();
  const stage = await page.locator('.sim-stage').boundingBox();
  const x = tile.x + tile.width / 2, y = tile.y + tile.height / 2;
  await page.mouse.move(x, y);
  const tip = await page.locator('.sim-tip').boundingBox();
  expect(tip.x).toBeCloseTo(Math.min(stage.x + stage.width - tip.width - 4, x + 12), 0);
  expect(tip.y).toBeCloseTo(Math.min(stage.y + stage.height - tip.height - 4, y + 12), 0);
  const px = await page.$eval('.sim-stage', e => [e.style.getPropertyValue('--px'), e.style.getPropertyValue('--py')]);
  expect(+px[0]).toBeCloseTo((x - stage.x) / stage.width * 2 - 1, 2);
  expect(+px[1]).toBeCloseTo((y - stage.y) / stage.height * 2 - 1, 2);
  // 階数のある建物は「N階建て」
  const g = SC.kosugi.grid[2][0], b = D.SIM_BUILDINGS[g.b];
  if (['house', 'low', 'mid', 'tower', 'shop', 'big', 'factory', 'warehouse', 'temple'].includes(b.kind)) await expect(page.locator('.sim-tip span').first()).toContainText(`${g.f != null ? g.f : b.f}階建て`);
  // 舞台から出ると消え、視差も戻る
  await page.mouse.move(5, 5);
  await expect(page.locator('.sim-tip')).toBeHidden();
  expect(await page.$eval('.sim-stage', e => e.style.getPropertyValue('--px'))).toBe('0');
});

test('動きを減らす設定では視差を止める', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(fileUrl('sim.html', '#s=kosugi&z=E&c=0'));
  const t = await page.locator('.cell[data-r="1"][data-c="1"] .tile').boundingBox();
  await page.mouse.move(t.x + 5, t.y + 5);
  expect(await page.$eval('.sim-stage', e => e.style.getPropertyValue('--px'))).toBe('');
});

test('影は高さに比例して東へ伸び、2.4区画で頭打ち', async ({ page }) => {
  await page.goto(fileUrl('sim.html'));
  await page.evaluate(() => {
    const g = [[{ z: 'E', b: 'vacant' }, { z: 'E', b: 'vacant' }, { z: 'E', b: 'vacant' }], [{ z: 'E', b: 'tower', f: 60 }, { z: 'E', b: 'vacant' }, { z: 'E', b: 'vacant' }], [{ z: 'E', b: 'vacant' }, { z: 'E', b: 'apt', f: 1 }, { z: 'E', b: 'vacant' }]];
    SCENARIOS.push({ id: '__e2e__', title: 't', place: 'p', births: ['E'], tone: 'good', grid: g, meters: SCENARIOS[0].meters, chapters: [{ id: 'c1', year: 2000, title: 'x', text: 'y' }], ending: { title: 'e' } });
    window.__sim.start('__e2e__');
  });
  const polys = await page.$$eval('.shadows polygon', els => els.map(e => e.getAttribute('points').split(' ').map(p => p.split(',').map(Number))));
  expect(polys).toHaveLength(2);
  // 区画座標→画面座標: x' = (x - y) * 60, y' = (x + y) * 30。東へ d 伸びると x' が 60d、y' が 30d 増える
  const ext = pts => (pts[1][0] - pts[0][0]) / 60; // 上辺の長さ（区画単位）
  const tower = polys.find(p => Math.abs(ext(p) - (0.36 + 2.4)) < 0.01);
  expect(tower, 'タワーの影は 0.36 + 2.4 区画').toBeTruthy();
  const low = polys.find(p => p !== tower);
  expect(ext(low)).toBeCloseTo(0.6 + 8 / 67, 2);
  // 階数ラベル
  await expect(page.locator('.flabel text')).toHaveText(['60F', '1F']);
  await expect(page.locator('.flabel.sm')).toHaveCount(1);
  await expect(page.locator('.homepin')).toHaveCount(1);
});
