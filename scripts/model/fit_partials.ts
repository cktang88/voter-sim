// Fit partial (mutually adjusted) lean and turnout effects for the Census attributes on the PUMS
// microdata and write src/partials.json. Rerun after changing any ATTRS lean/rho or rebuilding pums.
//   npx tsx scripts/model/fit_partials.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { decodePums, fitPartials } from '../../src/joint';
import { ATTRS, NONCIT_SPLIT } from '../../src/model';

const meta = JSON.parse(readFileSync('public/data/pums.json', 'utf8'));
const b = readFileSync('public/data/pums.bin');
const p = decodePums(meta, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const defs = ATTRS.filter(d => meta.attrs.includes(d.key) && d.key !== 'citizenship');
const t0 = Date.now();
const lean = fitPartials(p, defs, d => d.lean, NONCIT_SPLIT);
const logRho = fitPartials(p, defs, d => d.rho.map(Math.log), NONCIT_SPLIT);
const out: Record<string, { lean: number[]; rho: number[]; rawLean: number[]; rawRho: number[] }> = {};
for (const d of defs) out[d.key] = { lean: lean[d.key], rho: logRho[d.key].map(v => +Math.exp(v).toFixed(4)), rawLean: d.lean, rawRho: d.rho };
writeFileSync('src/partials.json', JSON.stringify(out, null, 1));
console.log(`fitted in ${Date.now() - t0} ms`);
for (const d of defs) console.log(d.key.padEnd(12), 'lean', d.lean.join(' '), '->', out[d.key].lean.map(v => v.toFixed(2)).join(' '), '| rho', d.rho.join(' '), '->', out[d.key].rho.map(v => v.toFixed(2)).join(' '));
