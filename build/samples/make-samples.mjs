#!/usr/bin/env node
// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// Prints open-day.html to the two sample PDFs in public/samples, one with problems and one without.
//
//   node build/samples/make-samples.mjs [chrome]
//
// The page uses the font Liberation Sans, which is part of pdfjs-dist.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const chrome = process.argv[2] ?? 'google-chrome';
const here = fileURLToPath(new URL('.', import.meta.url));
const fonts = fileURLToPath(new URL('../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url));
const samples = fileURLToPath(new URL('../../public/samples/', import.meta.url));

/** The page as it is, or with its problems. @param {string} html @param {boolean} withProblems */
function variant(html, withProblems) {
  const template = /<template id="problems">([\s\S]*?)<\/template>\n/;
  const problems = html.match(template)?.[1] ?? '';
  let page = html.replace(template, '');
  if (!withProblems) return page;
  page = page.replace('<body>', '<body class="problems">');
  const part = /<(\w+) data-part="(\w+)"[^>]*>(?:[\s\S]*?<\/\1>)?/g;
  for (const [element, , name] of problems.matchAll(part)) {
    page = page.replace(part, (old, _tag, oldName) => (oldName === name ? element : old));
  }
  return page;
}

/**
 * Adds what Chrome leaves out, as an update at the end of the file: the metadata, the box of the
 * picture, and in the version without problems the description of the link.
 * @param {Buffer} pdf @param {string} title @param {boolean} withProblems
 */
function completed(pdf, title, withProblems) {
  const text = pdf.toString('latin1');
  const value = (/** @type {RegExp} */ pattern) => {
    const found = text.match(pattern)?.[1];
    if (!found) throw new Error(`Chrome writes PDFs in another way now: there is no ${pattern}`);
    return found;
  };
  const size = Number(value(/\/Size (\d+)/));
  const root = Number(value(/\/Root (\d+) 0 R/));
  /** @type {Map<number, string>} */
  const objects = new Map();
  const add = (/** @type {RegExp} */ start, /** @type {string} */ entries) => {
    const [, number, content] = [...text.matchAll(/\n(\d+) 0 obj\s*<<([\s\S]*?)>>\s*endobj/g)]
      .find(([, , found]) => start.test(found)) ?? [];
    if (!content) throw new Error(`Chrome writes PDFs in another way now: there is no ${start}`);
    objects.set(Number(number), `<<${content}${entries}>>`);
  };
  add(/\/Type \/Catalog/, `/Metadata ${size} 0 R\n${/\/ViewerPreferences/.test(text) ? '' : '/ViewerPreferences <</DisplayDocTitle true>>\n'}`);
  add(/\/S \/Figure/, '/A <</O /Layout /BBox [39.75 289.29 380.25 407.79]>>\n');
  if (!withProblems) add(/\/Subtype \/Link/, '/Contents (Website of the garden)\n');
  const xmp = `<?xpacket begin="\u00ef\u00bb\u00bf" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${title}</rdf:li></rdf:Alt></dc:title>
<pdfuaid:part>1</pdfuaid:part>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="r"?>`;
  objects.set(size, `<</Type /Metadata /Subtype /XML /Length ${xmp.length}>>\nstream\n${xmp}\nendstream`);

  let update = '\n';
  let table = 'xref\n';
  for (const [number, content] of [...objects].sort(([a], [b]) => a - b)) {
    table += `${number} 1\n${String(pdf.length + update.length).padStart(10, '0')} 00000 n \n`;
    update += `${number} 0 obj\n${content}\nendobj\n`;
  }
  const start = pdf.length + update.length;
  const trailer = `<</Size ${size + 1} /Root ${root} 0 R /Info ${value(/\/Info (\d+ 0 R)/)} /Prev ${value(/startxref\s+(\d+)/)}>>`;
  return Buffer.concat([pdf, Buffer.from(`${update}${table}trailer\n${trailer}\nstartxref\n${start}\n%%EOF\n`, 'latin1')]);
}

const folder = mkdtempSync(join(tmpdir(), 'pave-samples-'));
try {
  cpSync(join(here, 'garden.svg'), join(folder, 'garden.svg'));
  for (const font of ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf']) cpSync(join(fonts, font), join(folder, font));
  const html = readFileSync(join(here, 'open-day.html'), 'utf8');
  const title = html.match(/<title>(.*)<\/title>/)?.[1] ?? '';
  for (const [name, withProblems] of /** @type {const} */ ([['open-day', false], ['open-day-with-problems', true]])) {
    const page = join(folder, `${name}.html`);
    const pdf = join(folder, `${name}.pdf`);
    writeFileSync(page, variant(html, withProblems));
    spawnSync(chrome, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer', '--allow-file-access-from-files',
      `--user-data-dir=${join(folder, 'profile')}`, `--print-to-pdf=${pdf}`, pathToFileURL(page).href,
    ], { stdio: 'ignore' });
    // On Windows, the first process of Chrome ends before the file is there.
    for (let i = 0; !existsSync(pdf) && i < 100; i++) await new Promise((done) => setTimeout(done, 100));
    await new Promise((done) => setTimeout(done, 500));
    writeFileSync(join(samples, `${name}.pdf`), completed(readFileSync(pdf), title, withProblems));
    console.log(`public/samples/${name}.pdf`);
  }
} finally {
  await new Promise((done) => setTimeout(done, 1000));
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
