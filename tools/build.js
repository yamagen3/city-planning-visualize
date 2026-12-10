// 公開用ファイル（index.html・sim.html・css・js・img）だけを dist/ に集める。
// Vercel・GitHub Pages などの静的ホスティング共通のビルド手順（外部ライブラリ不要）。
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, process.argv[2] || 'dist');
const entries = ['index.html', 'sim.html', 'css', 'js', 'img'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const name of entries) {
  fs.cpSync(path.join(root, name), path.join(out, name), { recursive: true });
}
// GitHub Pages で Jekyll の処理を止める（Vercel では無害）
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`built ${entries.join(', ')} -> ${path.relative(root, out)}/`);
