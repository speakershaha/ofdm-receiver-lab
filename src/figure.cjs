'use strict';

// Deterministic vector output. Every count and bar comes from the current run.
module.exports = function figure({main, plus, minus, payload}) {
  const navy = '#102d42', muted = '#486272', teal = '#00786e', blue = '#3464a4';
  const out = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 464" role="img" aria-labelledby="title desc">',
    '<title id="title">OFDM search work, edge acceptance and missing payload</title>',
    '<desc id="desc">Dense and branch decisions match on the main grid. Branch accepts fewer frames at both edges. Removing the payload leaves the training score unchanged.</desc>',
    '<rect width="1080" height="464" rx="16" fill="#f4f8fa"/>',
    '<g font-family="Arial, Helvetica, sans-serif">'
  ];
  const num = n => n.toLocaleString('en-US');
  function text(x, y, value, size = 18, color = navy, weight = 400, align = 'start') {
    out.push(`<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${align}">${value}</text>`);
  }
  function rect(x, y, w, h, fill, r = 4) {
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`);
  }
  text(32, 38, '01   MAIN GRID', 15, muted, 700);
  text(574, 38, '02   SEARCH EDGE', 15, muted, 700);
  text(32, 76, 'Timing × frequency candidates', 25, navy, 700);
  text(574, 76, 'Accepted frames', 25, navy, 700);
  rect(538, 26, 1, 235, '#cedde4', 0);
  const methods = [['dense','Dense',blue], ['branch','Branch',teal]];
  for (const [i,[id, label, color]] of methods.entries()) {
    const y = 105 + 54*i;
    text(32, y+17, label, 18, color, 700);
    rect(116, y, 284, 21, '#dce6ec');
    rect(116, y, (284 * main[id].trials / main.dense.trials).toFixed(2), 21, color);
    text(507, y+18, num(main[id].trials), 19, navy, 700, 'end');
  }
  text(32, 222, main.branch.frames + ' paired frames  ·  identical decoded bits', 18, navy, 700);
  text(32, 252, num(main.branch.bitErrors) + ' errors / ' + num(main.branch.bits) + ' bits per method', 17, muted);
  text(886, 74, 'Dense', 16, blue, 700);
  text(969, 74, 'Branch', 16, teal, 700);
  for (const [j, [hz, group]] of [['+8,499',plus], ['−8,499',minus]].entries()) {
    const y = 102 + 69*j;
    text(574, y+25, hz + ' Hz', 18, navy, 700);
    for (const [i,[id, ,color]] of methods.entries()) {
      const s = group[id], top = y + 23*i;
      for (let k=0; k<s.frames; k++) rect(685+18*k, top, 14, 16, k<s.accepted ? color : '#d7e2e9', 2);
      text(1044, top+15, s.accepted + '/' + s.frames, 17, color, 700, 'end');
    }
  }
  text(574, 252, 'Grey cells count rejected frames. Each erases ' + num(plus.branch.bits/plus.branch.frames) + ' bits.', 16, muted);
  rect(16, 282, 1048, 166, navy, 12);
  const p = payload.branch;
  text(36, 315, '03   NOISELESS PAYLOAD TEST', 15, '#a6c8d8', 700);
  text(36, 358, 'Same training score', 24, '#ffffff', 700);
  text(36, 395, p.score.toFixed(7) + '   /   both accepted', 19, '#85e4d0');
  for (const [i, [label, n]] of [['Intact',p.intactErrors], ['Cut',p.cutErrors]].entries()) {
    const y = 326 + i*52;
    text(443, y+18, label, 18, '#ffffff', 700);
    for (let j=0;j<36;j++) rect(518+j*9, y, 7, 22, j<8 ? '#85e4d0' : i ? '#496275' : '#9fbcfa', 1);
    text(1036, y+18, num(n) + ' bit errors', 19, i ? '#ffb690' : '#ffffff', 700, 'end');
  }
  text(518, 429, '8 training blocks    /    28 payload blocks', 15, '#c4dbe7');
  out.push('</g></svg>');
  return out.join('\n') + '\n';
};
