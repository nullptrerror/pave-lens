#!/usr/bin/env node
// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// Gets what the pages about findings say from a checkout of pave-core with its tags, and writes the
// folder content. Run it after an update of the checks, and when the texts change.
//
//   node build/update-findings.mjs <folder>
//
// Nothing there is written by hand. A better text belongs into docs/findings-why.json or
// docs/findings-fixes.json of pave-core.
//
// content/examples has a file for each rule, from the version of the checks that this website has, so
// that it finds the problem in it. A rule without one is newer than that version.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (!process.argv[2]) throw new Error('The folder of pave-core is needed.');
const folder = resolve(process.argv[2]);
const here = (/** @type {string} */ path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (/** @type {string} */ path) => JSON.parse(readFileSync(path, 'utf8'));

const { version } = read(here('node_modules/@nxf/pave-core/package.json'));
const { findingsOf } = await import(pathToFileURL(join(folder, 'scripts/findings.mjs')).href);

const git = (/** @type {string[]} */ args, input = '') => execFileSync('git', ['-C', folder, ...args], { input, maxBuffer: 1 << 28 });

/** The reports of the example files in this version. */
function reports() {
  const paths = git(['ls-tree', '--name-only', `v${version}`, 'fixtures/golden/']).toString().trim().split('\n');
  const all = git(['cat-file', '--batch'], paths.map((path) => `v${version}:${path}\n`).join(''));
  let at = 0;
  return paths.map((path) => {
    const start = all.indexOf('\n', at) + 1;
    const end = start + Number(all.subarray(at, start).toString().trim().split(' ')[2]);
    at = end + 1;
    return { name: path.replace(/^.*\/|\.json$/g, ''), issues: JSON.parse(all.subarray(start, end).toString()).issues };
  });
}

const released = findingsOf(reports());
const common = read(join(folder, 'accuracy/common.json'));
const countOf = (/** @type {{ id: string }} */ { id }) => common.findings[id] ?? 0;
const topics = read(join(folder, 'docs/findings.json'));
const rules = topics.flatMap((/** @type {any} */ topic) => topic.rules);
rmSync(here('content/examples'), { recursive: true, force: true });
mkdirSync(here('content/examples'), { recursive: true });
for (const rule of rules) {
  rule.findings.sort((/** @type {any} */ a, /** @type {any} */ b) => countOf(b) - countOf(a));
  rule.example = rule.findings.map((/** @type {any} */ { id }) => released.get(id)?.example).find(Boolean);
  for (const finding of rule.findings) delete finding.example;
  if (rule.example) writeFileSync(here(`content/examples/${rule.example}.pdf`), git(['show', `v${version}:fixtures/pdfs/${rule.example}.pdf`]));
}
writeFileSync(here('content/findings.json'), `${JSON.stringify({ version, common, topics }, null, 1)}\n`);
const newer = rules.filter((/** @type {any} */ { example }) => !example).map((/** @type {any} */ { rule }) => rule);
console.log(`${rules.length} rules. Without an example in ${version}: ${newer.join(', ')}`);
