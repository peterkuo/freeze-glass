// Original optical freeze-magnifier icon for freeze-glass (TaiOne).
// Rendered purely in Node with 4x4 supersampled anti-aliasing, zero dependencies.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function blend(bg, fg, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    bg[0] + (fg[0] - bg[0]) * a,
    bg[1] + (fg[1] - bg[1]) * a,
    bg[2] + (fg[2] - bg[2]) * a
  ];
}

function sample(u, v) {
  // u, v in [0, 1]
  const bg = [20, 22, 20];        // #141614 charcoal optical room
  const card = [31, 37, 33];      // #1f2521 subtle raised plate
  const ring = [244, 242, 236];   // #f4f2ec warm off-white lens bezel
  const accent = [63, 111, 92];   // #3f6f5c pine optical accent
  const amber = [232, 185, 49];   // #e8b931 sharpness lock amber
  const glass = [39, 53, 46];     // subtle lens tint

  let col = bg;

  // Soft vignette card inset
  const cx = u - 0.5;
  const cy = v - 0.5;
  const cardHalf = 0.44;
  const rCorner = 0.14;
  const qx = Math.max(Math.abs(cx) - (cardHalf - rCorner), 0);
  const qy = Math.max(Math.abs(cy) - (cardHalf - rCorner), 0);
  const cardDist = Math.hypot(qx, qy) - rCorner;
  if (cardDist < 0) col = card;

  // Precision autofocus corner brackets
  const bMin = 0.16;
  const bMax = 0.84;
  const bLen = 0.13;
  const bThick = 0.022;
  const inCornerH = (Math.abs(v - bMin) < bThick || Math.abs(v - bMax) < bThick) &&
    ((u >= bMin - bThick && u <= bMin + bLen) || (u >= bMax - bLen && u <= bMax + bThick));
  const inCornerV = (Math.abs(u - bMin) < bThick || Math.abs(u - bMax) < bThick) &&
    ((v >= bMin - bThick && v <= bMin + bLen) || (v >= bMax - bLen && v <= bMax + bThick));
  if (inCornerH || inCornerV) {
    col = blend(col, accent, 0.95);
  }

  // Magnifier lens centered slightly upper-left
  const lx = 0.46;
  const ly = 0.46;
  const d = Math.hypot(u - lx, v - ly);
  const outerR = 0.22;
  const innerR = 0.165;

  // Magnifier handle (45 deg bottom-right)
  const hx0 = lx + outerR * 0.67;
  const hy0 = ly + outerR * 0.67;
  const hx1 = 0.74;
  const hy1 = 0.74;
  const vx = hx1 - hx0;
  const vy = hy1 - hy0;
  const len2 = vx * vx + vy * vy;
  const t = Math.max(0, Math.min(1, ((u - hx0) * vx + (v - hy0) * vy) / len2));
  const hDist = Math.hypot(u - (hx0 + t * vx), v - (hy0 + t * vy));
  if (hDist < 0.036 && d >= innerR) {
    col = ring;
  }

  // Lens tint fill
  if (d < innerR) {
    col = glass;
    // Tiny typographic crisp bars inside the lens (suggests legible text)
    const bar1 = Math.abs(v - (ly - 0.055)) < 0.017 && Math.abs(u - (lx - 0.01)) < 0.088;
    const bar2 = Math.abs(v - ly) < 0.017 && Math.abs(u - (lx - 0.025)) < 0.072;
    const bar3 = Math.abs(v - (ly + 0.055)) < 0.017 && Math.abs(u - (lx - 0.005)) < 0.054;
    if (bar1 || bar2 || bar3) {
      col = ring;
    }
    // Amber sharpness lock dot at bottom-right of lens interior
    if (Math.hypot(u - (lx + 0.078), v - (ly + 0.055)) < 0.026) {
      col = amber;
    }
  }

  // Outer lens ring
  if (d >= innerR && d <= outerR) {
    col = ring;
  }

  return col;
}

mkdirSync('icons', { recursive: true });
for (const size of [180, 192, 512]) {
  const data = Buffer.alloc((size * 3 + 1) * size);
  const ss = 4;
  const inv = 1 / (ss * ss);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 3 + 1);
    data[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const c = sample(u, v);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const idx = rowStart + 1 + x * 3;
      data[idx] = Math.round(r * inv);
      data[idx + 1] = Math.round(g * inv);
      data[idx + 2] = Math.round(b * inv);
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync(`icons/app-${size}.png`, png);
}
console.log('Generated icons/app-180.png, app-192.png, app-512.png');
