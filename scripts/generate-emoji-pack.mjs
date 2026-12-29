import fs from 'node:fs/promises';
import sharp from 'sharp';
import gifenc from 'gifenc';
import { fileURLToPath } from 'node:url';

const { GIFEncoder, quantize, applyPalette } = gifenc;

const directory = new URL('../public/emoji/', import.meta.url);
const gifDirectory = new URL('../public/gifs/', import.meta.url);
await fs.mkdir(directory, { recursive: true });
await fs.mkdir(gifDirectory, { recursive: true });

const eyes = '<ellipse cx="43" cy="56" rx="5" ry="7"/><ellipse cx="77" cy="56" rx="5" ry="7"/>';
const closed = '<path d="M35 57q8-12 16 0m18 0q8-12 16 0" fill="none" stroke="#462417" stroke-width="6" stroke-linecap="round"/>';
const smile = '<path d="M43 73q17 24 34 0" fill="none" stroke="#462417" stroke-width="6" stroke-linecap="round"/>';
const openMouth = '<path d="M39 72h42c-3 23-38 23-42 0" fill="#462417"/><path d="M47 74h26v6H47Z" fill="#fff6df"/><ellipse cx="60" cy="89" rx="10" ry="4" fill="#ee6a64"/>';
const heart = '<path d="M0 5C-11-8-23 5 0 23 23 5 11-8 0 5Z" fill="#e83d52" stroke="#9d2c33" stroke-width="2"/>';
const sparkle = '<path d="M0-11 3-3 11 0 3 3 0 11-3 3-11 0-3-3Z" fill="#fff1a3" stroke="#dd820c" stroke-width="1.5"/>';

const expressions = {
  smile: `${eyes}${smile}`,
  laugh: `${closed}${openMouth}`,
  love: `<g transform="translate(42 53) scale(.64)">${heart}</g><g transform="translate(78 53) scale(.64)">${heart}</g>${smile}`,
  cry: `<ellipse cx="43" cy="55" rx="8" ry="5"/><ellipse cx="77" cy="55" rx="8" ry="5"/><path d="M37 63q-8 14 0 17 8-3 0-17m46 0q-8 14 0 17 8-3 0-17" fill="#52b9eb"/><path d="M46 86q14-23 28 0" fill="none" stroke="#462417" stroke-width="6" stroke-linecap="round"/>`,
  angry: `${eyes}<path d="m32 44 20 8m36-8-20 8M47 85q13-14 26 0" stroke="#462417" fill="none" stroke-width="6" stroke-linecap="round"/><path d="M94 26l-9 6m5-15-5 15 14 1" stroke="#c93d31" stroke-width="3.5" fill="none" stroke-linecap="round"/>`,
  wow: `<ellipse cx="43" cy="53" rx="6" ry="9"/><ellipse cx="77" cy="53" rx="6" ry="9"/><ellipse cx="60" cy="80" rx="11" ry="13"/><g transform="translate(100 31) scale(.8)">${sparkle}</g>`,
  wink: `<path d="M35 57q8-12 16 0" fill="none" stroke="#462417" stroke-width="6" stroke-linecap="round"/><ellipse cx="77" cy="55" rx="5" ry="7"/>${smile}`,
  cool: `<path d="M27 47h66l-6 22H69L60 59 51 69H33Z" fill="#292933" stroke="#462417" stroke-width="3" stroke-linejoin="round"/><path d="m35 52 11 8m24-8 11 8" stroke="#778298" stroke-width="3" stroke-linecap="round"/>${smile}`,
  think: `<ellipse cx="43" cy="55" rx="5" ry="7"/><ellipse cx="77" cy="57" rx="5" ry="7"/><path d="m35 43 14-3m23 7 13 2m-10 25-16 2" stroke="#462417" stroke-width="5" stroke-linecap="round"/><path d="M95 101q-15 9-30-3l-8-13q-3-7 4-9 4-1 9 8l5-17q2-5 7-3l-1 19 10-2q8 1 8 8Z" fill="#ffd083" stroke="#b75b24" stroke-width="3"/>`,
  sleep: `<path d="M34 55q9 10 18 0m16 0q9 10 18 0" stroke="#462417" stroke-width="5.5" stroke-linecap="round" fill="none"/><ellipse cx="60" cy="79" rx="8" ry="5"/><path d="M86 22h17l-17 13h17M99 7h11L99 15h11" fill="none" stroke="#596b9c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
  party: `${closed}${openMouth}<path d="m39 29 8-25 26 25Z" fill="#884dd1" stroke="#613497" stroke-width="2"/><path d="m45 12 13 11m-4-1 12 7" stroke="#ffe780" stroke-width="3"/><g transform="translate(95 20) scale(.65)">${sparkle}</g><path d="m17 27 5-8m86 23 9-4M11 77l8 5" stroke="#9554c9" stroke-width="4" stroke-linecap="round"/>`,
  fire: `<path d="M60 3c9 18 1 22 15 26 9-10 8-15 7-20 19 16 19 28 17 39C92 66 30 59 23 40 22 22 43 19 42 6c7 9 13 12 18 17z" fill="#ff6337" stroke="#cc4323" stroke-width="2"/>${eyes}${smile}`,
  yes: `${eyes}${smile}<circle cx="94" cy="91" r="20" fill="#31ad70" stroke="#27774d" stroke-width="3"/><path d="m84 91 7 7 13-15" stroke="#fff" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
  no: `${eyes}<path d="M47 82h25" stroke="#462417" stroke-width="5" stroke-linecap="round"/><circle cx="94" cy="91" r="20" fill="#e2534e" stroke="#ad3936" stroke-width="3"/><path d="m86 83 16 16m0-16-16 16" stroke="#fff" stroke-width="5" stroke-linecap="round"/>`,
  hug: `${closed}${smile}<path d="M17 78q-8 13 9 23l26-9-4-11-12 3-4-12q-9-5-15 6m86 0q8 13-9 23l-26-9 4-11 12 3 4-12q9-5 15 6" fill="#ffcf7f" stroke="#bc6429" stroke-width="3" stroke-linejoin="round"/><g transform="translate(60 93) scale(.65)">${heart}</g>`,
  salute: `${eyes}${smile}<path d="m75 35 22-9q7-3 10 1l-1 5-22 15q-7 4-11 0l-2-6Z" fill="#ffce83" stroke="#b75b24" stroke-width="3" stroke-linejoin="round"/>`,
};

