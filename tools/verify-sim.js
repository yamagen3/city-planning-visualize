// 生まれ選択シミュレーション（sim.html）の動作確認（Playwright）
// 使い方: node tools/verify-sim.js [出力ディレクトリ]
// 合格条件: コンソールエラーなし／横はみ出しなし／全シナリオが結末まで進む／データの参照（区画・建物・地域）が正しい
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const out = process.argv[2] || path.join(__dirname, '..', '.verify-sim');
fs.mkdirSync(out, { recursive: true });
const url = 'file://' + path.join(__dirname, '..', 'sim.html');
const VIEWPORTS = [['desktop', { width: 1400, height: 860 }], ['mobile', { width: 390, height: 844 }]];

// ページ内で実行するデータ検査
function checkData() {
  const probs = [];
  if (typeof SCENARIOS === 'undefined') return ['SCENARIOS が定義されていない'];
  const ids = new Set();
  const inGrid = at => Array.isArray(at) && at.length === 2 && at.every(v => Number.isInteger(v) && v >= 0 && v < 3);
  const meterKeys = new Set(SIM_METERS.map(m => m.key));
  const KINDS = ['house', 'low', 'mid', 'tower', 'shop', 'big', 'factory', 'warehouse', 'farm', 'park', 'vacant', 'water', 'rail', 'road', 'temple'];
  for (const [k, b] of Object.entries(SIM_BUILDINGS)) {
    if (!KINDS.includes(b.kind)) probs.push(`SIM_BUILDINGS.${k}: kind '${b.kind}' が不明`);
    if (!b.name) probs.push(`SIM_BUILDINGS.${k}: name がない`);
  }
  for (const s of SCENARIOS) {
    const P = `${s.id}`;
    if (ids.has(s.id)) probs.push(`${P}: id が重複`); ids.add(s.id);
    if (!(s.births || []).length) probs.push(`${P}: births が空`);
    for (const z of s.births || []) if (!ZONES[z]) probs.push(`${P}: births の地域 '${z}' が ZONES にない`);
    if ((s.births || []).includes('M')) probs.push(`${P}: 工業専用地域(M)に生まれる設定`);
    // 2番目以降の生まれには、本文を地域に合わせる差し替え（alt）が必要
    for (const z of (s.births || []).slice(1)) {
      const a = (s.alt || {})[z];
      if (!a) { probs.push(`${P}: 生まれ '${z}' の alt（本文の差し替え）がない`); continue; }
      for (const id of Object.keys(a.chapters || {})) if (!s.chapters.some(c => c.id === id)) probs.push(`${P}: alt.${z} の章 '${id}' が存在しない`);
    }
    if (!['good', 'bad', 'mixed'].includes(s.tone)) probs.push(`${P}: tone '${s.tone}' が不正`);
    if (!Array.isArray(s.grid) || s.grid.length !== 3 || s.grid.some(r => !Array.isArray(r) || r.length !== 3)) probs.push(`${P}: grid が 3x3 でない`);
    else s.grid.forEach((row, r) => row.forEach((c, cc) => {
      if (!ZONES[c.z]) probs.push(`${P}: grid[${r}][${cc}].z '${c.z}' が ZONES にない`);
      if (!SIM_BUILDINGS[c.b]) probs.push(`${P}: grid[${r}][${cc}].b '${c.b}' が SIM_BUILDINGS にない`);
    }));
    for (const k of Object.keys(s.meters || {})) if (!meterKeys.has(k)) probs.push(`${P}: meters のキー '${k}' が不明`);
    for (const k of meterKeys) if (!(s.meters || {})[k] && (s.meters || {})[k] !== 0) probs.push(`${P}: meters.${k} がない`);
    const chIds = new Set((s.chapters || []).map(c => c.id));
    if (chIds.size !== (s.chapters || []).length) probs.push(`${P}: 章 id が重複`);
    (s.chapters || []).forEach((ch, i) => {
      const C = `${P}/${ch.id || i}`;
      if (typeof ch.year !== 'number') probs.push(`${C}: year が数値でない`);
      if (!ch.title || !ch.text) probs.push(`${C}: title/text がない`);
      for (const x of ch.changes || []) {
        if (!inGrid(x.at)) probs.push(`${C}: changes.at ${JSON.stringify(x.at)} が 3x3 の外`);
        if (x.b !== undefined && !SIM_BUILDINGS[x.b]) probs.push(`${C}: changes.b '${x.b}' が SIM_BUILDINGS にない`);
        if (x.z !== undefined && !ZONES[x.z]) probs.push(`${C}: changes.z '${x.z}' が ZONES にない`);
      }
      for (const k of Object.keys(ch.delta || {})) if (!meterKeys.has(k)) probs.push(`${C}: delta のキー '${k}' が不明`);
      if (ch.next != null && ch.next !== 'end' && !chIds.has(ch.next)) probs.push(`${C}: next '${ch.next}' の章がない`);
      for (const o of ch.choices || []) if (o.next != null && o.next !== 'end' && !chIds.has(o.next)) probs.push(`${C}: choices.next '${o.next}' の章がない`);
    });
    if (!s.ending || !s.ending.title) probs.push(`${P}: ending.title がない`);
    for (const r of s.refs || []) if (!/^https?:\/\//.test(r.url || '')) probs.push(`${P}: refs の URL '${r.url}' が不正`);
  }
  return probs;
}

const overflow = p => p.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);

