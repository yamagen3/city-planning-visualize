// 生まれ選択シミュレーション（sim.html）の E2E テスト
// 期待値は Node 側で data（scenarios.js）から独立に計算し、画面の表示と突き合わせる
const { test, expect, fileUrl, loadData } = require('./fixtures');

const D = loadData();
const SC = Object.fromEntries(D.SCENARIOS.map(s => [s.id, s]));
const scenariosFor = z => D.SCENARIOS.filter(s => (s.births || []).includes(z));
const clamp = v => Math.max(0, Math.min(100, v));
// 分岐なしの話の、章 step までの指標（はじめの値に各章の増減を足し、0〜100に収める）
function meters(sc, step) {
  const m = {};
  for (const { key } of D.SIM_METERS) m[key] = clamp(+(sc.meters[key]) || 0);
  for (let s = 0; s <= step; s++) for (const [k, v] of Object.entries(sc.chapters[s].delta || {})) if (k in m) m[k] = clamp(m[k] + v);
  return m;
}
// 章 step までの盤面（変化を順に当てる）
function grid(sc, zone, step) {
  const g = sc.grid.map(r => r.map(c => ({ ...c })));
  const alt = zone !== sc.births[0] && sc.alt && sc.alt[zone] || {};
  g[1][1].z = alt.homeZone || zone;
  for (let s = 0; s <= step; s++) {
    const ch = sc.chapters[s], o = (alt.chapters || {})[ch.id] || {};
    for (const x of (o.changes || ch.changes || [])) {
      const cell = g[x.at[0]][x.at[1]];
      if (x.b && x.b !== cell.b && x.f == null) delete cell.f;
      for (const k of ['z', 'b', 'f', 'label']) if (x[k] !== undefined) cell[k] = x[k];
    }
  }
  return g;
}
const DIRS = [['北西', '北', '北東'], ['西', '中央', '東'], ['南西', '南', '南東']];

// テスト用の分岐つき架空シナリオを足す（実データには分岐がまだないため）
const BRANCH = {
  id: '__e2e__', title: '分岐テスト', place: 'テスト市', region: 'テスト', birthYear: 2000, tone: 'mixed', births: ['A', 'C'],
  summary: 's', family: '家族の紹介', meters: { quiet: 50, sun: 98, green: 3, conv: 50, value: 50 },
  grid: [[{ z: 'A', b: 'house' }, { z: 'A', b: 'house' }, { z: 'A', b: 'park' }], [{ z: 'A', b: 'house' }, { z: 'A', b: 'house' }, { z: 'C', b: 'mid', f: 5 }], [{ z: 'A', b: 'farm' }, { z: 'A', b: 'house' }, { z: 'C', b: 'vacant' }]],
  alt: { C: { family: '別の家族', homeZone: 'C', chapters: { c1: { text: 'C用の本文' } } } },
  chapters: [
    { id: 'c1', year: 2000, title: 'はじまり', text: '本文1', delta: { sun: 10, green: -10 } },
    { id: 'c2', year: 2010, title: '分かれ道', text: '本文2', choices: [{ label: '再開発する', next: 'r1' }, { label: 'そのまま', next: 'k1' }, { label: 'すぐ終わる', next: 'end' }] },
    { id: 'r1', year: 2020, title: '再開発', text: 'r', delta: { quiet: -30 }, changes: [{ at: [0, 2], b: 'tower', f: 30, z: 'E' }], next: 'r2' },
    { id: 'r2', year: 2030, title: '再開発のあと', text: 'r2', next: 'end' },
    { id: 'k1', year: 2020, title: '静かなまま', text: 'k', delta: { quiet: 70 }, changes: [{ at: [2, 2], b: 'house' }] },
  ],
  ending: { title: '結末テスト', text: 'おわり', lesson: '学び' },
};
async function addBranch(page) {
  await page.evaluate(sc => { SCENARIOS.push(sc); }, BRANCH);
}

