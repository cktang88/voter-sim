import type { Filters } from './model';

const only = (n: number, idx: number[]) => Array.from({ length: n }, (_, i) => idx.includes(i));
const set = (f: Filters, key: string, idx: number[]) => { f.attrs[key] = only(f.attrs[key].length, idx); };

export const PRESETS: { name: string; apply: (f: Filters) => void }[] = [
  { name: 'Only men vote', apply: f => { f.sex = [true, false]; } },
  { name: 'Only women vote', apply: f => { f.sex = [false, true]; } },
  { name: 'Only white voters', apply: f => { f.race = only(6, [0]); } },
  { name: 'Only voters of color', apply: f => { f.race = only(6, [1, 2, 3, 4, 5]); } },
  { name: "Only college graduates (bachelor's+)", apply: f => { f.edu = only(5, [3, 4]); } },
  { name: 'Only people without a 4-year degree', apply: f => { f.edu = only(5, [0, 1, 2]); } },
  { name: 'Only top-100 university graduates', apply: f => { set(f, 'top100', [0]); } },
  { name: 'Only IQ 115 and above (modeled)', apply: f => { f.iq = [115, 160]; } },
  { name: 'Only under 45', apply: f => { f.age = only(6, [1, 2, 3]); } },
  { name: 'Only 65 and older', apply: f => { f.age = only(6, [5]); } },
  { name: 'Lower the voting age to 16', apply: f => { f.age = only(6, [0, 1, 2, 3, 4, 5]); } },
  { name: 'Everyone eligible votes (100% turnout)', apply: f => { f.fullTurnout = true; } },
  { name: 'Let green-card holders vote', apply: f => { set(f, 'citizenship', [0, 1, 2]); } },
  { name: 'All residents vote, incl. all non-citizens', apply: f => { set(f, 'citizenship', [0, 1, 2, 3, 4]); } },
  { name: 'Only native-born citizens', apply: f => { set(f, 'citizenship', [0]); } },
  { name: 'Strict photo ID nationwide', apply: f => { f.idPolicy = 'photo'; } },
  { name: 'Proof of citizenship to register (SAVE Act)', apply: f => { f.idPolicy = 'dpoc'; } },
  { name: 'Passport required to vote', apply: f => { f.idPolicy = 'passport'; } },
  { name: 'Only homeowners (property qualification)', apply: f => { set(f, 'homeowner', [0]); } },
  { name: 'Only veterans', apply: f => { set(f, 'veteran', [0]); } },
  { name: 'Only married people', apply: f => { set(f, 'marital', [1]); } },
  { name: 'Only households earning $100k+', apply: f => { set(f, 'income', [4, 5, 6]); } },
  { name: 'Only households under $50k', apply: f => { set(f, 'income', [0, 1]); } },
  { name: 'Only people with jobs', apply: f => { set(f, 'occupation', [0, 1, 2, 3, 4, 5]); } },
  { name: 'Only English-only speakers', apply: f => { set(f, 'language', [0]); } },
  { name: 'White men only, 25+ (1800s-style franchise, roughly)', apply: f => { f.race = only(6, [0]); f.sex = [true, false]; f.age = only(6, [2, 3, 4, 5]); set(f, 'homeowner', [0]); } },
];
