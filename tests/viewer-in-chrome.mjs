// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// Opens the built viewer in Chrome, scans its two samples and an example of the pages about findings
// with the real engine, and checks what it shows.
//
//   npm run build && node tests/viewer-in-chrome.mjs [chrome] [picture.png]
//
// The picture shows the viewer with the second sample. The README has it.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readContent } from '../build/finding-pages.mjs';
import { linkToExample } from '../src/finding-links.js';

const chrome = process.argv[2] ?? 'google-chrome';
const picture = process.argv[3];
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const profile = mkdtempSync(join(tmpdir(), 'pave-lens-'));

const TYPES = /** @type {Record<string, string>} */ ({
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml',
});

const { example } = readContent().topics.flatMap(({ rules }) => rules).find(({ rule }) => rule === 'figure-alt') ?? {};

/** A page around the viewer that uses it like a person, and sends what it sees to this program. */
const PAGE = `<!doctype html><title>Test</title>
<iframe src="/index.html" style="width: 1400px; height: 1000px"></iframe>
<script type="module">
const send = (results) => fetch('/results', { method: 'POST', body: JSON.stringify(results) });
const frame = document.querySelector('iframe');
const errors = [];
const until = async (condition) => {
  for (let i = 0; !condition(); i++) {
    if (i === 200) throw new Error('The viewer still shows: ' + status());
    await new Promise((done) => setTimeout(done, 100));
  }
};
const element = (id) => frame.contentDocument.getElementById(id);
const status = () => element('statusSummary')?.innerText ?? 'nothing';
const scan = async (button, isDone) => {
  element(button).click();
  const boxes = () => frame.contentDocument.querySelectorAll('.violation-bbox').length;
  await until(() => / in /.test(status()) && isDone(status(), boxes()));
  return {
    status: status(),
    coverage: element('scorecardCoverageSummary').textContent,
    findings: [...frame.contentDocument.querySelectorAll('.issue-card')].map((card) => card.textContent),
    pages: [...frame.contentDocument.querySelectorAll('.issue-card .issue-help')].map((link) => link.getAttribute('href')),
    boxes: boxes(),
  };
};
try {
  await until(() => frame.contentDocument?.readyState === 'complete' && /ready/i.test(status()));
  frame.contentWindow.console.error = (...parts) => errors.push(parts.join(' '));
  frame.contentWindow.addEventListener('error', (event) => errors.push(event.message));
  const clean = await scan('loadCleanSampleBtn', (text) => !/failed/.test(text));
  const issue = await scan('loadIssueSampleBtn', (text, boxes) => /failed/.test(text) && boxes > 0);
  const links = [...frame.contentDocument.querySelectorAll('.project-links a')].map((a) => a.innerText);
  const second = document.createElement('iframe');
  second.src = '/index.html${linkToExample(example ?? '').slice(1)}';
  document.body.append(second);
  const cards = () => [...second.contentDocument?.querySelectorAll('.issue-card .issue-id') ?? []].map((id) => id.textContent);
  await until(() => cards().length);
  const example = cards();
  second.remove();
  await send({ clean, issue, example, links, errors });
} catch (error) {
  await send({ failure: String(error), errors });
}
</script>`;

/** @returns {Promise<any>} */
function results() {
  return new Promise((done, fail) => {
    const end = (/** @type {(value: any) => void} */ settle, /** @type {any} */ value) => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      settle(value);
    };
    const timer = setTimeout(() => end(fail, new Error('Chrome sent no results')), 90_000);
    const server = createServer((request, response) => {
      const { pathname } = new URL(request.url, 'http://localhost');
      if (pathname === '/results') {
        let text = '';
        request.on('data', (part) => { text += part; });
        request.on('end', () => {
          response.end();
          end(done, JSON.parse(text));
        });
        return;
      }
      const file = join(dist, normalize(pathname));
      const isFile = extname(file) in TYPES && existsSync(file);
      // As in public/_headers
      response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
      response.setHeader('Content-Type', isFile ? TYPES[extname(file)] : 'text/html');
      response.statusCode = isFile || pathname === '/' ? 200 : 404;
      response.end(isFile ? readFileSync(file) : pathname === '/' ? PAGE : '');
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
      const options = ['--headless=new', '--no-first-run', '--disable-gpu', '--remote-debugging-port=0'];
      const address = `http://127.0.0.1:${port}/`;
      const browser = spawn(chrome, [...options, `--user-data-dir=${profile}`, address], { stdio: 'ignore' });
      browser.on('error', (error) => end(fail, error));
    });
  });
}

/** Saves what the frame with the viewer shows. @param {string} file */
async function takePicture(file) {
  const [port] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n');
  /** @type {any} */
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((/** @type {any} */ target) => target.type === 'page');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done) => { socket.onopen = done; });
  const clip = { x: 8, y: 8, width: 1400, height: 1000, scale: 1 };
  const params = { clip, captureBeyondViewport: true };
  socket.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params }));
  const answer = await new Promise((done) => { socket.onmessage = ({ data }) => done(JSON.parse(data)); });
  writeFileSync(file, Buffer.from(answer.result.data, 'base64'));
  socket.close();
}

/** Ends Chrome. Its first process is not always the one that goes on, so it is asked to. */
async function closeChrome() {
  const file = join(profile, 'DevToolsActivePort');
  if (!existsSync(file)) return;
  const [port, path] = readFileSync(file, 'utf8').split('\n');
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  await new Promise((done) => { socket.onclose = done; });
}

try {
  const { clean, issue, example: found, links, errors, failure } = await results();
  assert.deepEqual({ errors, failure }, { errors: [], failure: undefined });
  assert.match(clean.status, /PDF\/UA-1: passed\s+WCAG 2\.2 AA: passed\s+Quality: passed\s+1 page in /);
  assert.match(clean.coverage, /^Rules looked at \d+ of 55 criteria/);
  assert.equal(clean.findings.length, 0);
  assert.match(issue.status, /PDF\/UA-1: 3 failed\s+WCAG 2\.2 AA: \d+ failed/);
  for (const id of ['figure-alt/missing', 'heading-levels/skipped', 'link-description/missing', 'table-cells/missing', 'text-contrast/below-aa']) {
    assert.ok(issue.findings.some((/** @type {string} */ card) => card.includes(id)), `${id} is not in the list`);
  }
  assert.equal(issue.pages.length, issue.findings.length);
  for (const page of issue.pages) assert.ok(existsSync(join(dist, `${page}.html`)), `${page} is no page`);
  assert.ok(issue.boxes >= issue.findings.length, `${issue.boxes} boxes`);
  assert.ok(found.some((/** @type {string} */ id) => id.startsWith('figure-alt/')), `The example has ${found}`);
  assert.match(links.join('\n'), /^Viewer \d+\.\d+\.\d+$/m);
  assert.match(links.join('\n'), /^Checks \d+\.\d+\.\d+$/m);
  if (picture) await takePicture(picture);
  console.log('The viewer shows both samples and the example as expected.');
} finally {
  await closeChrome();
  // It can write to its profile for a moment longer.
  for (let i = 0; existsSync(profile) && i < 20; i++) {
    await new Promise((done) => setTimeout(done, 250));
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      // Once more
    }
  }
}
