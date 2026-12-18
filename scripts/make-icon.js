// Draws the app logo: a calendar page in the same bold 3D style as Notion
// Desk Widget's (white face, thick black outline, offset black "depth"),
// with binder rings, a black header band and a grid of days (today in red).
// Writes build/icon.png (installer), src/renderer/logo.png (header) and the
// tray icon src/tray/tray.ico (16-64 px).
// Run once: node scripts/make-icon.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const clamp = (v) => Math.max(0, Math.min(1, v));

// Signed distance to a rounded rectangle (negative inside).
function roundRect(x, y, x0, y0, x1, y1, r) {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const qx = Math.abs(x - cx) - ((x1 - x0) / 2 - r);
  const qy = Math.abs(y - cy) - ((y1 - y0) / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Layers painted bottom to top, in a 256x256 design space: [coverage(x, y, px), colour].
// px = size of one output pixel in design units (keeps edges crisp at any size).
const BLACK = [17, 17, 17], WHITE = [255, 255, 255], RED = [255, 59, 48];
const box = (x0, y0, x1, y1, r) => (x, y, p) => clamp(0.5 - roundRect(x, y, x0, y0, x1, y1, r) / p);
// Part of a shape above the line y = y1 (the header band of the page).
const above = (cov, y1) => (x, y, p) => Math.min(cov(x, y, p), clamp((y1 - y) / p + 0.5));

// Grid of day squares (3 x 2) inside [x0, x1] x [y0, y1]; the middle top one is "today".
function days(x0, y0, x1, y1, gap, r) {
  const q = (x1 - x0 - 2 * gap) / 3, h = (y1 - y0 - gap) / 2;
  const out = [];
  for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) {
    const sx = x0 + i * (q + gap), sy = y0 + j * (h + gap);
    out.push([box(sx, sy, sx + q, sy + h, r), i === 1 && j === 0 ? RED : BLACK]);
  }
  return out;
}

const FULL = [
  [box(40, 52, 236, 240, 36), BLACK],                   // depth
  [box(20, 32, 216, 220, 36), BLACK],                   // outline
  [box(36, 48, 200, 204, 22), WHITE],                   // face
  [above(box(20, 32, 216, 220, 36), 96), BLACK],        // header band
  ...[62, 142].map((x) => [box(x - 6, 6, x + 38, 66, 16), WHITE]), // ring rims
  ...[62, 142].map((x) => [box(x, 12, x + 32, 60, 12), BLACK]),    // binder rings
  ...days(58, 116, 178, 184, 14, 7),
];
// Tray sizes: the same 3D calendar, but every edge is snapped to whole pixels
// for that size so it stays sharp (a shrunk 256 px image turns to mush).
// No rings below 32 px: there's no room for them.
function small(S) {
  const u = 256 / S;                                // one pixel in design units
  const m = 1;                                      // light rim, so the black edge shows on a dark taskbar
  const d = Math.max(2, Math.round(S * 0.09));      // depth offset, px
  const t = Math.max(2, Math.round(S * 0.085));     // outline width, px
  const top = S >= 32 ? Math.round(S * 0.1) : 0;    // room for the rings
  const e = S - m - d;                              // outline box ends here
  const r = Math.round(S * 0.18);
  const f0 = m + t, f1 = e - t;                     // white face (x)
  const g0 = top + m + t;                           // white face top (y)
  const band = g0 + Math.max(1, Math.round((f1 - g0) * 0.22)); // header band bottom
  const B = (x0, y0, x1, y1, rr) => box(x0 * u, y0 * u, x1 * u, y1 * u, rr * u);
  const RIM = [225, 225, 225];
  // Day squares: whole pixels, centred under the band with a white margin.
  const gap = Math.max(1, Math.round(S / 16)), fw = f1 - f0;
  const q = Math.max(1, Math.floor((fw - 4 - 2 * gap) / 3));
  const gx = f0 + Math.floor((fw - (3 * q + 2 * gap)) / 2);
  const gy = band + Math.ceil((f1 - band - (2 * q + gap)) / 2);
  const ring = Math.max(2, Math.round(S * 0.12));   // ring width
  const rings = S >= 32 ? [0.3, 0.62].flatMap((k) => {
    const x = Math.round(m + k * (e - m));
    return [[B(x - 1, 0, x + ring + 1, g0 + 2, 2), RIM], [B(x, 1, x + ring, g0 + 1, 1.5), BLACK]];
  }) : [];
  return [
    [B(m + d - m, top + m + d - m, S, S, r + m), RIM],    // rim around the depth
    [B(0, top, e + m, e + m, r + m), RIM],                // rim around the box
    [B(m + d, top + m + d, S - m, S - m, r), BLACK],      // depth
    [B(m, top + m, e, e, r), BLACK],                      // outline
    [B(f0, g0, f1, f1, Math.max(1, r - t)), WHITE],       // face
    [above(B(m, top + m, e, e, r), band * u), BLACK],     // header band
    ...rings,
    ...days(gx * u, gy * u, (gx + 3 * q + 2 * gap) * u, (gy + 2 * q + gap) * u, gap * u, q >= 6 ? u : 0),
  ];
}

function render(S, layers) {
  const p = 256 / S, n = S <= 32 ? 8 : 2; // n x n supersampling
  const px = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const dx = (x + (i + 0.5) / n) * p, dy = (y + (j + 0.5) / n) * p;
        let cr = 0, cg = 0, cb = 0, ca = 0;
        for (const [cov, col] of layers) {
          const c = cov(dx, dy, p * 0.6);
          cr = col[0] * c + cr * (1 - c); cg = col[1] * c + cg * (1 - c); cb = col[2] * c + cb * (1 - c);
          ca = c + ca * (1 - c);
        }
        r += cr / (n * n); g += cg / (n * n); b += cb / (n * n); a += ca / (n * n);
      }
      const k = (y * S + x) * 4;
      // Colours above are premultiplied by coverage; un-premultiply for PNG.
      px[k] = a ? r / a : 0; px[k + 1] = a ? g / a : 0; px[k + 2] = a ? b / a : 0; px[k + 3] = Math.round(a * 255);
    }
  }
  return png(S, px);
}

