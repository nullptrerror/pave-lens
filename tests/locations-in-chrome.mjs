// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

// One generated page with enough untagged text locations for three groups.
// Keeping the recipe here avoids storing a large document or report fixture.
export async function checkLocations(frame, until) {
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  const one = (selector) => doc.querySelector(selector);
  const failures = [];
  const check = (ok, message) => { if (!ok) failures.push(message); };
  const press = async (key) => {
    const response = await fetch('/key/' + key, { method: 'POST' });
    if (!response.ok) throw new Error('Could not send ' + key);
  };
  frame.style.width = '1400px';
  frame.style.height = '1000px';
  const text = Array.from({ length: 123 }, (_, n) =>
    `BT /F 10 Tf ${40 + 180 * (n % 3)} ${755 - 17 * Math.floor(n / 3)} Td (Line ${n + 1}) Tj ET\n`,
  ).join('');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.7\n';
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((object, i) => {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  pdf += xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n';
  const files = new win.DataTransfer();
  files.items.add(new win.File([pdf], 'locations.pdf', { type: 'application/pdf' }));
  const open = one('#pdfFileInput');
  open.files = files.files;
  open.dispatchEvent(new win.Event('change'));
  await until(() => one('#page-container-1 canvas') && one('.issue-card'));
  const input = one('#filterInput');
  input.value = 'content-tagging/untagged-text';
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  const group = one('.occurrences-container');
  if (!group || !group.querySelector('.more')) throw new Error('Expected three batches of untagged text locations');
  const pills = () => [...group.querySelectorAll('[data-occ-idx]')];
  const focused = () => doc.activeElement?.getAttribute('data-occ-idx');
  const selected = () => group.querySelector('[aria-pressed=true]')?.getAttribute('data-occ-idx');
  const stops = () => [...group.querySelectorAll('button')].filter((button) => button.tabIndex === 0);
  check(pills().length === 60 && stops().length === 1, 'The first batch has one Tab stop');
  one('#tab-violations').focus();
  await press('BracketLeft');
  check(selected() === '122', 'Previous reveals the last location beyond the first batch');
  await press('BracketRight');
  check(selected() === '0', 'Next wraps and restores the first batch');
  pills()[0].focus();
  await press('End');
  await press('Enter');
  check(focused() === '60' && pills().length === 60 && stops().length === 1,
    'Expanding shows one bounded batch and focuses the next location');
  if (pills().length !== 60 || focused() !== '60') return failures;
  await press('Enter');
  check(selected() === '60', 'Pressing Enter selects the absolute location');
  const list = one('#issueList').getBoundingClientRect();
  const target = doc.activeElement.getBoundingClientRect();
  const outline = win.getComputedStyle(doc.activeElement);
  const offset = parseFloat(outline.outlineOffset) + parseFloat(outline.outlineWidth);
  check(target.top - offset >= list.top && target.bottom + offset <= list.bottom,
    'The first focus outline after changing batches is entirely visible');
  await press('Home');
  await press('Enter');
  check(focused() === '59' && pills().length === 60, 'Previous returns to the preceding location');
  await press('End');
  await press('Enter');
  check(selected() === '60', 'Returning restores the selected state');
  await press('End');
  await press('Enter');
  check(focused() === '120' && pills().length === 3, 'Only the final three locations are shown');
  await press('End');
  await press('Enter');
  check(selected() === '122', 'The last location is selectable');
  await press('BracketRight');
  check(selected() === '0' && focused() === '0', 'Changing batches preserves keyboard focus');
  await press('BracketRight');
  check(selected() === '1' && focused() === '1', 'Shortcuts move focus within a batch when a location has focus');
  await press('Tab');
  check(!group.contains(doc.activeElement), 'A single Tab leaves a long finding');
  return failures;
}
