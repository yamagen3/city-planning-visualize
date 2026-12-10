// 生まれ選択シム（sim.html）の分岐・盤面・URL の境界値
// ミューテーションテストで生き残った変異（分岐が2回ある話・ch=0・修飾キー・保存した作風など）を潰すために足したテスト
const { test, expect, fileUrl, loadData } = require('./fixtures');

const D = loadData();
const label = k => D.SIM_METERS.find(m => m.key === k).label;

// 分岐が2回ある架空シナリオ。next を省いた選択肢（＝次の章へ）も含む
const TWO = {
  id: '__e2e__', title: '<b>二つの&分かれ道"\'</b>', place: 'テスト市', region: 'テスト', birthYear: 1990, births: ['A', 'C'],
  summary: 's', tone: undefined, meters: { quiet: 50, sun: 50, green: 50, conv: 50, value: 50 },
  grid: [[{ z: 'E', b: 'house' }, { z: 'A', b: 'house', label: '<i>角の家</i>' }, { z: 'A', b: 'house' }], [{ z: 'A', b: 'house' }, { z: 'A', b: 'house' }, { z: 'A', b: 'house', f: 3 }], [{ z: 'A', b: 'house' }, { z: 'A', b: 'house' }, { z: 'A', b: 'house' }]],
  alt: { A: { family: '先頭の生まれ用の差し替え（使われない）', chapters: { c1: { text: '使われない' } } }, C: { chapters: {} } },
  chapters: [
    { id: 'c1', year: 1994, title: '一つめ', text: 't1', law: { note: '注記だけ' }, choices: [{ label: '次の章へ' }, { label: '飛ぶ', next: 'c3' }], delta: { nope: 99, quiet: 5 } },
    { id: 'c2', year: 1995, title: '二つめ', text: 't2', changes: [{ at: [1, 2], b: 'apt' }, { at: [5, 5], b: 'tower' }, { at: [0, 0], b: 'unknownKey' }] },
    { id: 'c3', year: 2000, age: 77, title: '三つめ', text: 't3', law: { can: ['できることだけ'] }, choices: [{ label: '左', next: 'c4' }, { label: '右', next: 'c5' }] },
    { id: 'c4', year: 2010, title: '左の道', text: 't4', next: 'end' },
    { id: 'c5', year: 2010, title: '右の道', text: 't5' },
  ],
  ending: { title: 'おしまい', text: 'e' },
};
async function load(page, hash = '') {
  await page.goto(fileUrl('sim.html', hash));
  await page.evaluate(sc => { SCENARIOS.push(sc); }, TWO);
}
const st = page => page.evaluate(() => ({ step: window.__sim.state.step, choices: window.__sim.state.choices, screen: window.__sim.state.screen, path: window.__sim.path() }));

test('分岐が2回ある話：選び直しは今の分岐より前を残す', async ({ page }) => {
  await load(page);
  await page.evaluate(() => window.__sim.start('__e2e__'));
  // 題名などの文字は HTML として解釈しない
  await expect(page.locator('.sim-when .st')).toHaveText(TWO.title);
  await expect(page.locator('.sim-when .st b')).toHaveCount(0);
  await page.click('[data-choice="0"]'); // next なし → 次の章（c2）
  expect(await st(page)).toMatchObject({ step: 1, choices: [0], path: { path: [0, 1, 2], complete: false } });
  await expect(page.locator('#chTitle')).toHaveText('二つめ');
  await page.click('[data-next]');
  await page.click('[data-choice="1"]');
  expect(await st(page)).toMatchObject({ step: 3, choices: [0, 1], path: { path: [0, 1, 2, 4], complete: true } });
  expect(await page.evaluate(() => location.hash)).toBe('#s=__e2e__&z=A&c=3&ch=0.1');
  // 2つめの分岐で選び直す → 1つめの選択は残る
  await page.click('.sim-timeline [data-step="2"]');
  await page.click('[data-choice="0"]');
  expect(await st(page)).toMatchObject({ step: 3, choices: [0, 0], path: { path: [0, 1, 2, 3], complete: true } });
  // 1つめの分岐で選び直す → それより後の選択は消える
  await page.click('.sim-timeline [data-step="0"]');
  await page.click('[data-choice="1"]');
  expect(await st(page)).toMatchObject({ step: 1, choices: [1], path: { path: [0, 2], complete: false } });
  await expect(page.locator('#chTitle')).toHaveText('三つめ');
  // 未選択の分岐の先へは進めず、結末の点も出ない
  await page.evaluate(() => window.__sim.go(5));
  expect((await st(page)).step).toBe(1);
  await expect(page.locator('.sim-timeline li.open')).toHaveCount(1);
});