// Minimal PNG encoder.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => { let c = ~0; for (const v of buf) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
function png(S, px) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(S * (S * 4 + 1));
  for (let y = 0; y < S; y++) px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const root = path.join(__dirname, '..');
const outputs = [
  ['build/icon.png', 256, FULL],
  ['src/renderer/logo.png', 256, FULL],
];
for (const [rel, size, layers] of outputs) {
  const out = path.join(root, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, render(size, layers));
  console.log('wrote', rel);
}

// Tray icon: one .ico holding every size, so Windows uses the exact one for
// the screen scale (16 px at 100 %, 24 at 150 %, 32 at 200 % ...).
const SIZES = [16, 20, 24, 32, 40, 48, 64];
const pngs = SIZES.map((S) => render(S, small(S)));
const head = Buffer.alloc(6 + 16 * SIZES.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(SIZES.length, 4);
let offset = head.length;
SIZES.forEach((S, i) => {
  const e = 6 + 16 * i;
  head[e] = S; head[e + 1] = S;
  head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(pngs[i].length, e + 8); head.writeUInt32LE(offset, e + 12);
  offset += pngs[i].length;
});
fs.mkdirSync(path.join(root, 'src/tray'), { recursive: true });
fs.writeFileSync(path.join(root, 'src/tray/tray.ico'), Buffer.concat([head, ...pngs]));
console.log('wrote src/tray/tray.ico');
// Previews (not used by the app).
if (process.argv[2]) SIZES.forEach((S, i) => fs.writeFileSync(path.join(process.argv[2], 'tray-' + S + '.png'), pngs[i]));
