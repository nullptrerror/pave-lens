// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// The files for search engines and assistants, and the links between the pages.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const SITE = 'https://pave.nxf.ai';
const read = (/** @type {string} */ file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
/** The file that Cloudflare Pages sends for a path. @param {string} path */
const fileOf = (path) => (path === '/' ? 'index.html' : `public${path}${/\.\w+$/.test(path) ? '' : '.html'}`);
const exists = (/** @type {string} */ path) => existsSync(new URL(`../${fileOf(path)}`, import.meta.url));
const pages = [...read('public/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(([, address]) => address);

test('the sitemap names each page once, and robots.txt names the sitemap', () => {
  assert.deepEqual(pages, [`${SITE}/`, `${SITE}/about`]);
  assert.match(read('public/robots.txt'), new RegExp(`^Sitemap: ${SITE}/sitemap\\.xml$`, 'm'));
});

test('each page has a title, a description, its address and a picture', () => {
  for (const address of pages) {
    const html = read(fileOf(address.slice(SITE.length)));
    const title = html.match(/<title>(.*?)<\/title>/)?.[1] ?? '';
    const description = html.match(/<meta name="description" content="(.*?)">/)?.[1] ?? '';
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
  for (const file of ['index.html', 'public/about.html', 'public/404.html', 'public/llms.txt']) {
    for (const [, path] of read(file).matchAll(/(?:(?:href|src)="|\]\((?:https:\/\/pave\.nxf\.ai)?)(\/[^"#?)]*)/g)) {
      assert.ok(exists(path), `${file}: ${path}`);
    }
  }
});

test('llms.txt starts with a title and a summary', () => {
  assert.match(read('public/llms.txt'), /^# PAVE\n\n> .+\n/);
});
