// ジオラマの動作確認スクリプト（Playwright）
// 使い方: node tools/verify.js [出力ディレクトリ]
// 合格条件: コンソールエラーなし／隣接チェック全件OK／看板のはみ出しなし／
//           全地域のカードが画面内に収まりリーダーラインの起点が隠れない／各街区の地面の20%以上がクリックでその地域になる／
//           移動モードで不適切な入れ替えをすると警告が出て、リセットで元に戻る
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const out = process.argv[2] || path.join(__dirname, '..', '.verify');
fs.mkdirSync(out, { recursive: true });
const url = 'file://' + path.join(__dirname, '..', 'index.html');
const VIEWPORTS = [['desktop', { width: 1400, height: 860 }], ['mobile', { width: 390, height: 844 }]];

function collectClickable() {
  const D = window.__diorama, res = {};
  const st = document.getElementById('stage').getBoundingClientRect();
  for (const z of Object.keys(D.ZBLOCKS)) {
    res[z] = D.ZBLOCKS[z].map(([bx, by]) => {
      let hit = 0, n = 0;
      for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
        const [wx, wy] = D.W(bx * 5 + 1 + (i + 0.5) * 4 / 9, by * 5 + 1 + (j + 0.5) * 4 / 9, 0);
        const [sx, sy] = D.toScreen(wx, wy);
        if (sx < 0 || sy < 0 || sx > st.width || sy > st.height) continue;
        n++; if (D.pickZone(sx, sy) === z) hit++;
      }
      return n ? Math.round(hit / n * 100) : null;
    });
  }
  return res;
}

