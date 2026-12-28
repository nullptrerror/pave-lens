# PAVE Lens: accessibility checker for PDFs, in the browser

[![Open the checker](https://img.shields.io/badge/open-pave.nxf.ai-6f42c1)](https://pave.nxf.ai)
[![Checks of the main branch](https://github.com/nullptrerror/pave-lens/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nullptrerror/pave-lens/actions/workflows/ci.yml)
[![Newest release](https://img.shields.io/github/v/release/nullptrerror/pave-lens?label=release)](https://github.com/nullptrerror/pave-lens/releases/latest)
[![Licence: MPL-2.0](https://img.shields.io/badge/licence-MPL--2.0-blue)](LICENSE)

Checks the accessibility of a PDF in your browser, against PDF/UA-1, PDF/UA-2 and WCAG 2.2 AA, and shows each problem on the page. [What the ADA, Section 508 and other laws ask for](https://pave.nxf.ai/about).

**Open it: [pave.nxf.ai](https://pave.nxf.ai).** There is nothing to install, and the file never leaves your computer.

[![PAVE Lens with an open document. The list on the left names its problems, such as a figure without an alternative text, and the page on the right has a box around each.](docs/viewer.png)](https://pave.nxf.ai)

## What it does

- **Finds problems** with [`@nxf/pave-core`](https://www.npmjs.com/package/@nxf/pave-core), and names the clause of the standard behind each.
- **Shows where they are:** a box on the page, the structure element, and a map of all pages.
- **Says what is left to do:** the parts of the document that could not be checked, and the WCAG criteria that a person has to judge.
- **Copy summary** on a finding gives you JSON for a task or chat. It includes the rule, status, references, count, up to ten affected page numbers, the number of other pages and a link to guidance. It leaves out the filename, excerpts and individual locations. Review the summary before sharing it. If clipboard access fails, copy the selected text manually and press Escape to return to the button.
- **Exports** the result as HTML to print or send, as CSV for a spreadsheet, or as JSON.
- **Search findings** by rule, description, reference or text quoted from the PDF. **Clear filters** brings all findings back.
- **Use the keyboard.** Tab moves between groups. Left and Right move through tabs, locations or pages. Home and End jump to the first and last items. Press Enter to choose a location.
- **Shortcuts** include `/` to search, `[` and `]` to step through locations, `+` and `-` to zoom, `0` to fit the page width and Escape to clear the selection.
- **Finds headings, tables and other parts** on the picture of a page, if you load one of the optional [models](https://github.com/nullptrerror/pave-core/releases/tag/models-v1). They also run in the browser.

Findings with more than 60 locations show one group at a time. Use the arrow keys to reach **Next** or **Previous**, then press Enter. The `[` and `]` shortcuts move directly between locations, including across groups.

The report covers the whole PDF as soon as the scan finishes. To keep zooming and scrolling fast, the preview draws only the pages in view and their immediate neighbors. Optional layout analysis still processes every page.

To check many files, or files in a build, use the [command line program](https://github.com/nullptrerror/pave-core#get-it).

## Host it yourself

Each [release](https://github.com/nullptrerror/pave-lens/releases) has a zip file with the finished website. Unpack it and serve the folder with any web server. Two headers let the optional models use several processor cores; `_headers` in the folder lists them in the form that Cloudflare Pages and Netlify read:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

## Develop

```sh
npm ci
npm run dev          # http://localhost:6969

npm run typecheck
npm test
npm run build
node tests/viewer-in-chrome.mjs    # checks navigation, samples and example PDFs in Chrome
```

**A result is wrong, or you do not know how to fix a finding?** [Send the PDF](https://github.com/nullptrerror/pave-core/issues/new?template=1-pdf.yml) to pave-core, which has the checks.

`node build/samples/make-samples.mjs [chrome]` makes the two samples again. [CONTRIBUTING.md](CONTRIBUTING.md) has more, and [docs/brand.md](docs/brand.md) is about the logo.

## How a version is published

- **The website:** Cloudflare Pages builds each commit on `main` and publishes it on [pave.nxf.ai](https://pave.nxf.ai). A pull request gets a preview of its own.
- **A release:** raise the version in `package.json` and `package-lock.json`, give the section `Unreleased` of [CHANGELOG.md](CHANGELOG.md) the version as its title, and push a tag such as `v0.2.1` on the merged commit. The workflow `Release` then builds the zip file and writes the notes.

## Licence

Copyright 2026 Matias Miranda Noriega (NullPtrError). Licensed under the [Mozilla Public License 2.0](LICENSE) (`MPL-2.0`). The website and the zip file have the licences of the libraries in the folder `licenses`.
