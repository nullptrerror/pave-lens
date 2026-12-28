// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// The files for search engines and assistants, and the links between the pages.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { examples, findingPages, readContent, shortened, sitemap } from '../build/finding-pages.mjs';
import { exampleOf, linkToExample, pageOfFinding } from '../src/finding-links.js';

const SITE = 'https://pave.nxf.ai';
const content = readContent();
/** The pages that the build adds to those in `public`, by their files. */
const written = new Map([...findingPages(content), ['sitemap.xml', sitemap(content)]].map(([file, text]) => [`public/${file}`, text]));
const read = (/** @type {string} */ file) => written.get(file) ?? readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
/** The file that Cloudflare Pages sends for a path. @param {string} path */
const fileOf = (path) => (path === '/' ? 'index.html' : `public${path}${/\.\w+$/.test(path) ? '' : '.html'}`);
const exists = (/** @type {string} */ path) => written.has(fileOf(path)) || existsSync(new URL(`../${fileOf(path)}`, import.meta.url));
const pages = [...read('public/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(([, address]) => address);
const text = (/** @type {string} */ html) => html.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

test('the sitemap names each page once, and robots.txt names the sitemap', () => {
  assert.deepEqual(pages.slice(0, 3), [`${SITE}/`, `${SITE}/about`, `${SITE}/findings`]);
  assert.equal(new Set(pages).size, pages.length);
  assert.equal(pages.length, 2 + findingPages(content).size);
  assert.match(read('public/robots.txt'), new RegExp(`^Sitemap: ${SITE}/sitemap\\.xml$`, 'm'));
});

test('each page has a title, a description, its address and a picture', () => {
  for (const address of pages) {
    const html = read(fileOf(address.slice(SITE.length)));
    const title = text(html.match(/<title>(.*?)<\/title>/)?.[1] ?? '');
    const description = text(html.match(/<meta name="description" content="(.*?)">/)?.[1] ?? '');
    assert.ok(title.length > 20 && title.length <= 65, `${address}: the title has ${title.length} characters`);
    assert.ok(description.length > 80 && description.length <= 200, `${address}: ${description.length} characters`);
    assert.ok(html.includes(`<link rel="canonical" href="${address}">`), address);
    const picture = html.match(/<meta property="og:image" content="(.*?)">/)?.[1] ?? '';
    assert.ok(exists(picture.slice(SITE.length)), picture);
  }
});

test('the data about the program can be read', () => {
  const data = read('index.html').match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? '';
  assert.equal(JSON.parse(data).url, `${SITE}/`);
});

test('links within the site lead somewhere', () => {
  for (const file of ['index.html', 'public/about.html', 'public/404.html', 'public/llms.txt', ...written.keys()]) {
    for (const [, path] of read(file).matchAll(/(?:(?:href|src)="|\]\((?:https:\/\/pave\.nxf\.ai)?)(\/[^"#?)]*)/g)) {
      assert.ok(exists(path), `${file}: ${path}`);
    }
  }
});

test('llms.txt starts with a title and a summary', () => {
  assert.match(read('public/llms.txt'), /^# PAVE\n\n> .+\n/);
});

test('no two pages have the same title or description', () => {
  for (const pattern of [/<title>(.*?)<\/title>/, /<meta name="description" content="(.*?)">/]) {
    const all = pages.map((address) => read(fileOf(address.slice(SITE.length))).match(pattern)?.[1]);
    assert.deepEqual(all.filter((one, i) => all.indexOf(one) !== i), []);
  }
});

test('the page about a finding has its reason, its fix and an example, and the texts cannot add markup', () => {
  const finding = { id: 'a-rule/one', caption: 'A <b> is & wrong', statuses: ['failed', 'warning'], standards: ['pdfua', 'quality'], fix: 'Set `/A<` to "1".' };
  const rule = { rule: 'a-rule', title: 'One "thing"', why: 'Nobody hears `<it>`.', example: 'an-example', references: ['ISO 14289-1:2014, 7.1', 'WCAG 2.2, 1.1.1 (A)', 'WCAG 2.2, 9.9.9 (A)'], findings: [finding] };
  const of = (/** @type {any} */ change = {}) => {
    const topics = [{ topic: 'Things', rules: [{ ...rule, ...change }] }];
    return findingPages({ version: '1.0', common: { documents: 9, findings: { 'a-rule/one': 3 } }, topics });
  };
  const page = of().get('findings/a-rule.html') ?? '';
  assert.match(page, /<h1>One &quot;thing&quot;<\/h1>\n  <p>Nobody hears <code>&lt;it&gt;<\/code>\.<\/p>/);
  assert.match(page, /<p>Set <code>\/A&lt;<\/code> to &quot;1&quot;\.<\/p>/);
  assert.match(page, /A &lt;b&gt; is &amp; wrong<br><code>a-rule\/one<\/code><\/td><td>Fails PDF\/UA, or warning: a person should look at it<\/td><td>3 of 9<\/td>/);
  assert.match(page, /<a href="\/\?example=an-example"/);
  assert.match(page, /non-text-content\.html">1\.1\.1 \(A\)<\/a>, 9\.9\.9 \(A\)/);
  const two = { version: '1.0', common: { documents: 9, findings: {} }, topics: [{ topic: 'Things', rules: [{ ...rule, findings: [finding, { ...finding, id: 'a-rule/two', caption: 'Two' }, { ...finding, id: 'a-rule/three', caption: 'Three', fix: 'Other.' }] }] }] };
  assert.match(findingPages(two).get('findings/a-rule.html') ?? '', /<li><strong>A &lt;b&gt; is &amp; wrong\.<\/strong><br><strong>Two\.<\/strong><br>Set .+<\/li>\n    <li><strong>Three\.<\/strong><br>Other\.<\/li>/);
  assert.match(of({ example: undefined }).get('findings/a-rule.html') ?? '', /comes with the next version/);
  assert.match(of().get('findings.html') ?? '', /<a href="\/findings\/a-rule">A &lt;b&gt; is &amp; wrong<\/a><\/td><td>3<\/td><td>33 %/);
});

test('title help links to the other fix by name and puts the document title first', () => {
  const title = pageOfFinding('document-title/missing');
  const display = pageOfFinding('title-display/off');
  for (const [page, target, name] of [
    [title, display, 'Show the title in the PDF viewer'],
    [display, title, 'Set the document title'],
  ]) {
    const html = read(fileOf(page));
    const steps = html.match(/<ol>([\s\S]*?)<\/ol>/)?.[1] ?? '';
    assert.ok(steps.includes(`<a href="${target}">${name}</a>`), page);
    assert.ok(!steps.includes(`href="${page}"`), page);
    assert.match(steps, /Set the document title[\s\S]*Show the title in the PDF viewer/);
    assert.match(html, /Scan the exported PDF again[\s\S]*<code>document-title\/missing<\/code>[\s\S]*<code>title-display\/off<\/code>/);
    assert.ok(html.includes('<a class="button" href="/">Check a PDF in your browser</a>'));
  }
});

test('title quality stays a warning and other fixes have no title checklist', () => {
  const quality = read(fileOf(pageOfFinding('title-quality/looks-generated')));
  assert.match(quality, /Warning: a person should look at it/);
  assert.doesNotMatch(quality, /Fails PDF\/UA|Fails WCAG/);
  for (const { rules } of content.topics) for (const { rule } of rules) {
    if (rule !== 'document-title' && rule !== 'title-display') {
      const html = read(fileOf(pageOfFinding(rule)));
      assert.doesNotMatch(html, /<ol>\s*<li>.*Set the document title.*<\/li>\s*<li>.*Show the title in the PDF viewer/, rule);
    }
  }
});

test('a description ends with a sentence if one fits', () => {
  assert.equal(shortened('One `a` is 7.1 long. Two.'), 'One a is 7.1 long. Two.');
  assert.equal(shortened(`One. ${'x'.repeat(200)}.`), 'One.');
  assert.match(shortened(`${'word '.repeat(60)}.`), /^.{190,197}word…$/);
});

test('each finding of the samples has a page, and only an example file of the website can be opened', () => {
  assert.equal(pageOfFinding('figure-alt/missing'), '/findings/figure-alt');
  assert.equal(pageOfFinding('nesting-H1/at-root'), '/findings/nesting');
  for (const { rules } of content.topics) for (const { findings } of rules) for (const { id } of findings) assert.ok(exists(pageOfFinding(id)), id);
  const names = content.topics.flatMap(({ rules }) => rules.flatMap(({ example }) => example ?? []));
  const addresses = names.map((name) => exampleOf(linkToExample(name).slice(1))?.address);
  assert.deepEqual([...new Set(addresses)].sort(), [...examples().keys()].map((path) => `/${path}`).sort());
  for (const search of ['', '?example=', '?example=../../x', '?example=https://example.org/a.pdf', '?example=a%2Fb', '?example=a.pdf', '?example=a-', '?url=a']) assert.equal(exampleOf(search), null, search);
});

test('the pages are about the version of the checks that the website has', () => {
  const { version } = JSON.parse(read('node_modules/@nxf/pave-core/package.json'));
  assert.equal(content.version, version, 'Run: node build/update-findings.mjs <checkout of pave-core>');
});
