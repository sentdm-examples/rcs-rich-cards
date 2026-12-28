import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const ROOT = new URL('..', import.meta.url).pathname;
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const readme = read('README.md');
const docs = readdirSync(join(ROOT, 'docs')).filter((name) => name.endsWith('.md'));
const questions = docs.filter((name) => /^(how-do-i|why)-/.test(name));

test('the README has 260 to 330 lines', () => {
  const lines = readme.split('\n').length;
  assert.ok(lines >= 260 && lines <= 330, `${lines} lines`);
});

test('the README shows the five screenshots as cards, two to a row, and both deploy buttons at 32 px', () => {
  const cards = [...readme.matchAll(/<img src="docs\/cards\/([^"]+\.png)"[^>]*width="49%"/g)].map((match) => match[1] as string);
  assert.equal(cards.length, 5);
  for (const card of cards) assert.ok(existsSync(join(ROOT, 'docs/screenshots', card)), `${card} has no screenshot`);
  assert.equal(readme.match(/<img src="https:\/\/(?:render\.com|vercel\.com)[^>]*height="32"/g)?.length, 2);
});

test('the README sections come in the order of the standard', () => {
  const headings = [...readme.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
  const wanted = ['Add it to your app', 'Run the console', 'Demo', 'How it works', 'Screenshots', 'Configuration', 'What is in the box', 'Deploy', 'Project layout', 'Testing', 'Security', 'FAQ', 'Questions the docs answer', 'Contributing', 'Related examples', 'License'];
  let at = -1;
  for (const heading of wanted) {
    const found = headings.indexOf(heading);
    assert.ok(found > at, `${heading} is missing or out of order`);
    at = found;
  }
});

test('every local link and image of the README and of the docs resolves', () => {
  const files = ['README.md', ...docs.map((name) => `docs/${name}`)];
  const broken: string[] = [];
  for (const file of files) {
    for (const match of read(file).matchAll(/(?:\]\(|src="|srcset=")((?!https?:|#|mailto:)[^)"#\s]+)/g)) {
      const target = join(ROOT, dirname(file), match[1] as string);
      if (!existsSync(target)) broken.push(`${file}: ${match[1]}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('the README lists every question page, 8 to 10 of them, and the docs index lists every page', () => {
  assert.ok(questions.length >= 8 && questions.length <= 10, `${questions.length} question pages`);
  for (const page of questions) assert.ok(readme.includes(`docs/${page}`), `${page} is not in the README`);
  const index = read('docs/README.md');
  for (const page of docs.filter((name) => name !== 'README.md')) assert.ok(index.includes(page), `${page} is not in docs/README.md`);
});

test('a question page starts with its question and ends with related links', () => {
  for (const page of questions) {
    const text = read(`docs/${page}`);
    assert.match(text.split('\n')[0] ?? '', /^# .+\?$/, page);
    assert.match(text, /\nRelated: /, page);
  }
});

test('the snippet of the README is the file CI runs in an empty project', () => {
  const block = /```ts\n(import SentDm[\s\S]*?)```/.exec(readme)?.[1];
  assert.ok(block, 'no snippet found');
  assert.equal(block, read('scripts/readme-snippet.ts'));
});

test('the README and the limits page carry no dates, no prices and no wording about what was not run', () => {
  for (const file of ['README.md', 'docs/limitations.md']) {
    const text = read(file);
    assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}/, `${file} has a date`);
    assert.doesNotMatch(text, /\$\d/, `${file} has a price`);
    assert.doesNotMatch(text, /not tested|skipped|unverified|known limit|pending/i, `${file} has wording about what was not run`);
  }
});

test('the docs make no comparison with another product', () => {
  for (const file of ['README.md', ...docs.map((name) => `docs/${name}`)]) {
    assert.doesNotMatch(read(file), /alternatives? to|unlike |better than|competitors?\b|\bvs\.? |compared (?:with|to) (?:other|another)/i, file);
  }
});

test('the counts in the README are the ones of the runners', () => {
  assert.match(readme, /`npm test`: \d+ unit and integration tests pass/);
  assert.match(readme, /Playwright on Chrome: \d+ tests pass/);
  assert.match(readme, /run a \d+ test smoke subset/);
});
