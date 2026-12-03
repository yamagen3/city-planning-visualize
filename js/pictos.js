/*
 * ピクトグラム（案内用図記号 JIS Z8210 の考え方を参考に、このページ用に描いたもの。公式の図柄ではありません）
 * すべて 24×24 の単色。fill="currentColor" と evenodd で穴（窓など）を抜いています。
 * 絵だけでは意味がまぎれやすく、漢字だけでは子どもや日本語を読まない人に伝わりにくいので、
 * 画面では必ず名前（文字・aria-label・title）と一緒に使います。
 */
const PICTOS = {
  // ---- 施設 ----
  school: '<path d="M3 21V11h6V6l3-3.5L15 6v5h6v10h-7.5v-4.5h-3V21zM5 13v2.5h2.5V13zm11.5 0v2.5H19V13z"/><circle cx="12" cy="8.3" r="1.6" fill="var(--pbg)"/>',
  nursery: '<circle cx="7.5" cy="4.2" r="2.3"/><path d="M4.5 7.5h6l1.6 7.5H10v6H5v-6H2.9z"/><circle cx="17.5" cy="10.2" r="1.9"/><path d="M15 13h5l1.2 4.5H20V21h-4.2v-3.5h-1.9z"/><path d="M10.6 9.6l4.9 4.2-1 1.2-4.9-4.2z"/>',
  hospital: '<path d="M13.5 2h3v3h3v3h-3v3h-3V8h-3V5h3z"/><path d="M2 9.5h2V15h18v6h-2v-2.5H4V21H2z"/><circle cx="7" cy="12.6" r="1.8"/><rect x="9.5" y="11.2" width="12" height="3" rx="1.2"/>',
  park: '<circle cx="7.5" cy="7.5" r="5.5"/><path d="M6.6 11h1.8v9H6.6z"/><path d="M12.5 10.5h9.5v2.2h-9.5zM12 14.5h10.5v2.2H12zM13.3 12.7h1.5v1.8h-1.5zm6.4 0h1.5v1.8h-1.5zM13.3 16.7h1.5V20h-1.5zm6.4 0h1.5V20h-1.5z"/><path d="M1.5 20h21v1.8h-21z"/>',
  conbini: '<path d="M6.5 10.5V8a5.5 5.5 0 0 1 11 0v2.5h-2.2V8a3.3 3.3 0 0 0-6.6 0v2.5z"/><path d="M2 10.5h20l-2.3 10.5H4.3zM7 13.5v4.5h2v-4.5zm4 0v4.5h2v-4.5zm4 0v4.5h2v-4.5z"/>',
  farmstand: '<path d="M1.5 8.5L12 2.5l10.5 6z"/><path d="M3 8.5h1.8V21H3zm16.2 0H21V21h-1.8z"/><path d="M2.5 16.5h19v2.4h-19z"/><circle cx="8" cy="13.4" r="2.6"/><path d="M12 16.2c0-4 2.6-6.4 6-6.4 0 3.6-2.4 6.4-6 6.4z"/>',
  hotel: '<path d="M18.5 1.8a4.2 4.2 0 1 0 3.9 6 3.4 3.4 0 1 1-3.9-6z"/><path d="M2 9h2v6h18v6h-2v-2.5H4V21H2z"/><circle cx="7" cy="12.6" r="1.9"/><path d="M9.6 11.6c3-1.4 8-1.4 12.4.6V15H9.6z"/>',
  pachinko: '<path d="M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm6 2.8a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM7 16.6v3.6h10v-3.6z"/><circle cx="12" cy="9.8" r="2.1"/><circle cx="9.3" cy="18.4" r="1.1"/><circle cx="12" cy="18.4" r="1.1"/><circle cx="14.7" cy="18.4" r="1.1"/>',
  cabaret: '<path d="M3 3.5h18l-7.8 8.8V19H17v2H7v-2h3.8v-6.7zM10.2 5.6a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z"/>',
  theater: '<path d="M3 12.5h18v8.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><g transform="rotate(-16 3 11)"><path d="M3 8h3.2l-2 3H3zm5 0h3.2l-2 3H6.2zm5 0h3.2l-2 3h-3.2zm5 0h3l-2 3h-3z"/></g><circle cx="3.6" cy="11.6" r="1.2"/>',
  carrepair: '<g transform="translate(13 6.5) rotate(-40)"><rect x="-6" y="-1.15" width="9" height="2.3" rx="1.1"/><path d="M5 -1h2.83A3 3 0 1 0 7.83 1H5z"/></g><path d="M1.5 18.5v-3.4L4 14l2.5-3.5h7.5l3 3.5 4.2 1.1v3.4zm6.2-6.3L6 14h3.6v-1.8zm3.6 0V14h3.5l-1.6-1.8z"/><circle cx="6" cy="19" r="2.2"/><circle cx="16.5" cy="19" r="2.2"/>',
  dorm: '<path d="M12 2.5l10 8.2h-2V21H4V10.7H2zM8.5 11a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zm7 0a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zM6.5 15.3V19h4v-3.7zm7 0V19h4v-3.7z"/>',
  tank: '<path d="M2.5 21V9c0-3.4 19-3.4 19 0v12zM12 9.5c-1.2 2.2-3.5 3.8-3.5 6.4a3.5 3.5 0 0 0 7 0c0-1.4-.7-2.5-1.5-3.3 0 1-.5 1.8-1.2 2.1.3-2-.2-3.8-.8-5.2z"/>',
  // ---- 用途地域（種類ごと） ----
  zLow: '<path d="M12 3L1.5 11.8H4.5V21H10v-5.5h4V21h5.5v-9.2h3z"/>',
  zRural: '<path d="M7.5 3L1 9h1.8v6.5h9.4V9H14zM6 10.5v2.6h3v-2.6z"/><path d="M17.7 15.5V11c-2.6 0-4-1.6-4-4.2 2.6 0 4 1.5 4 3.6.2-2.8 1.8-4.6 4.6-4.6 0 3.2-1.7 4.9-3 5.2v4.5z"/><path d="M1.5 17.3h21v1.7h-21zm0 3h21V22h-21z"/>',
  zMid: '<path d="M5 2h14v19h-5v-3.5h-4V21H5zm2.5 2.5V7h2.5V4.5zm3.3 0V7h2.4V4.5zm3.2 0V7h2.5V4.5zm-6.5 4V11h2.5V8.5zm3.3 0V11h2.4V8.5zm3.2 0V11h2.5V8.5zm-6.5 4V15h2.5v-2.5zm3.3 0V15h2.4v-2.5zm3.2 0V15h2.5v-2.5z"/>',
  zRes: '<path d="M6.5 8L1 13h1.7v8H11v-8h1.5zM5.3 15.5V18H8v-2.5z"/><path d="M13.5 3H22v18h-8.5zm1.8 2.3v2.4h2v-2.4zm3.2 0v2.4h2v-2.4zm-3.2 4v2.4h2V9.3zm3.2 0v2.4h2V9.3zm-3.2 4v2.4h2v-2.4zm3.2 0v2.4h2v-2.4z"/>',
  zShop: '<path d="M2 3h20v5a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0z"/><path d="M3.5 11.5h17V21h-6.5v-6h-3.5v6H3.5zm2 2v3h3.5v-3zm10.2 0v3h3v-3z"/>',
  zCom: '<path d="M2.5 8H10v13H2.5zm1.7 2v2h1.6v-2zm2.6 0v2h1.6v-2zm-2.6 3.5v2h1.6v-2zm2.6 0v2h1.6v-2zm-2.6 3.5v2h1.6v-2zm2.6 0v2h1.6v-2z"/><path d="M11.5 2h10v19h-10zm2 2.5v2h2.3v-2zm4 0v2h2.3v-2zm-4 4v2h2.3v-2zm4 0v2h2.3v-2zm-4 4v2h2.3v-2zm4 0v2h2.3v-2zm-4 4v2h2.3v-2zm4 0v2h2.3v-2z"/>',
  zSemi: '<path d="M1.5 21v-8.5l4-3v3l4-3v3l3.5-2.6V21zM4 15v2.5h2.5V15zm4.5 0v2.5H11V15z"/><path d="M18 8.5l4.8 4.3h-1.3V21h-7v-8.2h-1.3zM16.7 15v2.6h2.6V15z"/>',
  zInd: '<path d="M1.5 21v-9l5-3.5v3.5l5-3.5v3.5l5-3.5V2.5h3.5V21zM4.5 15v2.5H7V15zm5 0v2.5H12V15zm5 0v2.5H17V15z"/>',
  zIndX: '<path d="M1 21v-8c0-2.3 7-2.3 7 0v8z"/><path d="M9.5 21v-8l4-3v3l4-3V2.5h2V10h1V4.5h2V21zm2-5v2.5h2.4V16zm4.3 0v2.5h2.4V16z"/>'
};
const ZONE_PICTO = { A: 'zLow', B: 'zLow', H: 'zRural', C: 'zMid', D: 'zMid', E: 'zRes', F: 'zRes', G: 'zRes', I: 'zShop', J: 'zCom', K: 'zSemi', L: 'zInd', M: 'zIndX' };

// 背景色に対して白と濃い色のうちコントラストの高いほうを返す（白で3:1以上なら白を優先）
function pictoFg(bg) {
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const INK = '#1f2733';
  return cr(bg, '#ffffff') >= 3 || cr(bg, '#ffffff') >= cr(bg, INK) ? '#ffffff' : INK;
}
// 飾りとして使う（隣に名前の文字がある）SVG。名前は呼び出し側のボタン等が持つ
function pictoSvg(key, bg) {
  const fg = pictoFg(bg);
  return `<svg class="picto" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true" focusable="false" style="color:${fg};--pbg:${bg}">${PICTOS[key] || ''}</svg>`;
}
function zonePicto(z) { return pictoSvg(ZONE_PICTO[z], ZONES[z].color); }
function facPicto(f) { return pictoSvg(f, FACILITIES[f].color); }
