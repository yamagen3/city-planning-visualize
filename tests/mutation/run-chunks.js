#!/usr/bin/env node
// ミューテーションテストを小分けに実行する（途中で止まっても、終わった分はやり直さない）
// 使い方: node tests/mutation/run-chunks.js <sim|diorama> [--survivors <前回の json>]
//   結果: reports/mutation/<name>-<番号>.json（と .html）。全部終わったら集計を表示する
//   --survivors: 前回の json で「生き残った」変異の位置だけを測り直す（テストを足した効果の確認用）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const name = process.argv[2];
const base = JSON.parse(fs.readFileSync(path.join(__dirname, `stryker.${name}.conf.json`), 'utf8'));
const si = process.argv.indexOf('--survivors');
const out = path.join(ROOT, 'reports', 'mutation');
fs.mkdirSync(out, { recursive: true });

// 小分けの単位：ふつうは mutate の範囲を行数でさらに刻む。--survivors なら生き残った位置を 80 個ずつ
let chunks = [];
let tag = name;
if (si > 0) {
  tag = `${name}-recheck`;
  const prev = JSON.parse(fs.readFileSync(process.argv[si + 1], 'utf8'));
  const ranges = [];
  for (const [file, f] of Object.entries(prev.files)) for (const m of f.mutants) {
    if (m.status !== 'Survived') continue;
    const { start, end } = m.location;
    ranges.push(`${file}:${start.line}:${Math.max(0, start.column - 1)}-${end.line}:${end.column + 1}`); // 列の数え方の違いで漏れないよう前後に1文字広げる
  }
  for (let i = 0; i < ranges.length; i += 80) chunks.push(ranges.slice(i, i + 80));
} else {
  const STEP = 45;
  for (const r of base.mutate) {
    const m = r.match(/^(.*):(\d+)-(\d+)$/);
    if (!m) { chunks.push([r]); continue; }
    for (let a = +m[2]; a <= +m[3]; a += STEP) chunks.push([`${m[1]}:${a}-${Math.min(+m[3], a + STEP - 1)}`]);
  }
}

chunks.forEach((mutate, i) => {
  const json = path.join(out, `${tag}-${String(i).padStart(2, '0')}.json`);
  if (fs.existsSync(json)) { console.log(`[${i + 1}/${chunks.length}] 済み ${path.basename(json)}`); return; }
  const conf = { ...base, mutate, reporters: ['json', 'progress'], jsonReporter: { fileName: json }, tempDirName: '.stryker-tmp' };
  delete conf.$schema; delete conf.htmlReporter;
  const cf = path.join(ROOT, `.stryker-chunk.conf.json`);
  fs.writeFileSync(cf, JSON.stringify(conf, null, 2));
  console.log(`[${i + 1}/${chunks.length}] ${mutate.length > 1 ? mutate.length + ' 箇所' : mutate[0]}`);
  execFileSync('npx', ['stryker', 'run', cf], { cwd: ROOT, stdio: 'inherit' });
  fs.rmSync(cf, { force: true });
});

// 集計
let killed = 0, timeout = 0, survived = 0, other = 0;
for (const f of fs.readdirSync(out).filter(f => f.startsWith(tag + '-') && f.endsWith('.json'))) {
  const r = JSON.parse(fs.readFileSync(path.join(out, f), 'utf8'));
  for (const file of Object.values(r.files)) for (const m of file.mutants) {
    if (m.status === 'Killed') killed++; else if (m.status === 'Timeout') timeout++; else if (m.status === 'Survived') survived++; else other++;
  }
}
const total = killed + timeout + survived;
console.log(JSON.stringify({ name: tag, total, killed, timeout, survived, other, score: total ? +((killed + timeout) / total * 100).toFixed(2) : null }));
