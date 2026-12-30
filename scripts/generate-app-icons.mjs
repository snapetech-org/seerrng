// SeerrNG artwork by @ncbudd. Keep both original WebPs untouched.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const check = process.argv.includes('--check');
const android = 'android/app/src/main/res';
const ios = 'ios/SeerrNG/Assets.xcassets';
const background = '#171733';
const art = await sharp('branding/Icon1.webp')
  // Omit the 100px transparent border and stray near-transparent pixels.
  .extract({ left: 100, top: 100, width: 824, height: 824 })
  .png()
  .toBuffer();
const icon = (size) => sharp(art).resize(size, size).png().toBuffer();
const canvas = (width, height, color) =>
  sharp({ create: { width, height, channels: 4, background: color } });

async function save(data, ...files) {
  for (const file of files) {
    if (!check) await writeFile(file, data);
    else if (!(await readFile(file)).equals(Buffer.from(data))) {
      throw new Error(`Outdated artwork: ${file}`);
    }
  }
}

// PNG-backed ICO entries have a 16-byte directory record per size.
async function favicon(icon) {
  const sizes = [16, 32, 48, 64, 128, 256];
  const directory = Buffer.alloc(6 + sizes.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  const images = await Promise.all(sizes.map(icon));
  let offset = directory.length;
  images.forEach((image, i) => {
    const pos = 6 + 16 * i;
    directory[pos] = directory[pos + 1] = sizes[i] % 256;
    directory.writeUInt16LE(1, pos + 4);
    directory.writeUInt16LE(32, pos + 6);
    directory.writeUInt32LE(image.length, pos + 8);
    directory.writeUInt32LE(offset, pos + 12);
    offset += image.length;
  });
  return Buffer.concat([directory, ...images]);
}

await save(
  await favicon(icon),
  'public/favicon.ico',
  'gen-docs/static/img/favicon.ico'
);
await save(await icon(16), 'public/favicon-16x16.png');
await save(await icon(32), 'public/favicon-32x32.png');
await save(await icon(96), 'public/os_logo_filled.png');
for (const size of [192, 512]) {
  await save(
    await icon(size),
    `public/android-chrome-${size}x${size}.png`,
    `lumen/public/icon-${size}.png`
  );
  // Keep the lower-right NG badge within the circular maskable safe area.
  const masked = await canvas(size, size, background)
    .composite([{ input: await icon(Math.round(size * 0.68)) }])
    .removeAlpha()
    .png()
    .toBuffer();
  await save(masked, `public/android-chrome-${size}x${size}_maskable.png`);
}

// Lumen draws the same design for each place it appears: a round mark for the
// sidebar and a tile for the sign-in page, both light and dark, the round mark
// for the browser tab, and tiles that fill the corners where a phone cuts the
// shape itself.
const lumenArt = (name) => sharp(`branding/lumen/${name}.webp`);
for (const theme of ['light', 'dark']) {
  for (const [source, file, size] of [
    ['sidebar', 'mark', 144],
    ['sign-in', 'mark-large', 288],
  ]) {
    await save(
      await lumenArt(`${source}-${theme}`)
        .resize(size, size)
        .webp({ quality: 92 })
        .toBuffer(),
      `lumen/src/assets/brand/${file}-${theme}.webp`
    );
  }
}
const lumenTab = (size) =>
  lumenArt('sidebar-light').resize(size, size).png().toBuffer();
await save(await lumenTab(32), 'lumen/public/favicon-32.png');
await save(await favicon(lumenTab), 'lumen/public/favicon.ico');
for (const [source, file, size] of [
  ['home-screen', 'apple-touch-icon', 180],
  ['maskable', 'icon-maskable-512', 512],
]) {
  await save(
    await lumenArt(source).resize(size, size).removeAlpha().png().toBuffer(),
    `lumen/public/${file}.png`
  );
}

// A notification badge is an alpha mask. Separate the bright artwork from
// the dark tile before shrinking, otherwise Android displays a solid square.
const alpha = await sharp(art)
  .flatten({ background })
  .greyscale()
  .threshold(100)
  .raw()
  .toBuffer();
const badge = await sharp({
  create: { width: 824, height: 824, channels: 3, background: '#fff' },
})
  .joinChannel(alpha, { raw: { width: 824, height: 824, channels: 1 } })
  .png()
  .toBuffer();
await save(
  await sharp(badge).resize(128).png().toBuffer(),
  'public/badge-128x128.png'
);

for (const [density, size] of Object.entries({
  mdpi: 48,
  hdpi: 72,
  xhdpi: 96,
  xxhdpi: 144,
  xxxhdpi: 192,
})) {
  await save(await icon(size), `${android}/mipmap-${density}/ic_launcher.png`);
}
// The adaptive foreground uses a larger canvas than the visible launcher.
await save(
  await canvas(512, 512, 'transparent')
    .composite([{ input: await icon(276) }])
    .png()
    .toBuffer(),
  `${android}/drawable/ic_launcher_foreground.png`
);
for (const scale of [1, 2, 3]) {
  await save(
    await icon(56 * scale),
    `${ios}/SeerrNGMark.imageset/mark${scale === 1 ? '' : '@' + scale + 'x'}.png`
  );
}
for (const size of [180, 1024]) {
  const apple = await sharp(art)
    .resize(size, size)
    .flatten({ background })
    .png()
    .toBuffer();
  if (size === 180) await save(apple, 'public/apple-touch-icon.png');
  else await save(apple, `${ios}/AppIcon.appiconset/AppIcon.png`);
}

// SVG images loaded through <img> cannot fetch external subresources.
const uri = 'data:image/png;base64,' + (await icon(192)).toString('base64');
const lettering = (await readFile('branding/wordmark.svg', 'utf8'))
  .replace(/<svg[^>]*>|<\/svg>/g, '')
  .trim();
const svg = (width, height, x, wordmark = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none">
<title>SeerrNG</title>
<image x="${x}" width="96" height="96" xlink:href="${uri}"/>
${wordmark}
</svg>\n`;
const full = svg(412, 96, 0, lettering);
await save(
  svg(96, 96, 0),
  'public/os_icon.svg',
  'gen-docs/static/img/os_icon.svg'
);
await save(full, 'public/logo_full.svg', 'gen-docs/static/img/logo_full.svg');
await save(
  svg(
    270,
    170,
    87,
    `<g transform="translate(-111 99) scale(.91)">
${lettering}
</g>`
  ),
  'public/logo_stacked.svg'
);
await save(
  await sharp(Buffer.from(full)).png().toBuffer(),
  'public/logo_full.png'
);

for (const filename of await readdir('public')) {
  const match = /^apple-splash-(\d+)-(\d+)\.jpg$/.exec(filename);
  if (!match) continue;
  const width = Number(match[1]),
    height = Number(match[2]);
  await save(
    await canvas(width, height, '#111828')
      .composite([{ input: await icon(Math.round(width * 0.4)) }])
      .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
      .toBuffer(),
    'public/' + filename
  );
}

const tile = await icon(500);
for (const [suffix, top, opacity] of [
  ['', 265, 0.32],
  ['_logo_top', 265, 0.72],
  ['_logo_center', 500, 0.72],
]) {
  const overlay = await sharp(tile)
    .linear([1, 1, 1, opacity], [0, 0, 0, 0])
    .png()
    .toBuffer();
  const layers = [{ input: overlay, left: 250, top }];
  if (!suffix)
    layers.push({ input: 'branding/poster-caption.png', left: 0, top: 850 });
  const poster = await canvas(1000, 1500, '#1f2937')
    .composite(layers)
    .removeAlpha()
    .png()
    .toBuffer();
  const path = `images/seerr_poster_not_found${suffix}.png`;
  await save(
    poster,
    'public/' + path,
    ...(suffix ? [] : ['lumen/public/' + path])
  );
}