test('ハッシュの ch=0 と複数の分岐を復元する', async ({ page }) => {
  await load(page);
  await page.evaluate(() => { location.hash = '#s=__e2e__&z=A&c=2&ch=0'; });
  await expect(page.locator('#chTitle')).toHaveText('三つめ');
  expect((await st(page)).choices).toEqual([0]);
  await page.evaluate(() => { location.hash = '#s=__e2e__&z=A&c=9&ch=0.1'; });
  await expect(page.locator('#chTitle')).toHaveText('おしまい');
  expect(await st(page)).toMatchObject({ step: 4, choices: [0, 1], screen: 'end' });
  // 数でない・負の値は捨てる
  await page.evaluate(() => { location.hash = '#s=__e2e__&z=A&c=9&ch=x.-1.1'; });
  expect((await st(page)).choices).toEqual([1]);
});

test('盤面：建物が替わると階数は既定に戻り、範囲外・未知の建物でも壊れない', async ({ page }) => {
  await load(page, '');
  await page.evaluate(() => window.__sim.start('__e2e__'));
  await page.click('[data-choice="0"]');
  const labels = await page.$$eval('.sim-svg .cell', els => Object.fromEntries(els.map(e => [e.dataset.r + e.dataset.c, e.getAttribute('aria-label')])));
  // 3階の家 → アパート（既定2階）
  expect(labels['12']).toBe(`東：${D.SIM_BUILDINGS.apt.name}・${D.SIM_BUILDINGS.apt.f}階・${D.ZONES.A.name}・この章で変化`);
  // 未知の建物は名前をそのまま出し、階数なし
  expect(labels["00"]).toBe(`北西：unknownKey・${D.ZONES.E.name}・この章で変化`);
  await expect(page.locator('.sim-svg .newtag')).toHaveCount(2);
  // 未知の指標のキーは無視し、既知のキーだけ足す
  await page.click('.sim-timeline [data-step="0"]');
  const m = await page.$$eval('.sim-meters [role=meter]', els => els.map(e => +e.getAttribute('aria-valuenow')));
  expect(m).toEqual(D.SIM_METERS.map(({ key }) => key === 'quiet' ? 55 : 50));
});

test('先頭の生まれでは alt を使わない', async ({ page }) => {
  await load(page);
  await page.evaluate(() => window.__sim.start('__e2e__', 'A'));
  await expect(page.locator('.sim-story .text')).toHaveText('t1');
  await expect(page.locator('.family')).toHaveCount(0);
  await page.evaluate(() => window.__sim.start('__e2e__', 'C'));
  expect(await page.$eval('.cell[data-r="1"][data-c="1"]', e => e.getAttribute('aria-label'))).toContain(D.ZONES.C.name);
});

test('年代の境目：1994 は mid、1995 は new', async ({ page }) => {
  await load(page);
  await page.evaluate(() => window.__sim.start('__e2e__'));
  await expect(page.locator('.sim-stage')).toHaveAttribute('data-era', 'mid');
  await page.click('[data-choice="0"]');
  await expect(page.locator('.sim-stage')).toHaveAttribute('data-era', 'new');
});

test('存在しない話・話のない状態での操作は何もしない', async ({ page }) => {
  await page.goto(fileUrl('sim.html'));
  await page.evaluate(() => { window.__sim.start('nope'); window.__sim.go(3); window.__sim.choose(0); });
  expect(await page.evaluate(() => [window.__sim.state.screen, window.__sim.state.id, location.hash])).toEqual(['start', null, '']);
  await expect(page.locator('.sim-zones')).toBeVisible();
});