async function readMeters(page) {
  return page.$$eval('.sim-meters:not(.compare) .bar[role=meter]', els => Object.fromEntries(els.map(e => [e.getAttribute('aria-label'), +e.getAttribute('aria-valuenow')])));
}
const meterByLabel = m => Object.fromEntries(D.SIM_METERS.map(({ key, label }) => [label, m[key]]));
async function cellLabels(page) {
  return page.$$eval('.sim-svg .cell', els => els.map(e => [+e.dataset.r, +e.dataset.c, e.getAttribute('aria-label')]));
}

test.describe('スタート画面', () => {
  test('地域ボタンの話数・準備中・工業専用地域 @mobile', async ({ page }) => {
    await page.goto(fileUrl('sim.html'));
    for (const z of D.ZONE_ORDER) {
      const b = page.locator(`[data-zone="${z}"]`);
      const n = scenariosFor(z).length;
      await expect(b.locator('small')).toHaveText(n ? `${n}話` : z === 'M' ? '？' : '準備中');
      if (!n && z !== 'M') await expect(b).toBeDisabled(); else await expect(b).toBeEnabled();
    }
    await page.click('[data-zone="M"]');
    await expect(page.locator('.sim-mnote h3')).toHaveText('工業専用地域には生まれられません');
    await expect(page.locator('[data-zone="M"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('[data-zone="M"]')).toBeFocused();
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test('シナリオ一覧は全話を地方ごとにまとめる', async ({ page }) => {
    await page.goto(fileUrl('sim.html'));
    await expect(page.locator('.sim-slist [data-start]')).toHaveCount(D.SCENARIOS.length);
    const regions = await page.$$eval('.sim-region', els => els.map(e => e.textContent));
    expect(new Set(regions).size).toBe(regions.length);
    expect(regions.slice().sort((a, b) => D.SIM_REGIONS.indexOf(a) - D.SIM_REGIONS.indexOf(b))).toEqual(regions);
    for (const s of D.SCENARIOS) {
      const card = page.locator(`.sim-slist [data-start="${s.id}"]`);
      await expect(card.locator('.t')).toHaveText(s.title);
      await expect(card.locator('.pl')).toHaveText(s.place);
      await expect(card.locator('.zs')).toHaveText(s.births.map(z => D.ZONES[z].short).join('・'));
      const reg = await card.evaluate(e => e.closest('.sim-slist').previousElementSibling.textContent);
      expect(reg).toBe(s.region);
    }
    // ポスターの帯は同じ並びを2回（ループ用）。画像は全部読み込める
    await expect(page.locator('.sim-hero img')).toHaveCount(D.SCENARIOS.length * 2);
  });

  test('話が1つの地域は直接はじまり、複数なら選択画面へ', async ({ page }) => {
    await page.goto(fileUrl('sim.html'));
    const single = D.ZONE_ORDER.find(z => scenariosFor(z).length === 1);
    const multi = D.ZONE_ORDER.find(z => scenariosFor(z).length > 1);
    await page.click(`[data-zone="${single}"]`);
    const sc = scenariosFor(single)[0];
    await expect(page.locator('#chTitle')).toHaveText(sc.chapters[0].title);
    await expect(page.locator('.sim-born')).toContainText(D.ZONES[single].name);
    await page.goBack();
    await expect(page.locator('[data-zone]').first()).toBeVisible();
    await page.click(`[data-zone="${multi}"]`);
    expect(await page.evaluate(() => location.hash)).toBe(`#z=${multi}`);
    await expect(page.locator('h2')).toBeFocused();
    const ids = await page.$$eval('[data-start]', els => els.map(e => e.dataset.start));
    expect(ids).toEqual(scenariosFor(multi).map(s => s.id));
    for (const s of scenariosFor(multi)) await expect(page.locator(`[data-start="${s.id}"] .pl`)).toHaveText(`${s.place}｜${s.birthYear}年生まれ`);
    // 2番目の生まれの地域で選んだら、その地域で始まる
    const sc2 = scenariosFor(multi).find(s => s.births[0] !== multi) || scenariosFor(multi)[0];
    await page.click(`[data-start="${sc2.id}"]`);
    expect(await page.evaluate(() => [window.__sim.state.id, window.__sim.state.zone])).toEqual([sc2.id, multi]);
    await page.goBack();
    await page.click('[data-home]');
    await expect(page.locator('.sim-zones')).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe('');
  });
});

test.describe('物語を進める', () => {
  for (const id of ['kunitachi', 'kosugi', 'kyoto', 'naha']) {
    test(`${id}: 章ごとの年・年齢・指標・盤面が data どおり`, async ({ page }) => {
      const sc = SC[id], zone = sc.births[0];
      await page.goto(fileUrl('sim.html'));
      await page.click(`.sim-slist [data-start="${id}"]`);
      await expect(page.locator('[data-prev]')).toBeDisabled();
      await expect(page.locator('.family')).toHaveText(sc.family);
      for (let s = 0; s < sc.chapters.length; s++) {
        const ch = sc.chapters[s];
        await expect(page.locator('#chTitle')).toHaveText(ch.title);
        await expect(page.locator('.sim-when .yr')).toHaveText(`${ch.year}年`);
        await expect(page.locator('.sim-when .age')).toHaveText(`あなたは${ch.age != null ? ch.age : ch.year - sc.birthYear}歳`);
        expect(await page.evaluate(() => location.hash)).toBe(`#s=${id}&z=${zone}&c=${s}`);
        expect(await readMeters(page)).toEqual(meterByLabel(meters(sc, s)));
        // 増減の表示（前の章との差）
        const prev = s ? meters(sc, s - 1) : meters({ ...sc, chapters: [{}] }, 0);
        const diffs = await page.$$eval('.sim-meters .val', els => els.map(e => (e.querySelector('b') || { textContent: '' }).textContent));
        expect(diffs).toEqual(D.SIM_METERS.map(({ key }) => { const d = meters(sc, s)[key] - prev[key]; return d ? `${d > 0 ? '+' : '−'}${Math.abs(d)}` : ''; }));
        // 盤面：各区画の名前・地域・階数・変化
        const g = grid(sc, zone, s), changed = new Set((ch.changes || []).map(x => x.at.join(',')));
        const labels = await cellLabels(page);
        expect(labels).toHaveLength(9);
        for (const [r, c, label] of labels) {
          const cell = g[r][c], b = D.SIM_BUILDINGS[cell.b];
          const f = cell.f != null ? cell.f : (b.f || 0);
          const isB = ['house', 'low', 'mid', 'tower', 'shop', 'big', 'factory', 'warehouse', 'temple'].includes(b.kind);
          const name = cell.label ? `${cell.label}（${b.name}）` : b.name;
          expect(label).toBe(`${DIRS[r][c]}：${name}${isB && f ? `・${f}階` : ''}・${D.ZONES[cell.z].name}${changed.has(r + ',' + c) ? '・この章で変化' : ''}`);
        }
        await expect(page.locator('.sim-svg .newtag')).toHaveCount(changed.size);
        await expect(page.locator('#simLive')).toHaveText(`${ch.year}年、あなたは${ch.age != null ? ch.age : ch.year - sc.birthYear}歳。${ch.title}。${changed.size ? `${changed.size}区画が変化しました。` : ''}`);
        await expect(page.locator('[data-next]')).toHaveText(s === sc.chapters.length - 1 ? '結末へ →' : '次へ →');
        await expect(page.locator('.sim-timeline [aria-current=step]')).toHaveAttribute('data-step', String(s));
        await expect(page.locator('.sim-timeline .done')).toHaveCount(s);
        await page.click('[data-next]');
      }
      // 結末
      await expect(page.locator('#chTitle')).toHaveText(sc.ending.title);
      await expect(page.locator('#simLive')).toHaveText(`結末：${sc.ending.title}`);
      expect(await page.evaluate(() => location.hash)).toBe(`#s=${id}&z=${zone}&c=${sc.chapters.length}`);
      const first = meters({ ...sc, chapters: [{}] }, 0), last = meters(sc, sc.chapters.length - 1);
      const vals = await page.$$eval('.compare .val', els => els.map(e => e.textContent));
      expect(vals).toEqual(D.SIM_METERS.map(({ key }) => { const d = last[key] - first[key]; return `${first[key]}→${last[key]}${d ? `${d > 0 ? '+' : '−'}${Math.abs(d)}` : ''}`; }));
      const lastCh = sc.chapters[sc.chapters.length - 1];
      await expect(page.locator('.sim-ending .age')).toHaveText(`${lastCh.year}年・${lastCh.age != null ? lastCh.age : lastCh.year - sc.birthYear}歳`);
      await expect(page.locator('.sim-refs a')).toHaveCount((sc.refs || []).length);
      await expect(page.locator('.sim-timeline .done')).toHaveCount(sc.chapters.length);
      await expect(page.locator('.sim-stage')).toHaveClass(/dusk/);
      // 「戻る」で最後の章、「もう一度」で最初の章
      await page.click('[data-prev]');
      await expect(page.locator('#chTitle')).toHaveText(lastCh.title);
      await page.click('.sim-timeline [data-step="' + sc.chapters.length + '"]');
      await page.click('[data-again]');
      await expect(page.locator('#chTitle')).toHaveText(sc.chapters[0].title);
      expect(await page.evaluate(() => location.hash)).toBe(`#s=${id}&z=${zone}&c=0`);
    });
  }

  test('2番目の生まれでは本文と自宅の地域を差し替える', async ({ page }) => {
    const sc = D.SCENARIOS.find(s => s.alt && Object.values(s.alt).some(a => a.chapters && a.chapters.c1 && a.chapters.c1.text));
    const z = Object.keys(sc.alt).find(k => sc.alt[k].chapters.c1.text);
    await page.goto(fileUrl('sim.html', `#s=${sc.id}&z=${z}&c=0`));
    await expect(page.locator('.sim-story .text')).toHaveText(sc.alt[z].chapters.c1.text);
    await expect(page.locator('.sim-born')).toContainText(D.ZONES[z].name);
    const home = (await cellLabels(page)).find(([r, c]) => r === 1 && c === 1)[2];
    expect(home).toContain(D.ZONES[sc.alt[z].homeZone || z].name);
    if (sc.alt[z].family) await expect(page.locator('.family')).toHaveText(sc.alt[z].family);
  });

  test('キーボードの ← → で進み、結末では → が効かない', async ({ page }) => {
    const sc = SC.kunitachi;
    await page.goto(fileUrl('sim.html', '#s=kunitachi&z=A&c=0'));
    await page.keyboard.press('ArrowLeft');
    expect(await page.evaluate(() => window.__sim.state.step)).toBe(0);
    for (let i = 1; i <= sc.chapters.length; i++) { await page.keyboard.press('ArrowRight'); expect(await page.evaluate(() => window.__sim.state.step)).toBe(i); }
    await expect(page.locator('#chTitle')).toHaveText(sc.ending.title);
    await page.keyboard.press('ArrowRight');
    expect(await page.evaluate(() => [window.__sim.state.step, window.__sim.state.screen])).toEqual([sc.chapters.length, 'end']);
    await page.keyboard.press('ArrowLeft');
    expect(await page.evaluate(() => window.__sim.state.screen)).toBe('play');
    // 修飾キーつきや入力欄の中では反応しない
    await page.keyboard.press('Shift+ArrowLeft');
    expect(await page.evaluate(() => window.__sim.state.step)).toBe(sc.chapters.length - 1);
    await page.focus('[data-art]');
    await page.keyboard.press('ArrowLeft');
    expect(await page.evaluate(() => window.__sim.state.step)).toBe(sc.chapters.length - 1);
  });

  test('年表のボタンで章を飛び、ブラウザの戻るで前の画面へ', async ({ page }) => {
    await page.goto(fileUrl('sim.html'));
    await page.click('.sim-slist [data-start="kyoto"]');
    await page.click('.sim-timeline [data-step="4"]');
    await expect(page.locator('#chTitle')).toHaveText(SC.kyoto.chapters[4].title);
    await page.click('.sim-timeline [data-step="2"]');
    await expect(page.locator('#chTitle')).toHaveText(SC.kyoto.chapters[2].title);
    // 章の移動は履歴を積まない（replace）。戻るでスタート画面
    await page.goBack();
    await expect(page.locator('.sim-zones')).toBeVisible();
    await page.goForward();
    await expect(page.locator('#chTitle')).toHaveText(SC.kyoto.chapters[2].title);
  });

  test('URL ハッシュから復元し、不正な値は丸める', async ({ page }) => {
    const n = SC.tama.chapters.length;
    await page.goto(fileUrl('sim.html', '#s=tama&z=D&c=3'));
    await expect(page.locator('#chTitle')).toHaveText(SC.tama.chapters[3].title);
    expect(await page.evaluate(() => window.__sim.state.zone)).toBe('D');
    await page.goto(fileUrl('sim.html', '#s=tama&z=M&c=99'));
    await expect(page.locator('#chTitle')).toHaveText(SC.tama.ending.title);
    expect(await page.evaluate(() => [window.__sim.state.zone, window.__sim.state.step])).toEqual([SC.tama.births[0], n]);
    await page.goto(fileUrl('sim.html', '#s=tama&c=-5'));
    expect(await page.evaluate(() => window.__sim.state.step)).toBe(0);
    await page.goto(fileUrl('sim.html', '#s=tama&c=abc'));
    expect(await page.evaluate(() => window.__sim.state.step)).toBe(0);
    await page.goto(fileUrl('sim.html', '#s=nope&c=2'));
    await expect(page.locator('.sim-zones')).toBeVisible();
    // 話が1つの地域の z= は選択画面にしない
    const single = D.ZONE_ORDER.find(z => scenariosFor(z).length === 1);
    await page.goto(fileUrl('sim.html', `#z=${single}`));
    await expect(page.locator('.sim-zones')).toBeVisible();
    const multi = D.ZONE_ORDER.find(z => scenariosFor(z).length > 1);
    await page.goto(fileUrl('sim.html', `#z=${multi}`));
    await expect(page.locator('[data-home]')).toBeVisible();
    await page.goto(fileUrl('sim.html', '#z=ZZ'));
    await expect(page.locator('.sim-zones')).toBeVisible();
  });
});

test.describe('分岐（テスト用の架空シナリオ）', () => {
  test('選んだ道で章・指標・盤面が変わり、選び直せる', async ({ page }) => {
    await page.goto(fileUrl('sim.html'));
    await addBranch(page);
    await page.evaluate(() => window.__sim.start('__e2e__'));
    await expect(page.locator('#chTitle')).toHaveText('はじまり');
    // sun は 98+10 → 100 に頭打ち、green は 3-10 → 0
    expect(await readMeters(page)).toMatchObject({ [D.SIM_METERS.find(m => m.key === 'sun').label]: 100, [D.SIM_METERS.find(m => m.key === 'green').label]: 0 });
    await expect(page.locator('.sim-timeline li.open')).toHaveCount(1);
    await page.click('[data-next]');
    await expect(page.locator('#chTitle')).toHaveText('分かれ道');
    await expect(page.locator('[data-next]')).toHaveCount(0);
    await expect(page.locator('[data-choice]')).toHaveText(['再開発する', 'そのまま', 'すぐ終わる']);
    // 選ぶまで → では進めない
    await page.keyboard.press('ArrowRight');
    expect(await page.evaluate(() => window.__sim.state.step)).toBe(1);
    await page.click('[data-choice="0"]');
    await expect(page.locator('#chTitle')).toHaveText('再開発');
    expect(await page.evaluate(() => location.hash)).toBe('#s=__e2e__&z=A&c=2&ch=0');
    expect(await page.evaluate(() => window.__sim.path())).toEqual({ path: [0, 1, 2, 3], complete: true });
    const quiet = D.SIM_METERS.find(m => m.key === 'quiet').label;
    expect((await readMeters(page))[quiet]).toBe(20);
    expect((await cellLabels(page)).find(([r, c]) => r === 0 && c === 2)[2]).toBe(`北東：${D.SIM_BUILDINGS.tower.name}・30階・${D.ZONES.E.name}・この章で変化`);
    await expect(page.locator('.sim-timeline li.open')).toHaveCount(0);
    await page.click('[data-next]');
    await expect(page.locator('#chTitle')).toHaveText('再開発のあと');
    await expect(page.locator('[data-next]')).toHaveText('結末へ →');
    // 分かれ道へ戻ると、選んだ道に印
    await page.click('.sim-timeline [data-step="1"]');
    await expect(page.locator('[data-choice="0"]')).toHaveClass(/chosen/);
    await expect(page.locator('[data-choice="1"]')).not.toHaveClass(/chosen/);
    // 選び直すと、その先の道が入れ替わる
    await page.click('[data-choice="1"]');
    await expect(page.locator('#chTitle')).toHaveText('静かなまま');
    expect(await page.evaluate(() => [window.__sim.state.choices, window.__sim.path()])).toEqual([[1], { path: [0, 1, 4], complete: true }]);
    expect((await readMeters(page))[quiet]).toBe(100);
    expect((await cellLabels(page)).find(([r, c]) => r === 0 && c === 2)[2]).toBe(`北東：${D.SIM_BUILDINGS.park.name}・${D.ZONES.A.name}`);
    await page.click('[data-next]');
    await expect(page.locator('#chTitle')).toHaveText('結末テスト');
    // すぐ終わる道
    await page.click('.sim-timeline [data-step="1"]');
    await page.click('[data-choice="2"]');
    await expect(page.locator('#chTitle')).toHaveText('結末テスト');
    expect(await page.evaluate(() => [window.__sim.state.step, window.__sim.path()])).toEqual([2, { path: [0, 1], complete: true }]);
    // ハッシュから分岐ごと復元
    await page.evaluate(() => { location.hash = '#s=__e2e__&z=C&c=2&ch=1'; });
    await expect(page.locator('#chTitle')).toHaveText('静かなまま');
    expect(await page.evaluate(() => window.__sim.state.choices)).toEqual([1]);
    // 未選択の分岐の先は指定しても分岐の章で止まる
    await page.evaluate(() => { location.hash = '#s=__e2e__&z=A&c=4'; });
    await expect(page.locator('#chTitle')).toHaveText('分かれ道');
    await page.evaluate(() => { location.hash = '#s=__e2e__&z=A&c=4&ch=9'; });
    await expect(page.locator('#chTitle')).toHaveText('分かれ道');
  });

  test('2番目の生まれの差し替え（家族・本文・自宅の地域）', async ({ page }) => {
    await page.goto(fileUrl('sim.html'));
    await addBranch(page);
    await page.evaluate(() => window.__sim.start('__e2e__', 'C'));
    await expect(page.locator('.sim-story .text')).toHaveText('C用の本文');
    await expect(page.locator('.family')).toHaveText('別の家族');
    expect((await cellLabels(page)).find(([r, c]) => r === 1 && c === 1)[2]).toContain(D.ZONES.C.name);
    await page.evaluate(() => window.__sim.start('__e2e__', 'A'));
    await expect(page.locator('.sim-story .text')).toHaveText('本文1');
    await expect(page.locator('.family')).toHaveText('家族の紹介');
    // 生まれにない地域は先頭の生まれにする
    await page.evaluate(() => window.__sim.start('__e2e__', 'L'));
    expect(await page.evaluate(() => window.__sim.state.zone)).toBe('A');
  });
});

test.describe('ポスターの作風・ツールチップ', () => {
  test('作風を選ぶと画像が替わり、保存され、ない街では既定に戻る', async ({ page }) => {
    await page.goto(fileUrl('sim.html', '#s=kunitachi&z=A&c=0'));
    const def = D.SIM_ART.cities.kunitachi.def;
    const bg = () => page.$eval('.sim-bg', e => e.style.backgroundImage);
    expect(await bg()).toContain(`bg/kunitachi.${def}.webp`);
    const opts = await page.$$eval('[data-art] option', els => els.map(e => e.value));
    expect(opts).toEqual(['auto', ...D.SIM_ART.cities.kunitachi.has]);
    await expect(page.locator('[data-art] option[value=auto]')).toHaveText(`街に合わせる（${D.SIM_ART.names[def]}）`);
    await page.selectOption('[data-art]', 'noir');
    await expect(page.locator('[data-art]')).toBeFocused();
    expect(await bg()).toContain('bg/kunitachi.noir.webp');
    expect(await page.evaluate(() => localStorage.getItem('simArt'))).toBe('noir');
    // 作風がない街では、その街の既定
    const other = Object.keys(D.SIM_ART.cities).find(id => !D.SIM_ART.cities[id].has.includes('swiss'));
    await page.selectOption('[data-art]', 'swiss');
    await page.evaluate(id => window.__sim.start(id), other);
    expect(await bg()).toContain(`bg/${other}.${D.SIM_ART.cities[other].def}.webp`);
    await expect(page.locator('[data-art]')).toHaveValue('auto');
    // 結末のポスターと保存リンク
    await page.evaluate(() => window.__sim.go(99));
    const href = await page.$eval('.sim-poster a', a => a.getAttribute('href'));
    expect(href).toBe(`img/sim/poster/${other}.${D.SIM_ART.cities[other].def}.webp`);
    expect(await page.$eval('.sim-poster a', a => a.getAttribute('download'))).toBe(`${other}-${D.SIM_ART.cities[other].def}-poster.webp`);
    expect(await page.$eval('.sim-poster img', i => i.naturalWidth)).toBeGreaterThan(0);
    // スタート画面の選択肢は全部の街に共通の作風だけ
    await page.click('[data-home]');
    const common = Object.keys(D.SIM_ART.names).filter(k => Object.values(D.SIM_ART.cities).every(c => c.has.includes(k)));
    expect(await page.$$eval('[data-art] option', els => els.map(e => e.value))).toEqual(['auto', ...common]);
  });

  test('区画にフォーカスするとツールチップ、外すと消える @mobile', async ({ page }) => {
    await page.goto(fileUrl('sim.html', '#s=kosugi&z=E&c=2'));
    const g = grid(SC.kosugi, 'E', 2);
    const cell = g[0][2], b = D.SIM_BUILDINGS[cell.b];
    await page.focus('.cell[data-r="0"][data-c="2"]');
    const tip = page.locator('.sim-tip');
    await expect(tip).toBeVisible();
    await expect(tip.locator('b')).toHaveText(cell.label || b.name);
    await expect(tip.locator('.z')).toHaveText(D.ZONES[cell.z].name);
    await expect(page.locator('.cell.hov')).toHaveCount(1);
    await expect(page.locator('.bld.hov[data-r="0"][data-c="2"]')).toHaveCount(1);
    const box = await tip.boundingBox(), st = await page.locator('.sim-stage').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(st.x); expect(box.x + box.width).toBeLessThanOrEqual(st.x + st.width + 1);
    await page.focus('[data-art]');
    await expect(tip).toBeHidden();
    await expect(page.locator('.hov')).toHaveCount(0);
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test('結末の夕暮れと年代の色調', async ({ page }) => {
    await page.goto(fileUrl('sim.html'));
    await addBranch(page);
    await page.evaluate(() => { SCENARIOS[SCENARIOS.length - 1].chapters[0].year = 1974; SCENARIOS[SCENARIOS.length - 1].chapters[1].year = 1975; });
    await page.evaluate(() => window.__sim.start('__e2e__'));
    await expect(page.locator('.sim-stage')).toHaveAttribute('data-era', 'old');
    await page.click('[data-next]');
    await expect(page.locator('.sim-stage')).toHaveAttribute('data-era', 'mid');
    await page.click('[data-choice="0"]');
    await expect(page.locator('.sim-stage')).toHaveAttribute('data-era', 'new');
    await expect(page.locator('.sim-stage')).not.toHaveClass(/dusk/);
  });
});
