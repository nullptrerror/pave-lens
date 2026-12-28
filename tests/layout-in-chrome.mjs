// Copyright 2026 Matias Miranda Noriega (NullPtrError)
// SPDX-License-Identifier: MPL-2.0

/** Load a local file and run the real layout worker on the open example. */
export async function checkLayout(frame, until) {
  // A synthetic 170-byte ONNX graph (IR 8, opset 13). For a float input x[1,15,512,512],
  // y = Mul(ReduceMax(x), [[0,0,0,0,0,1,0,0,80,100,400,240]]). A white pixel
  // gives one Table at 100%. An all-zero input gives no detection.
  const model = atob(
    'CAhCAhANOqEBChEKAXgSAWEiCVJlZHVjZU1heAoOCgFhCgFiEgF5IgNNdWwSA2JveCo7CAEIDBAB' +
    'QgFiSjAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAoEIAAMhCAADIQwAAcENaHQoB' +
    'eBIYChYIARISCgIIAQoCCA8KAwiABAoDCIAEYhsKAXkSFgoUCAESEAoCCAEKAggBCgIIAQoCCAw=',
  );
  const doc = frame.contentDocument;
  const input = doc.getElementById('aiModelFileInput');
  const run = doc.getElementById('aiRunPagesBtn');
  const files = new DataTransfer();
  files.items.add(new File([Uint8Array.from(model, (c) => c.charCodeAt(0))], 'table.onnx'));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  const status = () => doc.getElementById('aiModelStatus').textContent;
  const failed = () => doc.querySelector('#aiModelStatus .ai-err');
  await until(() => failed() || !run.disabled);
  if (failed()) throw new Error(status());
  run.click();
  await until(() => failed() || !run.disabled);
  const tables = doc.querySelectorAll('.ai-det-card');
  if (failed() || !/1 page analyzed/.test(status()) || tables.length !== 1 ||
      tables[0].querySelector('.ai-det-name').textContent !== 'Table' ||
      tables[0].querySelector('.ai-det-score').textContent !== '100%') {
    throw new Error('Unexpected layout result: ' + status());
  }
  return status();
}
