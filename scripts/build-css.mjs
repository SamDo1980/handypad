// Bundles src/styles/*.css (in the order index.html used to load them) into src/styles/bundle.css.
// Run `node scripts/build-css.mjs` after editing any stylesheet and commit bundle.css.
import { readFileSync, writeFileSync } from 'node:fs';

const ORDER = ['tokens', 'base', 'header', 'hero', 'sections', 'product-range', 'feature-section', 'product',
  'configurator', 'configurator-steps', 'order-summary', 'configurator-purchase', 'handypad-configurator',
  'checkout', 'footer', 'marine-theme'];

const minify = css => css
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ')
  .replace(/\s*([{};,>])\s*/g, '$1')
  .replace(/;}/g, '}')
  .trim();

const out = ORDER.map(name => minify(readFileSync(new URL(`../src/styles/${name}.css`, import.meta.url), 'utf8'))).join('\n');
writeFileSync(new URL('../src/styles/bundle.css', import.meta.url), out + '\n');
console.log(`bundle.css: ${out.length} bytes from ${ORDER.length} files`);

// Last: index.html must carry the hash of the bundle just written.
await import('./version-assets.mjs');