test('修飾キーつきの矢印では進まない', async ({ page }) => {
  await page.goto(fileUrl('sim.html', '#s=kyoto&z=J&c=2'));
  for (const k of ['Alt+ArrowRight', 'Control+ArrowRight', 'Meta+ArrowRight', 'Alt+ArrowLeft', 'Control+ArrowLeft']) {
    await page.keyboard.press(k);
    expect(await page.evaluate(() => window.__sim.state.step), k).toBe(2);
  }
  // スタート画面では矢印を無視
  await page.goto(fileUrl('sim.html'));
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => window.__sim.state.screen)).toBe('start');
});

test('選んだ作風は再読み込み後も残り、選択欄に反映される', async ({ page }) => {
  await page.goto(fileUrl('sim.html', '#s=kunitachi&z=A&c=0'));
  await page.selectOption('[data-art]', 'kosei');
  await page.reload();
  await expect(page.locator('[data-art]')).toHaveValue('kosei');
  expect(await page.$eval('.sim-bg', e => e.style.backgroundImage)).toContain('kunitachi.kosei.webp');
  // スタート画面でも共通の作風なら選ばれている
  await page.goto(fileUrl('sim.html'));
  await expect(page.locator('[data-art]')).toHaveValue('kosei');
  await expect(page.locator('[data-art] option[value=auto]')).toHaveText('街に合わせる（おすすめ）');
  expect(await page.$eval('.sim-hero img', i => i.getAttribute('src'))).toContain('.kosei.webp');
  // auto に戻すと街ごとの既定
  await page.selectOption('[data-art]', 'auto');
  expect(await page.evaluate(() => localStorage.getItem('simArt'))).toBe('auto');
  expect(await page.$eval('.sim-hero img', i => i.getAttribute('src'))).toContain(`.${D.SIM_ART.cities[D.SCENARIOS[0].id].def}.webp`);
});

test('選択画面へは履歴を積み、ブラウザの戻るでスタートへ', async ({ page }) => {
  const multi = D.ZONE_ORDER.find(z => D.SCENARIOS.filter(s => s.births.includes(z)).length > 1);
  await page.goto(fileUrl('sim.html'));
  const l0 = await page.evaluate(() => history.length);
  await page.click(`[data-zone="${multi}"]`);
  expect(await page.evaluate(() => history.length)).toBe(l0 + 1);
  await page.goBack();
  await expect(page.locator('.sim-zones')).toBeVisible();
  await page.goForward();
  await expect(page.locator('[data-home]')).toBeVisible();
});


test('年齢の計算・戻るボタン・法の箱の部分表示・凡例の並び・調子の既定', async ({ page }) => {
  await load(page);
  await page.evaluate(() => window.__sim.start('__e2e__'));
  await expect(page.locator('.sim-when .age')).toHaveText('あなたは4歳'); // 1994 - 1990
  await expect(page.locator('.sim-law > .note')).toHaveText('注記だけ');
  await expect(page.locator('.sim-law ul')).toHaveCount(0);
  // 凡例は ZONE_ORDER の順（盤面では E が先に出てくる）
  await expect(page.locator('.sim-legend li')).toHaveText([D.ZONES.A.name, D.ZONES.E.name]);
  await page.click('[data-choice="1"]');
  await expect(page.locator('.sim-when .age')).toHaveText('あなたは77歳'); // age の指定が優先
  await expect(page.locator('.sim-law > .can li')).toHaveText(['○できることだけ']);
  await expect(page.locator('.sim-law > .cannot, .sim-law > .note')).toHaveCount(0);
  // 「← 戻る」ボタン
  await page.click('[data-prev]');
  await expect(page.locator('#chTitle')).toHaveText('一つめ');
  expect((await st(page)).step).toBe(0);
  // 結末の年齢（最後の章 c5 は age なし：2010 - 1990）と、調子の既定（明暗）
  await page.evaluate(() => { location.hash = '#s=__e2e__&z=A&c=9&ch=1.1'; });
  await expect(page.locator('.sim-ending .age')).toHaveText('2010年・20歳');
  await expect(page.locator('.sim-ending .sim-tone')).toHaveText('明暗');
  await expect(page.locator('.sim-ending .sim-tone')).toHaveClass(/tone-mixed/);
  // 結末でも区画のツールチップが出る。ラベルつきの区画は名前と建物名の両方
  await page.focus('.cell[data-r="0"][data-c="1"]');
  await expect(page.locator('.sim-tip b')).toHaveText('<i>角の家</i>');
  await expect(page.locator('.sim-tip span').first()).toHaveText(D.SIM_BUILDINGS.house.name);
  await expect(page.locator('.sim-tip span').nth(1)).toHaveText(`${D.SIM_BUILDINGS.house.f}階建て`);
  // 結末でも作風を変えられる
  await page.selectOption('[data-art]', 'screen');
  await expect(page.locator('#chTitle')).toHaveText('おしまい');
});

