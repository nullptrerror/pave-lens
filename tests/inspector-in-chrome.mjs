// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// The 276 by 192 pt table is wider and taller than the inspector at 4x.
// Check the orange target outline on the rendered page, including after a key press.
export async function checkInspector(frame, until) {
  const doc = frame.contentDocument;
  const one = (selector) => doc.querySelector(selector);
  const failures = [];
  const check = (ok, message) => { if (!ok) failures.push(message); };
  const key = async (name) => {
    const response = await fetch('/key/' + name, { method: 'POST' });
    if (!response.ok) throw new Error('Could not send ' + name);
  };
  const dialog = one('#inspectModal');
  const canvas = one('#inspectCanvas');
  const ready = () => dialog.open && !canvas.hidden && one('#modalLoadingOverlay').hidden;
  const enter = async (button) => {
    button.focus();
    await key('Enter');
    await until(ready);
  };
  const wholeTarget = () => {
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    let left = width, top = height, right = 0, bottom = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 220 || data[i + 1] > 150 || data[i + 2] > 70) continue;
      const x = i / 4 % width;
      const y = Math.floor(i / 4 / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    return left > 5 && right < width - 5 && top > 5 && bottom < height - 5 &&
      right - left > width / 2 && bottom - top > height / 2;
  };
  frame.style.width = '320px';
  frame.style.height = '640px';
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const file = await (await fetch('/examples/table-tagging-beside.pdf')).arrayBuffer();
  const files = new DataTransfer();
  files.items.add(new File([file], 'table.pdf', { type: 'application/pdf' }));
  const input = one('#pdfFileInput');
  input.files = files.files;
  input.dispatchEvent(new Event('change'));
  await until(() => one('#page-container-1 canvas') && one('.issue-id')?.textContent === 'table-tagging/paragraphs');
  one('.occurrence-pill').click();
  const inspect = one('[data-action=inspect]');
  await enter(inspect);
  if (!wholeTarget()) throw new Error('Page context clipped the table outline at the initial zoom');
  const stage = one('#modalCanvasStage');
  check(canvas.clientWidth <= stage.clientWidth && canvas.clientHeight <= stage.clientHeight,
    'The inspector fits the phone screen');
  const fit = one('#modalFitBtn');
  check(fit.ariaPressed === 'true', 'Fit is announced as the initial page zoom');
  check(one('#modalZoomInBtn').offsetTop === one('[data-zoom="16"]').offsetTop,
    'Zoom in stays beside the presets on a phone');
  await enter(one('#modalZoomInBtn'));
  const two = one('#inspectModal [data-zoom="2"]');
  const four = one('#inspectModal [data-zoom="4"]');
  check(two.ariaPressed === 'true' && wholeTarget(), 'Zoom in moves from the fitted area to the next preset');
  await enter(one('#modalZoomInBtn'));
  check(four.ariaPressed === 'true' && !wholeTarget(), 'A second step magnifies the selected area');
  await enter(one('#modalZoomOutBtn'));
  check(two.ariaPressed === 'true', 'Zoom out returns to the preceding preset');
  await enter(four);
  one('#modalShowOverlay').click();
  one('#modalShowOverlay').click();
  await until(ready);
  await key('Escape');
  await until(() => !dialog.open);
  check(doc.activeElement === inspect, 'Escape returns focus to Inspect');
  one('[data-step="1"]').click();
  check(one('.occurrence-pill.active').dataset.occIdx === '1', 'The next inspection uses a different area');
  frame.style.width = '1100px';
  frame.style.height = '640px';
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  await enter(inspect);
  check(four.ariaPressed === 'true' && !wholeTarget(), 'Reopening preserves manual zoom after redraw and resize');
  await enter(fit);
  check(doc.activeElement === fit && fit.ariaPressed === 'true' && wholeTarget(), 'Fit restores the full area and keeps focus');
  check(canvas.clientHeight <= stage.clientHeight, 'A short desktop window shows the full inspector canvas');
  await key('Escape');
  await until(() => !dialog.open);
  return failures;
}
