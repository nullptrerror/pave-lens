// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// Runs inside the Chrome harness, with the built app and its actual worker.
export async function checkNavigation(frame, until, scan) {
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  const one = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const failed = [];
  const check = (ok, message) => { if (!ok) failed.push(message); };
  const key = (key, extra) => doc.activeElement.dispatchEvent(
    new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }),
  );
  const search = (value) => {
    one('#filterInput').value = value;
    one('#filterInput').dispatchEvent(new win.Event('input', { bubbles: true }));
  };
  const resize = async (width, height) => {
    frame.style.width = width + 'px';
    frame.style.height = height + 'px';
    await new Promise((done) => win.requestAnimationFrame(() => win.requestAnimationFrame(done)));
  };
  const fits = (el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1;
  await resize(320, 640);
  check(one('#emptyHeroCard').getBoundingClientRect().right <= 320, 'Start screen fits on a phone');
  const open = one('#pdfFileInput');
  check(all('button, input, a[href]').find((el) => el.getClientRects().length && el.tabIndex >= 0) === open,
    'Open PDF is the first keyboard action on the start screen');
  open.focus();
  check(fits(one('.actions')), 'Keyboard focus on Open PDF does not widen the action bar');
  await scan('loadIssueSampleBtn', (text, boxes) => /failed/.test(text) && boxes > 0);
  const viewer = one('#viewerContainer');
  check(Number(one('#issueCountBadge').textContent) ===
    Number(one('#failedFilterCount').textContent) + Number(one('#warningFilterCount').textContent),
    'The findings total matches the sample status counts');
  check(one('#issueList').clientHeight > 100 && fits(one('.sidebar')), 'Findings are readable at 320px');
  check(viewer.clientWidth >= 280 && viewer.clientHeight > 150, 'Preview is reachable at 320px');
  check(fits(one('#viewerToolbar')), 'Viewer controls fit a phone');
  check(fits(viewer), 'The first page opens at a readable fit on a phone');
  check(one('#tab-violations') === doc.activeElement, 'Opening a file moves focus to the report');

  const tab = (name) => one('#tab-' + name);
  const activeTab = (name) => {
    const button = tab(name);
    return doc.activeElement === button && button.ariaSelected === 'true' &&
      all('[role=tab]').filter((t) => t.tabIndex === 0).length === 1 && button.tabIndex === 0 &&
      !doc.getElementById(button.getAttribute('aria-controls')).hidden;
  };
  tab('violations').focus();
  key('ArrowLeft');
  check(activeTab('raw-json') && one('#rawJsonViewer').textContent.includes('open-day-with-problems'), 'Left wraps to the JSON report');
  key('ArrowRight');
  check(activeTab('violations'), 'Right wraps to findings');
  key('End');
  check(activeTab('raw-json'), 'End selects the last tab');
  key('Home');
  check(activeTab('violations'), 'Home selects the first tab');
  doc.documentElement.dir = 'rtl';
  key('ArrowLeft');
  check(activeTab('ai-layout'), 'Arrows follow the reading direction');
  doc.documentElement.dir = 'ltr';
  tab('violations').click();
  tab('violations').focus();
  key('/', { isComposing: true });
  check(doc.activeElement === tab('violations'), 'Text composition does not trigger a shortcut');
  key('/');
  check(doc.activeElement === one('#filterInput'), 'Slash focuses search');
  search('example.org/garden');
  check(all('.issue-card').length === 1 && one('.issue-id').textContent.startsWith('link-'), 'Search includes quoted PDF text');
  check(one('#issueCountBadge').textContent === '1 of 5', 'The count describes the filtered findings');
  search('');

  const first = one('.issue-card');
  check(first.querySelector('button.issue-header'), 'The finding itself is a keyboard button');
  first.querySelector('.occurrence-pill').focus();
  first.querySelector('.occurrence-pill').click();
  check(one('#preview').contains(doc.activeElement) && one('#selectionActions').getBoundingClientRect().top >= 0,
    'Selecting a location on a phone brings focus and controls to the preview');
  all('.issue-card')[1].querySelector('.occurrence-pill').click();
  check(all('.occurrence-pill.active').length === 1, 'Changing findings clears the old occurrence');
  one('#failedFilterToggle').click();
  check(!one('#activeSelectionInfo strong') && !one('.highlighted'), 'Hiding a finding clears its selection');
  search('no match');
  check(!one('.issue-card') && !one('.violation-bbox'), 'Empty filters hide findings and boxes together');
  one('#clearFiltersBtn')?.click();
  check(one('#failedFilterToggle').checked && one('#filterInput').value === '' &&
    one('.issue-card') && one('.violation-bbox'), 'One action restores both search and status filters');
  search('text-contrast');
  check(all('.occurrence-pill').length === 1, 'Contrast is grouped by line in the sample');

  const pick = (file) => {
    const files = new win.DataTransfer();
    files.items.add(file);
    open.files = files.files;
    open.dispatchEvent(new win.Event('change'));
  };
  // The link color example has multiple locations on the same page.
  const links = await (await fetch('/examples/link-color-similar.pdf')).arrayBuffer();
  pick(new win.File([links], 'links.pdf', { type: 'application/pdf' }));
  await until(() => one('#page-container-1 canvas') && one('.issue-id')?.textContent === 'link-color/similar');
  const occurrenceButtons = all('.issue-card .occurrence-pill');
  check(occurrenceButtons.length === 8 && occurrenceButtons.filter((pill) => pill.tabIndex === 0).length === 1,
    'Tab leaves all eight links in one step');
  occurrenceButtons[0].focus();
  key('ArrowLeft');
  check(doc.activeElement === occurrenceButtons.at(-1), 'Arrow keys reach every occurrence');
  key('Home');
  check(doc.activeElement === occurrenceButtons[0], 'Home returns to the first occurrence');
  tab('violations').focus();
  key('[');
  const pills = all('.occurrence-pill');
  check(pills.length > 1 && pills.at(-1).classList.contains('active'), 'Previous starts at the last visible occurrence');
  const next = one('[data-step="1"]');
  next.focus();
  next.click();
  check(doc.activeElement === one('[data-step="1"]'), 'Next keeps keyboard focus');
  check(pills[0].classList.contains('active'), 'Next wraps to the first occurrence');
  one('[data-action=inspect]').click();
  await until(() => one('#inspectModal').open);
  const modal = one('#inspectModal .modal-window');
  check(win.getComputedStyle(one('#modalCanvasStage')).backgroundColor === 'rgb(255, 255, 255)',
    'Transparent PDF content opens on a white background like the original page');
  const pressed = () => all('#inspectModal .active[aria-pressed="true"]');
  check(pressed().length === 3, 'The view, background and zoom are announced');
  one('[data-bg=dark]').click();
  check(pressed().length === 3 && one('[data-bg=dark]').ariaPressed === 'true', 'The background choice updates its accessible state');
  one('[data-bg=white]').click();
  check(fits(modal) && (modal.scrollHeight <= modal.clientHeight || win.getComputedStyle(modal).overflowY === 'auto'),
    'Inspector controls and Close are reachable on a phone');
  one('#modalCloseBtn').click();
  one('[data-action=clear]').click();
  check(!one('.occurrence-pill.active') && !one('.issue-card.selected'), 'Clear removes all selection markers');
  check(doc.activeElement === one('.issue-header'), 'Clear returns focus to the finding');

  const phoneWidth = one('.pdf-page-container').clientWidth;
  await resize(1024, 700);
  await until(() => one('.pdf-page-container'));
  check(one('.pdf-page-container').clientWidth > phoneWidth, 'Automatic zoom follows the available width');
  for (let i = 0; i < 4; i++) one('#zoomInBtn').click();
  await until(() => one('.pdf-page-container'));
  await new Promise((done) => win.requestAnimationFrame(() => win.requestAnimationFrame(done)));
  check(all('.pdf-page-container').length === 1, 'Rapid zoom renders only the latest page');
  const zoomedWidth = one('.pdf-page-container').clientWidth;
  await resize(900, 700);
  check(one('.pdf-page-container')?.clientWidth === zoomedWidth, 'Resizing preserves manual zoom');
  viewer.scrollLeft = 0;
  check(one('.pdf-page-container').getBoundingClientRect().left >= viewer.getBoundingClientRect().left,
    'The left edge of a zoomed page can be reached');
  one('#zoomFitBtn').click();
  await until(() => one('.pdf-page-container'));
  check(fits(viewer), 'Fit width restores the whole page');
  await resize(1400, 1000);
  await until(() => one('.pdf-page-container'));
  check(one('.pdf-page-container').clientWidth > 800 && fits(viewer), 'Fit width also uses a larger preview');

  const twoPages = await (await fetch('/examples/place-table-two-pages.pdf')).arrayBuffer();
  one('[data-bbox-scope=single]').click();
  pick(new win.File([twoPages], 'جدول.pdf', { type: 'application/pdf' }));
  await until(() => one('#page-container-2 canvas'));
  check(one('[data-bbox-scope=all]').ariaPressed === 'true', 'A new document starts with all boxes visible');
  const otherBox = one('#overlay-page-2 .violation-bbox:not([id])');
  check(otherBox, 'The example has a table spanning two pages');
  if (otherBox) {
    otherBox.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    check(one('#modalPageNum').textContent === '2' && one('#selectionSummary').innerText.includes('Page 2'),
      'Inspecting the continuation of a table shows the page that was clicked');
    check(one('#modePageBtn').ariaPressed === 'true', 'Page context is active for the continuation');
    one('#modalCloseBtn').click();
    one('[data-action=clear]').click();
  }
  const pages = all('#pageHealthStrip button');
  check(pages.filter((button) => button.tabIndex === 0).length === 1, 'The page map takes one Tab stop');
  pages[0].focus();
  key('End');
  check(doc.activeElement === pages.at(-1), 'End reaches the last page');
  pages.at(-1).click();
  await until(() => one('#page-container-2').getBoundingClientRect().top < viewer.getBoundingClientRect().bottom);
  for (let i = 0; i < 4; i++) one('#zoomInBtn').click();
  await until(() => one('#page-container-2 canvas'));
  check(one('#page-container-2').getBoundingClientRect().top < viewer.getBoundingClientRect().bottom,
    'Zoom keeps the selected page in view');
  search('missing');
  tab('raw-json').click();
  check(one('#rawJsonViewer').textContent.includes('جدول.pdf'), 'The report names the new document');
  pick(new win.File(['invalid'], 'broken.pdf', { type: 'application/pdf' }));
  await until(() => /scan failed/i.test(one('#statusSummary').textContent));
  check(!open.value, 'The same file can be selected again after an error');
  check(!one('.issue-card') && !one('.pdf-page-container') && one('#complianceScorecard').hidden &&
    !one('#rawJsonViewer').textContent.includes('جدول.pdf'), 'A broken file never shows the previous report or preview');
  check(one('#filterInput').value === '' && one('#issueCountBadge').textContent === '0', 'New files start with fresh filters and counts');
  // A slow file read finishing after a second choice must not replace it.
  const delayed = new win.File(['pending'], 'earlier.pdf', { type: 'application/pdf' });
  let finish;
  delayed.arrayBuffer = () => new Promise((resolve) => { finish = resolve; });
  pick(delayed);
  await scan('loadCleanSampleBtn', (text) => /passed/.test(text));
  finish(await (await fetch('/samples/open-day-with-problems.pdf')).arrayBuffer());
  // Give the read's continuation a chance to change status before the next scan.
  await new Promise((done) => win.setTimeout(done, 0));
  check(/passed/.test(one('#statusSummary').innerText), 'Only the most recent file is checked');
  return failed;
}
