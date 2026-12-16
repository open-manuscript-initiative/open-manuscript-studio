// Run the actual quantized Studio encoder, CTC decoder and local trainer.
// Held-out masks and reference text stay outside the source tree.
import { readFileSync } from 'node:fs';
import { characterErrors, trainHtr } from '../../src/modules/palaeography/htrJobs.ts';
import { validateModel, profiles, profileOf, type HtrModel, type HtrProfile } from '../../src/modules/palaeography/htrModel.ts';
import { features, predict } from '../../src/modules/palaeography/htrNetwork.ts';
import { pretrainedModel } from '../../src/modules/palaeography/pretrainedHtr.ts';

const choice = process.argv.find(s => s.startsWith('--model='))?.slice(8) ?? 'medieval';
const profile = profiles.find(k => k === choice);
if (!profile) throw new RangeError('Unknown HTR profile');
const selected: HtrProfile = profile;

interface Row { split: string; page: string; line: string; chars: string[]; width: number; mask: string }
function raster(row: Row) {
  const mask = Buffer.from(row.mask, 'base64');
  return { mask, width: row.width, height: mask.length / row.width };
}
function score(rows: Row[], model: HtrModel = pretrainedModel('test', selected)) {
  let errors = 0, characters = 0, exact = 0, unread = 0;
  for (const row of rows) {
    const input = features(raster(row), false, profileOf(model));
    const decoded = input ? predict(input, model) : '';
    const n = characterErrors(row.chars, decoded);
    errors += n;
    characters += row.chars.length;
    if (n === 0) exact++;
    if (!decoded) unread++;
    if (process.env.SAMPLES && row.split === 'dev' && n === 0)
      console.log(row.page, row.line, decoded);
  }
  return { lines: rows.length, exact, unread, errors, characters, cer: errors / characters };
}

// Pack the annotated correction lines without changing their pixels.
function adapt(rows: Row[], hand: string) {
  const width = Math.max(...rows.map(r => r.width));
  const images = rows.map(raster), height = images.reduce((n, r) => n + r.height, 0);
  const mask = new Uint8Array(width * height);
  let y = 0;
  const lines = images.map((image, i) => {
    const box = { x: 0, y, width: image.width, height: image.height };
    for (let j = 0; j < image.height; j++, y++)
      mask.set(image.mask.subarray(j * image.width, (j + 1) * image.width), y * width);
    return { id: rows[i].line, text: rows[i].chars.join(''), hand, verified: true, box };
  });
  const result = trainHtr({ action: 'train', hand, rtl: false, previous: pretrainedModel(hand, selected),
    ink: { width, height, mask }, page: { width, height, name: hand, source: hand, sha256: '0'.repeat(64), lines } });
  console.log(hand, 'adaptation lines', result.used, 'of', lines.length);
  return validateModel(result.model, hand, false);
}

// A separate correction experiment. Never score a correction line as an unseen line.
function correctionTrial(split: string, test: Row[]) {
  const groups = selected === 'bullinger'
    ? [...new Set(test.map(r => r.page))].map(page => test.filter(r => r.page === page)).filter(g => g.length >= 10)
    : [test];
  let characters = 0, lines = 0, before = 0, after = 0;
  for (const group of groups) {
    const n = selected === 'bullinger' ? Math.floor(group.length / 3) : 32;
    const corrections = selected === 'hanse' ? group.filter(r => r.page === group[0].page) : group.slice(0, n);
    const unseen = selected === 'hanse' ? group.filter(r => r.page !== group[0].page) : group.slice(n);
    const trained = adapt(corrections, selected === 'hanse' ? split : group[0].page);
    const prior = score(unseen);
    characters += prior.characters;
    lines += prior.lines;
    before += prior.errors;
    after += score(unseen, trained).errors;
  }
  console.log(selected, split, 'adaptation', { lines, characters, before, after, priorCER: before / characters, newCER: after / characters });
}

const rows: Row[] = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(s => JSON.parse(s));
console.log('dev', score(rows.filter(r => r.split === 'dev')));
if (!process.argv.includes('--dev-only')) {
  const books = rows.filter(r => r.split === 'book');
  for (const split of new Set(rows.map(r => r.split))) {
    if (split === 'dev') continue;
    const test = rows.filter(r => r.split === split);
    console.log(selected, split, score(test));
    if (selected !== 'medieval') console.log('medieval baseline', split, score(test, pretrainedModel('test', 'medieval')));
    if (selected === 'bullinger' || selected === 'hanse' || (selected === 'mikes' && split === 'newFont'))
      correctionTrial(split, test);
  }
  for (const book of new Set(books.map(r => r.page.split('/')[0]))) {
    const group = books.filter(r => r.page.startsWith(book + '/'));
    const first = group[0].page, unseen = group.filter(r => r.page !== first);
    const trained = adapt(group.filter(r => r.page === first), book);
    console.log(book, 'before', score(unseen), 'after', score(unseen, trained));
  }
}
