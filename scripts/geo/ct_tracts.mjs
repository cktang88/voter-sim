// Connecticut's 2020 tracts carry the old county codes, but ACS 2022+ (and this app's county layer) use the
// nine planning regions. Assign each CT tract to the planning region containing its population centroid.
// usage: node scripts/geo/ct_tracts.mjs <CenPop2020_Mean_TR.txt> <out.json>
import fs from 'node:fs';
import * as d3 from 'd3';
import * as topojson from 'topojson-client';
const [src, out] = process.argv.slice(2);
const topo = JSON.parse(fs.readFileSync(new URL('../../public/data/us.topo.json', import.meta.url)));
const feats = topojson.feature(topo, topo.objects.counties).features.filter(f => f.properties.id.startsWith('09'));
const res = {};
for (const line of fs.readFileSync(src, 'utf8').replace(/^﻿/, '').split('\n').slice(1)) {
  const [st, co, tr, , lat, lon] = line.split(',');
  if (st !== '09') continue;
  const pt = [+lon, +lat];
  let hit = feats.find(f => d3.geoContains(f, pt));
  if (!hit) hit = feats.reduce((b, f) => (d3.geoDistance(d3.geoCentroid(f), pt) < d3.geoDistance(d3.geoCentroid(b), pt) ? f : b));
  res[st + co + tr] = hit.properties.id;
}
fs.writeFileSync(out, JSON.stringify(res));
console.log('CT tracts:', Object.keys(res).length);