function artwork(expression, phase = 0) {
  const bounce = Math.sin(phase * Math.PI * 2) * 3;
  const tilt = Math.sin(phase * Math.PI * 2) * 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="192" height="192">
    <defs><radialGradient id="face" cx="32%" cy="20%" r="90%"><stop stop-color="#ffd07c"/><stop offset=".55" stop-color="#ff9d29"/><stop offset="1" stop-color="#f36b18"/></radialGradient></defs>
    <ellipse cx="60" cy="112" rx="31" ry="4" fill="#703713" opacity=".15"/>
    <g transform="translate(0 ${bounce}) rotate(${tilt} 60 60)" fill="#462417">
      <path d="M46 25C42 11 56 2 67 7c-1 11-9 18-21 18Z" fill="#5ca45b" stroke="#387645" stroke-width="2.5"/>
      <path d="M59 24c4-14 15-16 26-12-5 10-15 15-26 12Z" fill="#76bb65" stroke="#387645" stroke-width="2.5"/>
      <path d="M20 32C31 20 45 18 60 20c15-2 29 0 40 12 11 12 13 31 5 47-4 12-18 23-32 24l-16 5-13-5c-19-2-31-14-34-31-4-15 0-30 10-40Z" fill="url(#face)" stroke="#b95724" stroke-width="3.5" stroke-linejoin="round"/>
      <path d="M23 49q3-12 15-16" fill="none" stroke="#fff1be" stroke-width="5" stroke-linecap="round" opacity=".82"/>
      <ellipse cx="29" cy="72" rx="8" ry="4" fill="#ee7752" opacity=".55"/><ellipse cx="91" cy="72" rx="8" ry="4" fill="#ee7752" opacity=".55"/>
      ${expression}
    </g></svg>`;
}

for (const [id, expression] of Object.entries(expressions)) {
  await sharp(Buffer.from(artwork(expression))).resize(128, 128).png({ compressionLevel: 9 }).toFile(fileURLToPath(new URL(`${id}.png`, directory)));
}

for (const id of ['laugh', 'love', 'cry', 'party', 'yes', 'salute']) {
  const frames = await Promise.all(Array.from({ length: 12 }, (_, i) => sharp(Buffer.from(artwork(expressions[id], i / 12))).resize(192, 192).ensureAlpha().raw().toBuffer()));
  const encoder = GIFEncoder();
  for (const frame of frames) {
    const palette = quantize(frame, 192, { format: 'rgba4444', oneBitAlpha: true });
    const transparentIndex = palette.findIndex(color => color[3] === 0);
    encoder.writeFrame(applyPalette(frame, palette, 'rgba4444'), 192, 192, {
      palette, delay: 85, repeat: 0, transparent: transparentIndex >= 0, transparentIndex: Math.max(0, transparentIndex), dispose: 2,
    });
  }
  encoder.finish();
  await fs.writeFile(new URL(`${id}.gif`, gifDirectory), encoder.bytes());
}
