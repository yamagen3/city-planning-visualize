// ジオラマの動作確認スクリプト（Playwright）
// 使い方: node tools/verify.js [出力ディレクトリ]
// 合格条件: コンソールエラーなし／隣接チェック全件OK／看板のはみ出しなし／
//           全地域のカードが画面内に収まりリーダーラインの起点が隠れない／各街区の地面の20%以上がクリックでその地域になる
// 都市モード（?city=<id>）：5都市それぞれを desktop/mobile で開き、エラーなし／隣接チェック全件OK／施設の可否と距離／看板／
//           凡例（出現する地域だけ）と全カードが画面内／街区数が面積比と±1街区以内／切り替えリンク・都市パネルの表示を確認
// Chromium の場所を変えたいときは環境変数 CHROMIUM_PATH（実行ファイルのパス）を指定する
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const out = process.argv[2] || path.join(__dirname, '..', '.verify');
fs.mkdirSync(out, { recursive: true });
const url = 'file://' + path.join(__dirname, '..', 'index.html');
const CITIES_NAME = { sapporo: '札幌市', yokohama: '横浜市', nagoya: '名古屋市', osaka: '大阪市', fukuoka: '福岡市' };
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
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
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
      diff: !!document.querySelector('#card .diff')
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
      const pins = [...document.querySelectorAll('#tags .pin')].map(pn => [pn.textContent, pn.getBoundingClientRect()]);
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
  // ---- 都市モード ----
  const CITY_IDS = ['sapporo', 'yokohama', 'nagoya', 'osaka', 'fukuoka'];
  report.cities = {};
  for (const id of CITY_IDS) {
    report.cities[id] = {};
    for (const [name, vp] of VIEWPORTS) {
      const p = await browser.newPage({ viewport: vp });
      const errors = [];
      p.on('pageerror', e => errors.push(`${id}/${name}: ${e.message}`));
      p.on('console', m => { if (m.type() === 'error') errors.push(`${id}/${name}: ${m.text()}`); });
      await p.goto(url + '?city=' + id);
      await p.waitForTimeout(1200);
      const r = { errors };
      r.checks = await p.$$eval('#checks li', ls => ls.map(l => l.innerText));
      r.adjacencyOk = r.checks.length > 0 && r.checks.every(t => t.includes('✓'));
      r.signs = await p.evaluate(() => { const s = window.__diorama.SIGN_STATS; return { total: s.length, overflow: s.filter(x => x.overflow > 0.5).map(x => x.text), minFont: +Math.min(...s.map(x => x.fs)).toFixed(2) }; });
      // 街区数が面積比（総街区数×面積/合計）と±1街区以内。面積0の地域は0街区
      r.alloc = await p.evaluate(() => {
        const D = window.__diorama, C = CITIES[D.CITY], N = D.LAYOUT.length * D.LAYOUT[0].length;
        const tot = ZONE_ORDER.reduce((s, z) => s + (C.areas[z] || 0), 0), out = { N, blocks: {}, bad: [], sum: 0 };
        ZONE_ORDER.forEach(z => {
          const n = D.ZBLOCKS[z].length, e = (C.areas[z] || 0) / tot * N;
          out.blocks[z] = n; out.sum += n;
          if (Math.abs(n - e) > 1 || (!C.areas[z] && n)) out.bad.push(`${z}: ${n}街区 / 期待 ${e.toFixed(2)}`);
        });
        out.station = D.LAYOUT[CFG.railRow][(CFG.stationX - 3) / 5];
        out.sea = CFG.sea;
        return out;
      });
      r.chrome = await p.evaluate(id => {
        const cur = [...document.querySelectorAll('#modes a[aria-current]')].map(a => a.getAttribute('href'));
        const C = CITIES[id], src = document.querySelector('#assembleBody .src a');
        return {
          city: window.__diorama.CITY, links: document.querySelectorAll('#modes a').length, cur,
          h1: document.getElementById('title').textContent, title: document.title,
          bars: document.querySelectorAll('#assembleBody .bars li').length,
          srcOk: !!src && src.getAttribute('href') === C.source.url, schematic: document.getElementById('assembleBody').innerText.includes('模式'),
          legend: [...document.querySelectorAll('#legend button')].length, tags: document.querySelectorAll('#tags .tag').length,
          hudOverflow: (h => h.scrollWidth > h.clientWidth + 1)(document.querySelector('.hud'))
        };
      }, id);
      r.clickable = await p.evaluate(collectClickable);
      // 画面に一部でも入っている地域だけを対象にする（スマホは初期表示が拡大されていて、画面外の地域がある）
      const seen = Object.values(r.clickable).map(a => a.filter(v => v !== null)).filter(a => a.length);
      r.minZoneClickable = Math.min(...seen.map(a => Math.max(...a)));
      r.zonesSeen = seen.length;
      await p.evaluate(() => window.__diorama.setXray(true));
      r.clickableXray = await p.evaluate(collectClickable);
      r.minClickableXray = Math.min(...Object.values(r.clickableXray).flat().filter(v => v !== null));
      await p.evaluate(() => window.__diorama.setXray(false));
      await p.screenshot({ path: path.join(out, `${id}-${name}.png`) });
      const n = await p.$$eval('#legend button', bs => bs.length), cards = [];
      for (let i = 0; i < n; i++) {
        await p.locator('#legend button').nth(i).click();
        await p.waitForTimeout(120);
        cards.push(await p.evaluate(() => {
          const D = window.__diorama, z = D.selected, st = document.getElementById('stage').getBoundingClientRect(), c = document.getElementById('card').getBoundingClientRect();
          const rep = D.REP[z]; const [px, py] = D.toScreen(...D.W(rep.x, rep.y, 0)); const ax = px + st.left, ay = py + st.top;
          const h = document.querySelector('.hud').getBoundingClientRect();
          return { z, inside: c.left >= st.left - 1 && c.right <= st.right + 1 && c.top >= st.top - 1 && c.bottom <= st.bottom + 1,
            pointVisible: px >= 0 && px <= st.width && py >= 0 && py <= st.height,
            hudCovered: ax >= h.left && ax <= h.right && ay >= h.top - 36 && ay <= h.bottom,
            pointCovered: ax >= c.left && ax <= c.right && ay >= c.top && ay <= c.bottom, leader: !!document.querySelector('#overlay path') };
        }));
      }
      r.cardProblems = cards.filter(c => !c.inside || !c.pointVisible || c.pointCovered || c.hudCovered || !c.leader);
      await p.keyboard.press('Escape');
      r.facilities = await p.evaluate(() => {
        const D = window.__diorama, out = { mismatch: [], tooClose: [], count: 0, kinds: {} };
        for (const [f, objs] of Object.entries(D.FAC_OBJS)) {
          const F = FACILITIES[f]; out.kinds[f] = objs.length;
          objs.forEach(o => {
            out.count++;
            if (F.matrix[ZONE_ORDER.indexOf(o.zone)] === '×') out.mismatch.push(`${F.name}@${o.zone}`);
            if (F.adult) { const nn = D.nearestProtected(o); if (nn && nn.d < 100) out.tooClose.push(`${F.name}→${FACILITIES[nn.f].name} ${Math.round(nn.d)}m`); }
          });
        }
        return out;
      });
      r.facilities.cardProblems = [];
      const facN = await p.$$eval('#facilities button', bs => bs.length);
      for (let i = 0; i < facN; i++) {
        await p.locator('#facilities button').nth(i).click();
        await p.waitForTimeout(100);
        const c = await p.evaluate(() => {
          const D = window.__diorama, f = D.selectedFac, st = document.getElementById('stage').getBoundingClientRect(), c = document.getElementById('card').getBoundingClientRect();
          const [px, py] = D.facAnchor(f), ax = px + st.left, ay = py + st.top;
          return { f, open: !document.getElementById('card').hidden && !!document.querySelector('#card .matrix'),
            inside: c.left >= st.left - 1 && c.right <= st.right + 1 && c.top >= st.top - 1 && c.bottom <= st.bottom + 1,
            pointVisible: px >= 0 && px <= st.width && py >= 0 && py <= st.height, pointCovered: ax >= c.left && ax <= c.right && ay >= c.top && ay <= c.bottom };
        });
        if (!c.open || !c.inside || !c.pointVisible || c.pointCovered) r.facilities.cardProblems.push(c);
        if (c.f === 'cabaret') await p.screenshot({ path: path.join(out, `${id}-${name}-cabaret.png`) });
      }
      await p.keyboard.press('Escape');
      r.pinOverlap = await p.evaluate(() => {
        const tags = [...document.querySelectorAll('#tags .tag')].filter(t => t.offsetParent).map(t => t.getBoundingClientRect());
        const ov = (r, t) => r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
        const pins = [...document.querySelectorAll('#tags .pin')].map(pn => [pn.textContent, pn.getBoundingClientRect()]);
        const o = pins.filter(([, r]) => tags.some(t => ov(r, t))).map(([nn]) => nn);
        pins.forEach(([a, r], i) => pins.slice(i + 1).forEach(([b, q]) => { if (ov(r, q)) o.push(a + b); }));
        return o;
      });
      r.ok = !errors.length && r.adjacencyOk && !r.signs.overflow.length && !r.alloc.bad.length && r.alloc.sum === r.alloc.N && r.alloc.station === 'J' &&
        r.alloc.sea === (id !== 'sapporo') && r.chrome.city === id && r.chrome.links === 6 && r.chrome.cur.length === 1 && r.chrome.cur[0] === '?city=' + id &&
        r.chrome.h1.includes(CITIES_NAME[id]) && r.chrome.title.includes(CITIES_NAME[id]) && r.chrome.bars === 13 && r.chrome.srcOk && r.chrome.schematic &&
        r.chrome.legend === r.chrome.tags && !r.chrome.hudOverflow &&
        r.minZoneClickable >= 60 && r.minClickableXray >= 95 && !r.cardProblems.length &&
        r.facilities.count > 0 && !r.facilities.mismatch.length && !r.facilities.tooClose.length && !r.facilities.cardProblems.length && !r.pinOverlap.length &&
        ['school', 'nursery', 'hospital', 'cabaret', 'pachinko'].every(f => r.facilities.kinds[f] > 0);
      report.errors.push(...errors);
      report.cities[id][name] = r;
      await p.close();
    }
  }
  {
    // 不明な city 指定は架空の街に戻る
    const p = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    await p.goto(url + '?city=unknown'); await p.waitForTimeout(300);
    report.unknownCityFallsBack = await p.evaluate(() => window.__diorama.CITY === null && document.getElementById('title').textContent === '用途地域ミニチュアジオラマ');
    await p.close();
  }
  await browser.close();
  report.pass = !report.errors.length && Object.values(report.viewports).every(v =>
    v.adjacencyOk && !v.signs.overflow.length && !v.cardProblems.length && v.minZoneClickable >= 90 && v.minClickableXray >= 95 &&
    v.a11y.pressed === 1 && v.a11y.tagsAreButtons && v.a11y.sectionSvg && v.a11y.diff && v.a11y.focusOnTitle && v.a11y.focusReturned && v.keepsViewOnResize &&
    v.facilities.count > 0 && !v.facilities.mismatch.length && !v.facilities.tooClose.length && !v.facilities.cardProblems.length && !v.facilities.badMatrix.length && !v.hudOverflow && !v.pinOverlap.length) &&
    report.reducedMotionPaused &&
    Object.values(report.cities).every(c => Object.values(c).every(v => v.ok)) && report.unknownCityFallsBack;
  console.log(JSON.stringify(report, null, 1));
  process.exit(report.pass ? 0 : 1);
})();
