// Renders PNG app icons from assets/icon.svg. Needs: npm i -D sharp (not kept as a dependency).
import sharp from 'sharp';
import { readFileSync } from 'node:fs';

const svg = readFileSync('assets/icon.svg');
const out = 'public/icons';
const jobs = [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['maskable-512.png', 512],
  ['apple-touch-icon-180.png', 180],
];
for (const [name, size] of jobs) {
  await sharp(svg, { density: 384 }).resize(size, size).flatten({ background: '#ffb3cf' }).png().toFile(`${out}/${name}`);
  console.log('wrote', name);
}
await sharp(svg, { density: 96 }).resize(32, 32).png().toFile('public/favicon-32.png');
