// Regenerates the PNG app icons from public/icon.svg using the installed Chrome.
//   node scripts/make-icons.mjs
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

const svg = readFileSync(new URL('../public/icon.svg', import.meta.url), 'utf8');
const glyph = svg.match(/<g[\s\S]*<\/g>/)[0];

const standard = (size) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}">${svg.replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, '')}</svg>`;
// Maskable icons are cropped to a circle or squircle by the OS, so the glyph must sit in the centre 80%.
const maskable = (size) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}"><rect width="512" height="512" fill="#f97316"/><g transform="translate(76.8 76.8) scale(0.7)">${glyph}</g></svg>`;

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
const out = async (name, markup, size) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${markup(size)}</body></html>`);
  writeFileSync(new URL(`../public/${name}`, import.meta.url), await page.screenshot({ omitBackground: true }));
  console.log('wrote', name);
};
await out('icon-192.png', standard, 192);
await out('icon-512.png', standard, 512);
await out('icon-maskable-512.png', maskable, 512);
await browser.close();
