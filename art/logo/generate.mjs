/**
 * Draws every file of the Hallway logo from its geometry, and puts each where it is used:
 *   art/logo/                 the source: symbol, single-colour symbol, both wordmarks, the 1024 px icon
 *   apps/teams-app/assets/    the two icons of the Teams package (192 colour, 32 outline) and the symbol
 *   apps/client/public/       favicon (SVG, 16 and 32 px), apple-touch-icon (180 px)
 *   apps/desktop/build/       app icon: icon.png (1024), icon.ico (16 to 256); icon.icns with iconutil (macOS only)
 *   apps/desktop/             tray: trayTemplate.png (+@2x, black on transparent, macOS) and tray.png (+@2x, colour)
 *
 * The mark: a lowercase h whose arch is an open doorway, white on Ink #1b2030, on a 32-unit grid.
 * The wordmark is Geist SemiBold (SIL OFL 1.1), turned into paths here, so no font file is shipped.
 *
 * Not part of the build and not a dependency of the workspace. Its three packages are found next to
 * the script, so run a copy of it from a folder that has them, with the repository as the argument:
 *   npm i opentype.js @resvg/resvg-js geist && cp <repo>/art/logo/generate.mjs . && node generate.mjs <repo>
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import opentype from 'opentype.js';
import { Resvg } from '@resvg/resvg-js';

const ROOT = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, '../..'));
const INK = '#1b2030', WHITE = '#ffffff', BLACK = '#000000';
const CY = 18; // centre of the arch: the doorway is 8 wide and runs from CY-4 down to the floor at 28
const yJoin = (CY - Math.sqrt(100 - 16)).toFixed(2);
const H = c => `<path fill="${c}" d="M6 4 H12 V${yJoin} A10 10 0 0 1 26 ${CY} V28 H20 V${CY} A4 4 0 0 0 12 ${CY} V28 H6 Z"/>`;
const svg = (w, h, body, vb = `0 0 ${w} ${h}`) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${vb}">${body}</svg>\n`;
const tile = (bg = INK, fg = WHITE, r = 7) => `<rect width="32" height="32" rx="${r}" fill="${bg}"/>${H(fg)}`;
const render = (text, px) => new Resvg(text, { fitTo: { mode: 'width', value: px } }).render().asPng();
const put = (file, data) => { const to = path.join(ROOT, file); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, data); console.log(' ', file); };

// ---- wordmark ---------------------------------------------------------------------------------
const font = opentype.parse(fs.readFileSync(path.join(import.meta.dirname, 'node_modules/geist/dist/fonts/geist-sans/Geist-SemiBold.ttf')).buffer);
const TS = 48, FS = 34, capH = font.tables.os2.sCapHeight * FS / font.unitsPerEm, base = TS / 2 + capH / 2;
let d = '', cx = TS + 14; const glyphs = font.stringToGlyphs('Hallway');
glyphs.forEach((g, i) => { d += g.getPath(cx, base, FS).toPathData(2); cx += g.advanceWidth * FS / font.unitsPerEm - 0.6; if (glyphs[i + 1]) cx += font.getKerningValue(g, glyphs[i + 1]) * FS / font.unitsPerEm; });
const WW = Math.ceil(cx + 2);
const wordmark = (bg, fg, text) => svg(WW, TS, `<g transform="scale(${TS / 32})">${tile(bg, fg)}</g><path fill="${text}" d="${d}"/>`);

// ---- art/logo: the source ---------------------------------------------------------------------
put('art/logo/symbol.svg', svg(32, 32, tile()));
put('art/logo/symbol-mono.svg', svg(32, 32, H(INK)));
put('art/logo/wordmark-dark-on-light.svg', wordmark(INK, WHITE, INK));
put('art/logo/wordmark-light-on-dark.svg', wordmark(WHITE, INK, WHITE));
// App icon: a rounded square with the margin macOS icons have.
const app = px => svg(px, px, `<rect x="${px * 0.0977}" y="${px * 0.0977}" width="${px * 0.8047}" height="${px * 0.8047}" rx="${px * 0.18}" fill="${INK}"/><g transform="translate(${px * 0.0977} ${px * 0.0977}) scale(${px * 0.8047 / 32})">${H(WHITE)}</g>`);
put('art/logo/icon-1024.png', render(app(1024), 1024));

// ---- Teams: colour icon full bleed (Teams rounds it), outline white on transparent only ------------
put('apps/teams-app/assets/logo.svg', svg(32, 32, tile()));
put('apps/teams-app/assets/color.png', render(svg(192, 192, `<rect width="192" height="192" fill="${INK}"/><g transform="translate(16 16) scale(5)">${H(WHITE)}</g>`), 192));
put('apps/teams-app/assets/outline.png', render(svg(32, 32, H(WHITE)), 32));

// ---- web client -------------------------------------------------------------------------------
put('apps/client/public/favicon.svg', svg(32, 32, tile()));
put('apps/client/public/favicon-32.png', render(svg(32, 32, tile()), 32));
put('apps/client/public/favicon-16.png', render(svg(32, 32, tile(INK, WHITE, 6)), 16));
// iOS rounds the corners itself: full bleed, the h at about 60 %.
put('apps/client/public/apple-touch-icon.png', render(svg(180, 180, `<rect width="180" height="180" fill="${INK}"/><g transform="translate(18 18) scale(4.5)">${H(WHITE)}</g>`), 180));

// ---- desktop ----------------------------------------------------------------------------------
put('apps/desktop/build/icon.png', render(app(1024), 1024));
// Windows: an .ico of PNG images (Windows Vista and later read those), the full tile.
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoImages = icoSizes.map(px => render(svg(32, 32, tile(INK, WHITE, px <= 16 ? 6 : 7)), px));
const head = Buffer.alloc(6 + 16 * icoImages.length);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(icoImages.length, 4);
let offset = head.length;
icoImages.forEach((img, i) => {
  const px = icoSizes[i], at = 6 + 16 * i;
  head.writeUInt8(px >= 256 ? 0 : px, at); head.writeUInt8(px >= 256 ? 0 : px, at + 1);
  head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(img.length, at + 8); head.writeUInt32LE(offset, at + 12);
  offset += img.length;
});
put('apps/desktop/build/icon.ico', Buffer.concat([head, ...icoImages]));
// macOS: an .icns from an iconset, with the tool macOS has for it.
try {
  const set = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hallway-icon-')), 'icon.iconset');
  fs.mkdirSync(set);
  for (const pt of [16, 32, 128, 256, 512]) {
    fs.writeFileSync(path.join(set, `icon_${pt}x${pt}.png`), render(app(pt), pt));
    fs.writeFileSync(path.join(set, `icon_${pt}x${pt}@2x.png`), render(app(pt * 2), pt * 2));
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(ROOT, 'apps/desktop/build/icon.icns')]);
  console.log('  apps/desktop/build/icon.icns');
} catch (e) { console.warn(`  apps/desktop/build/icon.icns not made (iconutil is macOS only): ${e.message}`); }
// Tray. macOS: a template image, black on transparent; the menu bar colours it. 18 pt, as the menu bar wants.
put('apps/desktop/trayTemplate.png', render(svg(32, 32, H(BLACK)), 18));
put('apps/desktop/trayTemplate@2x.png', render(svg(32, 32, H(BLACK)), 36));
// Windows and Linux: the tile in colour, 16 px and 32 px.
put('apps/desktop/tray.png', render(svg(32, 32, tile(INK, WHITE, 6)), 16));
put('apps/desktop/tray@2x.png', render(svg(32, 32, tile()), 32));
