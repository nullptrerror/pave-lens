// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// The built viewer, PDF.js and accessibility worker are real. Only the optional
// model is replaced, so CI can inspect its input without downloading any weights.
export async function checkPreview(frame, until) {
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  const one = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const failures = [];
  const check = (ok, message) => { if (!ok) failures.push(message); };
  const choose = (input, file) => {
    const data = new win.DataTransfer();
    data.items.add(file);
    input.files = data.files;
    input.dispatchEvent(new win.Event('change'));
  };
  const canvas = (n) => one('#page-container-' + n + ' canvas');
  const boxes = (n) => all('#overlay-page-' + n + ' .violation-bbox');
  const jump = (n) => one('[data-page-target="' + n + '"]').click();
  const viewer = one('#viewerContainer');
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    const view = viewer.getBoundingClientRect();
    return rect.bottom > view.top && rect.top < view.bottom;
  };
  const pdf = await (await fetch('/examples/notice-running-headers.pdf')).arrayBuffer();
  choose(one('#pdfFileInput'), new win.File([pdf], 'headers.pdf', { type: 'application/pdf' }));
  await until(() => canvas(1) && one('#page-container-11'));
  const firstPixels = canvas(1).toDataURL();
  const firstBoxes = one('#overlay-page-1').innerHTML;
  check(all('.pdf-page-canvas').length <= 3 && !canvas(11), 'Opening an 11-page PDF defers distant pages');
  one('#tab-raw-json').click();
  const report = one('#rawJsonViewer').textContent;
  const parsed = JSON.parse(report);
  check(parsed.document.pages === 11 && parsed.issues[0].occurrences.length === 22,
    'The full report is available before visiting other pages');
  one('#tab-violations').click();
  one('.occurrence-pill[data-occ-idx="21"]').click();
  await until(() => canvas(11) && boxes(11).length === 2);
  check(visible(one('#overlay-page-11 .highlighted')), 'A distant finding reveals its exact box');
  check(!canvas(1) && all('.pdf-page-canvas').length <= 3, 'Jumping releases the old canvas');
  one('[data-action=clear]').click();
  const search = one('#filterInput');
  search.value = 'no match';
  search.dispatchEvent(new win.Event('input'));
  jump(6);
  await until(() => canvas(6));
  check(!boxes(6).length, 'A newly rendered page respects the current filter');
  one('#clearFiltersBtn').click();
  check(boxes(6).length === 2, 'Restoring filters restores the boxes');
  viewer.scrollTop = 0;
  await until(() => canvas(1));
  check(firstPixels === canvas(1).toDataURL() && firstBoxes === one('#overlay-page-1').innerHTML,
    'Returning by scrolling restores the same pixels and finding geometry');
  const originalWidth = canvas(1).width;
  for (let i = 0; i < 3; i++) one('#zoomInBtn').click();
  await until(() => all('.pdf-page-canvas').some((el) => el.width > originalWidth));
  check(canvas(1) && visible(canvas(1)), 'Zoom follows manual scrolling, even after a page jump');
  one('.occurrence-pill[data-occ-idx="0"]').click();
  const width = canvas(1).width;
  for (let i = 0; i < 3; i++) one('#zoomInBtn').click();
  await until(() => canvas(1)?.width > width);
  check(visible(one('#overlay-page-1 .highlighted')), 'Zoom keeps a selected header at the top edge in view');
  viewer.scrollTop = viewer.scrollHeight;
  await until(() => canvas(11));
  const lastWidth = canvas(11).width;
  one('#zoomOutBtn').click();
  await until(() => all('.pdf-page-canvas').some((el) => el.width < lastWidth));
  check(canvas(11) && visible(canvas(11)), 'Zoom follows the reader after scrolling away from a selected box');
  one('[data-action=clear]').click();
  jump(11);
  jump(3);
  jump(8);
  await until(() => canvas(8));
  check(visible(canvas(8)) && boxes(8).length === 2 && !canvas(11), 'The last jump wins');
  one('#tab-raw-json').click();
  check(one('#rawJsonViewer').textContent === report, 'The complete report stays unchanged across preview operations');

  const worker = win.Worker;
  const inputs = [];
  win.Worker = class extends win.EventTarget {
    async postMessage({ id, type, fileName, pageNumber, tensor }) {
      const reply = { id, fileName, type: 'loaded', provider: 'wasm', wasmThreads: 1, bytes: 1, loadMs: 1 };
      if (type === 'infer') {
        const digest = await crypto.subtle.digest('SHA-256', tensor);
        inputs.push([pageNumber, tensor.length, new Uint8Array(digest).join(',')]);
        if (inputs.length === 12) one('#zoomOutBtn').click();
        reply.type = 'result';
        reply.detections = [{ label: 'P', score: 0.9, letterbox: [0.3, 0.3, 0.6, 0.6] }];
      }
      this.dispatchEvent(new win.MessageEvent('message', { data: reply }));
    }
  };
  try {
    one('#tab-ai-layout').click();
    choose(one('#aiModelFileInput'), new win.File(['x'], 'test.onnx'));
    await until(() => !one('#aiRunPagesBtn').disabled);
    one('#aiRunPagesBtn').click();
    await until(() => !one('#aiRunPagesBtn').disabled);
    check(inputs.length === 11 && inputs.every(([n, size], i) => n === i + 1 && size === 15 * 512 * 512),
      'Layout analysis receives a full input tensor for each page, including offscreen pages');
    check(all('.pdf-page-canvas').length <= 3, 'Layout analysis does not keep every page in the preview');
    one('.ai-det-card')?.click();
    await until(() => canvas(1));
    check(visible(canvas(1)) && one('#overlay-page-1 .ai-layout-bbox.selected'),
      'A layout result reveals a previously unloaded page');
    one('#aiRunPagesBtn').click();
    await until(() => !one('#aiRunPagesBtn').disabled);
    check(inputs.length === 22 && JSON.stringify(inputs.slice(0, 11)) === JSON.stringify(inputs.slice(11)),
      'Changing the visible pages and zoom during analysis preserves all model inputs');
  } finally {
    win.Worker = worker;
  }

  const mixed = await (await fetch('/examples/reading-order-other.pdf')).arrayBuffer();
  jump(10);
  await Promise.resolve();
  choose(one('#pdfFileInput'), new win.File([mixed], 'rotated.pdf', { type: 'application/pdf' }));
  await until(() => canvas(1) && all('.pdf-page-container').length === 5);
  jump(4);
  await until(() => canvas(4));
  const rotated = one('#page-container-4');
  check(visible(rotated) && rotated.clientWidth > rotated.clientHeight &&
    Math.abs(rotated.clientWidth - canvas(4).width) <= 1 && Math.abs(rotated.clientHeight - canvas(4).height) <= 1,
    'A rotated page replaces the estimated dimensions with its actual size');
  check(!canvas(10) && !one('.ai-layout-bbox') && all('.pdf-page-container').length === 5,
    'A late paint from the previous document cannot reappear');
  return failures;
}