(async () => {
  const browser = await chromium.launch();
  const report = { errors: [], viewports: {} };
  for (const [name, vp] of VIEWPORTS) {
    const p = await browser.newPage({ viewport: vp });
    p.on('pageerror', e => report.errors.push(`${name}: ${e.message}`));
    p.on('console', m => { if (m.type() === 'error') report.errors.push(`${name}: ${m.text()}`); });
    await p.goto(url);
    await p.waitForTimeout(1200);
    const r = {};
    r.checks = await p.$$eval('#checks li', ls => ls.map(l => l.innerText));
    r.adjacencyOk = r.checks.length > 0 && r.checks.every(t => t.includes('✓'));
    r.signs = await p.evaluate(() => {
      const s = window.__diorama.SIGN_STATS;
      return { total: s.length, overflow: s.filter(x => x.overflow > 0.5).map(x => x.text), minFont: +Math.min(...s.map(x => x.fs)).toFixed(2) };
    });
    r.clickable = await p.evaluate(collectClickable);
    r.minZoneClickable = Math.min(...Object.values(r.clickable).map(a => Math.max(...a.filter(v => v !== null), 0)));
    r.minClickable = Math.min(...Object.values(r.clickable).flat().filter(v => v !== null));
    // 「建物を透かす」をオンにした状態では、どの街区も地面の大半がクリックできること
    await p.evaluate(() => window.__diorama.setXray(true));
    r.clickableXray = await p.evaluate(collectClickable);
    r.minClickableXray = Math.min(...Object.values(r.clickableXray).flat().filter(v => v !== null));
    await p.evaluate(() => window.__diorama.setXray(false));
    await p.screenshot({ path: path.join(out, `${name}.png`) });
    // 区画の移動モード（試験的）：不適切な入れ替えで警告が出て、リセットで元に戻ること
    await p.click('#btnMove');
    r.move = await p.evaluate(() => {
      const D = window.__diorama, o = {};
      const checks = () => [...document.querySelectorAll('#checks li')].map(l => l.innerText);
      const layout = () => D.LAYOUT.map(row => row.join('')).join('/');
      const orig = layout();
      o.on = D.moveMode && document.getElementById('btnMove').getAttribute('aria-pressed') === 'true' && !document.getElementById('moveBar').hidden;
      o.hudOverflow = (h => h.scrollWidth > h.clientWidth + 1)(document.querySelector('.hud'));
      D.swapBlocks([0, 2], [7, 2]); // 一低層を工業の隣へ
      o.badAfterSwap = checks().some(t => t.includes('✗'));
      o.redBlocks = D.BAD_BLOCKS.size;
      o.bannerWarn = !document.getElementById('moveWarn').hidden;
      D.swapBlocks([1, 3], [6, 1]); // 小学校の区画をキャバレーの隣へ
      o.facWarn = D.warnings.some(w => w.includes('キャバレー'));
      o.layoutChanged = layout() !== orig;
      return o;
    });
    await p.waitForTimeout(200);
    await p.screenshot({ path: path.join(out, name === 'desktop' ? 'move-warning.png' : 'move-mobile.png') });
    Object.assign(r.move, await p.evaluate(() => {
      const D = window.__diorama, o = {};
      const orig = D.LAYOUT.map(row => row.join('')).join('/');
      D.resetLayout();
      o.resetAllOk = [...document.querySelectorAll('#checks li')].every(l => l.innerText.includes('✓'));
      o.resetWarnings = D.warnings.length + D.BAD_BLOCKS.size;
      o.resetLayout = D.LAYOUT.map(row => row.join('')).join('/') === 'HHBCEIKLM/HABCFJKLM/AABDGJJKL/AACDGJIKL/ABCEFIEKM/ABCEEFEKM' && orig !== 'HHBCEIKLM/HABCFJKLM/AABDGJJKL/AACDGJIKL/ABCEFIEKM/ABCEEFEKM';
      o.resetSignsOk = D.SIGN_STATS.length > 0 && !D.SIGN_STATS.some(x => x.overflow > 0.5);
      D.setMoveMode(false);
      o.off = !D.moveMode && document.getElementById('moveBar').hidden;
      return o;
    }));
    r.move.pass = r.move.on && !r.move.hudOverflow && r.move.badAfterSwap && r.move.redBlocks > 0 && r.move.bannerWarn && r.move.facWarn && r.move.layoutChanged &&
      r.move.resetAllOk && r.move.resetWarnings === 0 && r.move.resetLayout && r.move.resetSignsOk && r.move.off;
    const cards = [];
    const n = await p.$$eval('#legend button', bs => bs.length);
    for (let i = 0; i < n; i++) {
      await p.locator('#legend button').nth(i).click();
      await p.waitForTimeout(150);
      cards.push(await p.evaluate(() => {
        const D = window.__diorama, z = D.selected;
        const st = document.getElementById('stage').getBoundingClientRect();
        const c = document.getElementById('card').getBoundingClientRect();
        const rep = D.REP[z]; const [px, py] = D.toScreen(...D.W(rep.x, rep.y, 0));
        const ax = px + st.left, ay = py + st.top;
        const h = document.querySelector('.hud').getBoundingClientRect();
        const hudCovered = ax >= h.left && ax <= h.right && ay >= h.top - 36 && ay <= h.bottom; // ラベル分の余白込み
        return {
          z,
          inside: c.left >= st.left - 1 && c.right <= st.right + 1 && c.top >= st.top - 1 && c.bottom <= st.bottom + 1,
          pointVisible: px >= 0 && px <= st.width && py >= 0 && py <= st.height,
          hudCovered,
          pointCovered: ax >= c.left && ax <= c.right && ay >= c.top && ay <= c.bottom,
          leader: !!document.querySelector('#overlay path')
        };
      }));
      if (i === 9) await p.screenshot({ path: path.join(out, `${name}-select.png`) });
    }
    // アクセシビリティ・操作性
    r.a11y = await p.evaluate(() => ({
      pressed: document.querySelectorAll('#legend button[aria-pressed="true"]').length,
      tagsAreButtons: [...document.querySelectorAll('#tags .tag')].every(t => t.tagName === 'BUTTON'),
      sectionSvg: !!document.querySelector('#card .section svg path'),
      diff: !!document.querySelector('#card .diff'),
      // ピクトグラム：すべての施設・用途地域に図記号があり、ピンは図記号＋名前（aria-label）を持つ
      pictos: Object.keys(FACILITIES).every(k => PICTOS[k]) && Object.keys(ZONES).every(z => PICTOS[ZONE_PICTO[z]]) &&
        [...document.querySelectorAll('#tags .pin')].every(pn => pn.querySelector('svg[aria-hidden="true"]') && pn.getAttribute('aria-label')) &&
        [...document.querySelectorAll('#tags .tag, #legend button, #facilities button')].every(b => b.querySelector('svg.picto[aria-hidden="true"]'))
    }));
    await p.keyboard.press('Escape');
    await p.locator('#legend button').nth(3).focus();
    await p.keyboard.press('Enter');
    r.a11y.focusOnTitle = await p.evaluate(() => document.activeElement && document.activeElement.id === 'cardTitle');
    await p.keyboard.press('Escape');
    r.a11y.focusReturned = await p.evaluate(() => document.activeElement && document.activeElement.closest('#legend') !== null);
    // 高さだけのリサイズでは視点を保つ
    const box = await p.locator('#city').boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down(); await p.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2 - 40, { steps: 5 }); await p.mouse.up();
    const centerWorld = () => p.evaluate(() => {
      const c = window.__diorama.cam, st = document.getElementById('stage').getBoundingClientRect();
      return { zoom: c.zoom, wx: (st.width / 2 - c.x) / c.zoom, wy: (st.height / 2 - c.y) / c.zoom };
    });
    const before = await centerWorld();
    await p.setViewportSize({ width: vp.width, height: vp.height - 60 });
    await p.waitForTimeout(100);
    const after = await centerWorld();
    r.keepsViewOnResize = Math.abs(before.zoom - after.zoom) < 1e-6 && Math.hypot(before.wx - after.wx, before.wy - after.wy) < 2;
    await p.setViewportSize(vp);
    // 法的に意味のある施設：配置と建築可否の整合、風俗営業等と保護対象施設の距離、カード表示
    r.facilities = await p.evaluate(() => {
      const D = window.__diorama, out = { mismatch: [], tooClose: [], count: 0 };
      for (const [f, objs] of Object.entries(D.FAC_OBJS)) {
        const F = FACILITIES[f];
        objs.forEach(o => {
          out.count++;
          if (F.matrix[ZONE_ORDER.indexOf(o.zone)] === '×') out.mismatch.push(`${F.name}@${o.zone}`);
          if (F.adult) { const n = D.nearestProtected(o); if (n && n.d < 100) out.tooClose.push(`${F.name}→${FACILITIES[n.f].name} ${Math.round(n.d)}m`); }
        });
      }
      out.badMatrix = Object.entries(FACILITIES).filter(([, F]) => F.matrix.length !== 13 || /[^○▲×]/.test(F.matrix)).map(([k]) => k);
      return out;
    });
    r.pinOverlap = await p.evaluate(() => {
      const tags = [...document.querySelectorAll('#tags .tag')].filter(t => t.offsetParent).map(t => t.getBoundingClientRect());
      const ov = (r, t) => r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
      const pins = [...document.querySelectorAll('#tags .pin')].map(pn => [pn.dataset.f, pn.getBoundingClientRect()]);
      const out = pins.filter(([, r]) => tags.some(t => ov(r, t))).map(([n]) => n);
      pins.forEach(([a, r], i) => pins.slice(i + 1).forEach(([b, q]) => { if (ov(r, q)) out.push(a + b); }));
      return out;
    });
    r.hudOverflow = await p.evaluate(() => { const h = document.querySelector('.hud'); return h.scrollWidth > h.clientWidth + 1; });
    const facN = await p.$$eval('#facilities button', bs => bs.length);
    r.facilities.cardProblems = [];
    for (let i = 0; i < facN; i++) {
      await p.locator('#facilities button').nth(i).click();
      await p.waitForTimeout(120);
      const c = await p.evaluate(() => {
        const D = window.__diorama, f = D.selectedFac;
        const st = document.getElementById('stage').getBoundingClientRect();
        const c = document.getElementById('card').getBoundingClientRect();
        const [px, py] = D.facAnchor(f), ax = px + st.left, ay = py + st.top;
        return { f, open: !document.getElementById('card').hidden && !!document.querySelector('#card .matrix'),
          inside: c.left >= st.left - 1 && c.right <= st.right + 1 && c.top >= st.top - 1 && c.bottom <= st.bottom + 1,
          pointVisible: px >= 0 && px <= st.width && py >= 0 && py <= st.height,
          pointCovered: ax >= c.left && ax <= c.right && ay >= c.top && ay <= c.bottom };
      });
      c.bothSelected = await p.evaluate(() => !!(window.__diorama.selected && window.__diorama.selectedFac));
      if (c.bothSelected || !c.open || !c.inside || !c.pointVisible || c.pointCovered) r.facilities.cardProblems.push(c);
      if (c.f === 'cabaret') await p.screenshot({ path: path.join(out, `${name}-cabaret.png`) });
    }
    await p.keyboard.press('Escape');
    r.cardProblems = cards.filter(c => !c.inside || !c.pointVisible || c.pointCovered || c.hudCovered || !c.leader);
    report.viewports[name] = r;
    await p.close();
  }
  {
    const p = await browser.newPage({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce' });
    await p.goto(url); await p.waitForTimeout(300);
    report.reducedMotionPaused = await p.evaluate(() => window.__diorama.paused);
    await p.close();
  }
  await browser.close();
  report.pass = !report.errors.length && Object.values(report.viewports).every(v =>
    v.adjacencyOk && !v.signs.overflow.length && !v.cardProblems.length && v.minZoneClickable >= 90 && v.minClickableXray >= 95 &&
    v.a11y.pressed === 1 && v.a11y.tagsAreButtons && v.a11y.sectionSvg && v.a11y.diff && v.a11y.pictos && v.a11y.focusOnTitle && v.a11y.focusReturned && v.keepsViewOnResize &&
    v.facilities.count > 0 && !v.facilities.mismatch.length && !v.facilities.tooClose.length && !v.facilities.cardProblems.length && !v.facilities.badMatrix.length && !v.hudOverflow && !v.pinOverlap.length && v.move.pass) &&
    report.reducedMotionPaused;
  console.log(JSON.stringify(report, null, 1));
  process.exit(report.pass ? 0 : 1);
})();
