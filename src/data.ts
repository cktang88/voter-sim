// Loading of the pre-built Census geography files (see scripts/census/build_census.py).

export const RACES = ['White (non-Hispanic)', 'Black', 'Hispanic/Latino', 'Asian', 'Native American', 'Other / Multiracial'];
export const RACE_SHORT = ['White', 'Black', 'Hispanic', 'Asian', 'Native', 'Other'];
export const SEXES = ['Men', 'Women'];
export const AGES = ['16–17', '18–24', '25–34', '35–44', '45–64', '65+'];
export const EDUS = ['Less than high school', 'High school / GED', 'Some college / associate', "Bachelor's degree", 'Graduate degree'];
export const EDU_SHORT = ['< HS', 'HS', 'Some college', "Bachelor's", 'Graduate'];
export const NR = 6, NS = 2, NA = 6, NE = 5;
export const NCELL = NR * NS * NA * NE;
export const cellIndex = (r: number, s: number, a: number, e: number) => ((r * NS + s) * NA + a) * NE + e;

export interface AttrMeta { key: string; cond: 'a' | 'sa' | 'ra' | 'none'; offset: number; C: number; K: number }
export interface GeoMeta { stride: number; count: number; layout: { cells: [number, number]; cit: [number, number]; citAdj: [number, number] }; attrs: AttrMeta[]; ids: string[]; names: string[] }

export class GeoSet {
  readonly meta: GeoMeta;
  readonly buf: Float32Array;
  readonly index = new Map<string, number>();
  constructor(meta: GeoMeta, buf: Float32Array) {
    this.meta = meta;
    this.buf = buf;
    meta.ids.forEach((id, i) => this.index.set(id, i));
  }
  get count() { return this.meta.count; }
  cells(g: number): Float32Array { const o = g * this.meta.stride; return this.buf.subarray(o, o + NCELL); }
  /** citizenship shares [race][sex][minor/adult][native, naturalized, noncitizen] */
  cit(g: number): Float32Array { const o = g * this.meta.stride + this.meta.layout.cit[0]; return this.buf.subarray(o, o + this.meta.layout.cit[1]); }
  /** [native, naturalized, non-citizen] shares for one cell; adult citizenship raked to published CVAP by age & education */
  private citCache = new Map<number, Float32Array>();
  /** cached [cell][native, naturalized, non-citizen] */
  citizenshipTable(g: number): Float32Array {
    let t = this.citCache.get(g);
    if (t) return t;
    t = new Float32Array(NCELL * 3);
    const tmp = [0, 0, 0];
    for (let r = 0; r < NR; r++) for (let s = 0; s < NS; s++) for (let a = 0; a < NA; a++) for (let e = 0; e < NE; e++) {
      this.citizenship(g, r, s, a, e, tmp);
      const i = cellIndex(r, s, a, e) * 3;
      t[i] = tmp[0]; t[i + 1] = tmp[1]; t[i + 2] = tmp[2];
    }
    this.citCache.set(g, t);
    return t;
  }
  citizenship(g: number, r: number, s: number, a: number, e: number, out: Float64Array | number[]) {
    const cit = this.cit(g), cb = ((r * NS + s) * 2 + (a === 0 ? 0 : 1)) * 3;
    const n = cit[cb], z = cit[cb + 1];
    if (a === 0) { out[0] = n; out[1] = z; out[2] = cit[cb + 2]; return out; }
    const o = g * this.meta.stride + this.meta.layout.citAdj[0];
    const c0 = Math.min(Math.max(n + z, 1e-4), 1 - 1e-4);
    const L = Math.log(c0 / (1 - c0)) + this.buf[o + r * NS + s] + this.buf[o + 13 + (a - 1)] + this.buf[o + 18 + e];
    const c = 1 / (1 + Math.exp(-L));
    out[0] = c * n / c0; out[1] = c * z / c0; out[2] = 1 - c;
    return out;
  }
  attr(g: number, a: AttrMeta): Float32Array { const o = g * this.meta.stride + a.offset; return this.buf.subarray(o, o + a.C * a.K); }
  attrMeta(key: string) { return this.meta.attrs.find(a => a.key === key)!; }
}

/** raw Float32 data; static hosts that can't serve .bin get a base64 text copy (scripts/build-hosted.sh) */
async function loadBinary(path: string): Promise<ArrayBuffer> {
  const r = await fetch(path + '.bin');
  if (r.ok && !(r.headers.get('content-type') ?? '').includes('text/html')) return r.arrayBuffer();
  const t = await fetch(path + '.b64.txt');
  if (!t.ok) throw new Error('cannot load ' + path);
  const bin = atob((await t.text()).trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export async function loadGeoSet(name: string): Promise<GeoSet> {
  const base = import.meta.env.BASE_URL + 'data/';
  const [meta, bin] = await Promise.all([
    fetch(base + name + '.json').then(r => r.json()),
    loadBinary(base + name),
  ]);
  return new GeoSet(meta, new Float32Array(bin));
}

export const STATE_ABBR: Record<string, string> = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY',
};
export const ABBR_FIPS: Record<string, string> = Object.fromEntries(Object.entries(STATE_ABBR).map(([f, a]) => [a, f]));

export async function loadPumsRaw(): Promise<[any, ArrayBuffer]> {
  const base = import.meta.env.BASE_URL + 'data/';
  return Promise.all([fetch(base + 'pums.json').then(r => r.json()), loadBinary(base + 'pums')]);
}