test('ツールチップ：フォーカスでは区画の中心の右下、区画を移ると前の強調は消える', async ({ page }) => {
  await page.goto(fileUrl('sim.html', '#s=kosugi&z=E&c=0'));
  const st = await page.locator('.sim-stage').boundingBox();
  for (const [r, c] of [[1, 1], [2, 2], [0, 0]]) {
    await page.focus(`.cell[data-r="${r}"][data-c="${c}"]`);
    const t = await page.locator(`.cell[data-r="${r}"][data-c="${c}"] .tile`).boundingBox();
    const tip = await page.locator('.sim-tip').boundingBox();
    const ex = Math.max(4, Math.min(st.width - tip.width - 4, t.x + t.width / 2 - st.x + 12));
    const ey = Math.max(4, Math.min(st.height - tip.height - 4, t.y + t.height / 2 - st.y + 12));
    expect(tip.x - st.x).toBeCloseTo(ex, 0);
    expect(tip.y - st.y).toBeCloseTo(ey, 0);
    await expect(page.locator('.cell.hov')).toHaveCount(1);
    await expect(page.locator('.bld.hov')).toHaveCount(1);
    await expect(page.locator(`.cell.hov[data-r="${r}"][data-c="${c}"]`)).toHaveCount(1);
  }
  // 空き地など階数のない区画は「N階建て」を出さない
  const g = await page.evaluate(() => SCENARIOS.find(s => s.id === 'kosugi').grid);
  const flat = g.flatMap((row, r) => row.map((cell, c) => ({ r, c, cell })));
  const noFloor = flat.find(({ cell }) => ['farm', 'park', 'vacant', 'water', 'rail', 'road'].includes(D.SIM_BUILDINGS[cell.b].kind));
  if (noFloor) {
    await page.focus(`.cell[data-r="${noFloor.r}"][data-c="${noFloor.c}"]`);
    await expect(page.locator('.sim-tip')).not.toContainText('階建て');
  }
});

test('タッチ（pointerdown）でもツールチップが出て、視差は動かない', async ({ page }) => {
  await page.goto(fileUrl('sim.html', '#s=kosugi&z=E&c=0'));
  const t = await page.locator('.cell[data-r="1"][data-c="1"] .tile').boundingBox();
  await page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    for (const type of ['pointerdown', 'pointermove']) el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerType: 'touch' }));
  }, [t.x + t.width / 2, t.y + t.height / 2]);
  await expect(page.locator('.sim-tip')).toBeVisible();
  expect(await page.$eval('.sim-stage', e => e.style.getPropertyValue('--px'))).toBe('');
  // タッチで舞台から出てもツールチップは残す（マウスのときだけ消す）
  await page.$eval('.sim-stage', e => e.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'touch' })));
  await expect(page.locator('.sim-tip')).toBeVisible();
  expect(await page.$eval('.sim-stage', e => e.style.getPropertyValue('--py'))).toBe('0');
});

test('話のない地域は「準備中」で押せない', async ({ page }) => {
  await page.goto(fileUrl('sim.html'));
  await page.evaluate(() => { for (let i = SCENARIOS.length - 1; i >= 0; i--) if (SCENARIOS[i].births.includes('H')) SCENARIOS.splice(i, 1); });
  await page.click('[data-zone="M"]'); // 再描画させる
  await expect(page.locator('[data-zone="H"]')).toBeDisabled();
  await expect(page.locator('[data-zone="H"]')).toHaveAttribute('title', 'この地域の物語は準備中です');
  await expect(page.locator('[data-zone="H"] small')).toHaveText('準備中');
  await expect(page.locator('[data-zone="M"]')).not.toHaveAttribute('title', /準備中/);
  await expect(page.locator('[data-zone].on')).toHaveCount(1);
  await expect(page.locator('.sim-warn')).toHaveCount(0);
});
