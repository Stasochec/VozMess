import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const publicDir = path.resolve('public');
if (!fs.existsSync(publicDir)) {
  fs.mkdirSync(publicDir, { recursive: true });
}

const mark = 'M20 2C9.5 2 1.5 9.7 1.5 19.5c0 3.9 1.3 7.3 3.4 10.2L2.6 37c-.3 1.1.6 1.9 1.7 1.5l8.4-3.2c2.2 1 4.7 1.6 7.3 1.6 10.4 0 18.5-7.7 18.5-17.4S30.4 2 20 2Zm-9.8 10.4h5.3l4.8 11.5 5-11.5h5L22.5 29H18Z';
const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52" width="512" height="512">
  <rect width="52" height="52" rx="12" fill="#FF7A00"/>
  <path transform="translate(6 6)" fill="white" fill-rule="evenodd" d="${mark}"/>
</svg>`;
const faviconSvg = iconSvg;

async function generate() {
  console.log('Writing vector SVGs...');
  fs.writeFileSync(path.join(publicDir, 'icon.svg'), iconSvg.trim());
  fs.writeFileSync(path.join(publicDir, 'favicon.svg'), faviconSvg.trim());

  console.log('Generating raster PWA PNG icons with sharp...');
  const svgBuffer = Buffer.from(iconSvg);

  // Android tints the notification badge using only its alpha channel.
  const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 40 40">
    <path fill="white" fill-rule="evenodd" d="${mark}"/>
  </svg>`;
  const notification = `<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 56 56">
    <defs><linearGradient id="orange" x2=".35" y2="1">
      <stop stop-color="#ff9930"/><stop offset="1" stop-color="#f25a00"/>
    </linearGradient></defs>
    <circle cx="28" cy="28" r="28" fill="url(#orange)"/>
    <path transform="translate(8 8)" fill="white" fill-rule="evenodd" d="${mark}"/>
  </svg>`;
  await sharp(Buffer.from(badge)).png().toFile(path.join(publicDir,'notification-badge.png'));
  await sharp(Buffer.from(notification)).png().toFile(path.join(publicDir,'notification-icon.png'));

  // 192x192
  await sharp(svgBuffer)
    .resize(192, 192)
    .png()
    .toFile(path.join(publicDir, 'pwa-192x192.png'));

  // 512x512
  await sharp(svgBuffer)
    .resize(512, 512)
    .png()
    .toFile(path.join(publicDir, 'pwa-512x512.png'));

  // Apple touch icon 180x180
  await sharp(svgBuffer)
    .resize(180, 180)
    .png()
    .toFile(path.join(publicDir, 'apple-touch-icon.png'));

  // Android maskable 512x512 (with padding safe-zone for adaptive icon crop)
  await sharp(svgBuffer)
    .resize(410, 410)
    .extend({
      top: 51,
      bottom: 51,
      left: 51,
      right: 51,
      background: '#FF7A00',
    })
    .png()
    .toFile(path.join(publicDir, 'maskable-icon.png'));

  console.log('All PWA icons generated successfully!');
}

generate().catch((err) => {
  console.error('Icon generation failed:', err);
  process.exit(1);
});