(async () => {
  const browser = await chromium.launch();
  const report = { ok: true, errors: [], dataProblems: [], scenarios: {}, overflow: [], screenshots: [] };
  for (const [vname, vp] of VIEWPORTS) {
    const p = await browser.newPage({ viewport: vp });
    p.on('pageerror', e => report.errors.push(`${vname}: ${e.message}`));
    p.on('console', m => { if (m.type() === 'error') report.errors.push(`${vname}: ${m.text()}`); });
    p.on('requestfailed', r => report.errors.push(`${vname}: 読み込み失敗 ${r.url()}`));
    await p.goto(url);
    await p.waitForTimeout(300);
    if (vname === 'desktop') report.dataProblems = await p.evaluate(checkData);
    const shot = async name => { const f = path.join(out, `${vname}-${name}.png`); await p.screenshot({ path: f, fullPage: true }); report.screenshots.push(f); };
    const ov = async where => { const o = await overflow(p); if (o > 0) report.overflow.push(`${vname} ${where}: +${o}px`); };
    await ov('start');
    await shot('start');
    // 工業専用地域の説明
    await p.click('[data-zone="M"]');
    const mNote = await p.locator('.sim-mnote').count();
    if (!mNote) report.errors.push(`${vname}: 工業専用地域の説明が出ない`);
    const ids = await p.evaluate(() => (typeof SCENARIOS === 'undefined' ? [] : SCENARIOS.map(s => s.id)));
    // 背景とポスターの画像（tools/posters/make_posters.py で生成）がそろっているか
    if (vname === 'desktop') {
      const art = await p.evaluate(() => (typeof SIM_ART === 'undefined' ? null : SIM_ART));
      if (!art) report.dataProblems.push('js/posters.js（SIM_ART）が読み込めない');
      else for (const id of ids) {
        const c = art.cities[id];
        if (!c || !c.has.includes(c.def)) { report.dataProblems.push(`${id}: SIM_ART に画風の設定がない`); continue; }
        for (const st of c.has) for (const kind of ['bg', 'poster', 'thumb', 'poster-s']) {
          const f = path.join(__dirname, '..', 'img', 'sim', kind, `${id}.${st}.webp`);
          if (!fs.existsSync(f)) report.dataProblems.push(`${id}: img/sim/${kind}/${id}.${st}.webp がない`);
        }
      }
    }
    let midShot = false;
    for (const id of ids) {
      const r = { chapters: 0, reachedEnd: false, errors: [] };
      await p.evaluate(id => window.__sim.start(id), id);
      for (let guard = 0; guard < 80; guard++) {
        const st = await p.evaluate(() => ({ screen: window.__sim.state.screen, step: window.__sim.state.step }));
        if (st.screen === 'end') { r.reachedEnd = true; break; }
        r.chapters++;
        const chk = await p.evaluate(() => ({
          svg: !!document.querySelector('.sim-svg[role="img"][aria-label]'),
          cells: document.querySelectorAll('.sim-svg .cell').length,
          title: (document.querySelector('#chTitle') || {}).textContent || '',
          choices: document.querySelectorAll('[data-choice]').length,
          hash: location.hash,
        }));
        if (!chk.svg || chk.cells !== 9 || !chk.title) r.errors.push(`step ${st.step}: 描画不備 ${JSON.stringify(chk)}`);
        await ov(`${id} step ${st.step}`);
        if (!midShot && st.step >= 1) {
          midShot = true;
          // 建物の上にマウスを置いても区画の説明が出るか
          const bb = await p.locator('.sim-svg .bld').first().boundingBox();
          if (bb) {
            await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height * .8);
            if (vname === 'desktop' && await p.locator('.sim-tip').isHidden()) r.errors.push('建物の上でツールチップが出ない');
          }
          await shot(`mid-${id}-${st.step}`);
        }
        if (chk.choices) await p.click('[data-choice]');  // 分岐は先頭の選択肢
        else await p.keyboard.press('ArrowRight');
        await p.waitForTimeout(40);
        const after = await p.evaluate(() => window.__sim.state.step);
        if (after === st.step && (await p.evaluate(() => window.__sim.state.screen)) === 'play') { r.errors.push(`step ${st.step}: 先へ進めない`); break; }
      }
      if (r.reachedEnd) {
        await ov(`${id} ending`);
        const e = await p.evaluate(() => ({
          refsOk: [...document.querySelectorAll('.sim-refs a')].every(a => a.target === '_blank' && a.rel.includes('noopener')),
          disc: !!document.querySelector('.sim-disc'), hash: location.hash,
        }));
        if (!e.refsOk || !e.disc) r.errors.push('結末の表示不備');
        // ハッシュから復元できるか
        await p.reload(); await p.waitForTimeout(150);
        if ((await p.evaluate(() => window.__sim.state.screen)) !== 'end') r.errors.push(`再読み込みで結末に戻らない (${e.hash})`);
        if (id === ids[ids.length - 1]) await shot(`ending-${id}`);
      }
      if (!r.reachedEnd || r.errors.length) report.ok = false;
      report.scenarios[`${vname}:${id}`] = r;
    }
    await p.close();
  }
  await browser.close();
  if (report.errors.length || report.dataProblems.length || report.overflow.length || !Object.keys(report.scenarios).length) report.ok = false;
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
