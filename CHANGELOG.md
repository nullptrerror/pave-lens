# Changelog

Changes of the viewer that matter to the people who use [pave.nxf.ai](https://pave.nxf.ai). What is checked, and how, is in the [changelog of pave-core](https://github.com/nullptrerror/pave-core/blob/main/CHANGELOG.md).

## Unreleased

With [PAVE Core 0.5.0](https://github.com/nullptrerror/pave-core/releases/tag/v0.5.0), Lens shows four more warnings for a person to check: a sentence of a notice that is [marked as decoration](https://pave.nxf.ai/findings/artifact-text), a header or footer [without a label](https://pave.nxf.ai/findings/pagination-subtype), a [background tagged as a figure](https://pave.nxf.ai/findings/figure-background), and a [word tagged as a figure](https://pave.nxf.ai/findings/drawn-text). They do not change PDF/UA or WCAG results.

The example on [the page about PAVE](https://pave.nxf.ai/about) checks a whole folder now. The old one did not work in PowerShell and cmd.

With [PAVE Core 0.4.1](https://github.com/nullptrerror/pave-core/releases/tag/v0.4.1), Lens highlights a paragraph that may have slipped outside a numbered list. The [`list-tagging/continuation`](https://pave.nxf.ai/findings/list-tagging) warning shows the item numbers to check. It does not change PDF/UA or WCAG results.

The help pages for [missing titles](https://pave.nxf.ai/findings/document-title) and [titles hidden in the viewer](https://pave.nxf.ai/findings/title-display) now link to each other. Set the title first, then check the display setting and scan the exported PDF again.

The self-hosted viewer takes about 15 MB less space unpacked. Lens ships one copy of the AI Layout runtime and still loads it only when you choose a local model.

## 0.3.2

### See the entire finding

Open a finding in **Page Context** to see the full highlighted area with room for nearby text. This helps with long lines and tables. Small selections still open at up to 4× magnification.

Use **+** or **−** for detail. Lens keeps your chosen zoom as you move between findings in the same tab. Choose **Fit** to return to automatic sizing. The isolated view remembers its own zoom.

Switching highlights quickly or resizing the window during a redraw no longer leaves an old preview over the new selection.

This viewer release uses [PAVE Core 0.4.0](https://github.com/nullptrerror/pave-core/releases/tag/v0.4.0).

## 0.3.1

The viewer uses [PAVE Core 0.4.0](https://github.com/nullptrerror/pave-core/releases/tag/v0.4.0).

- Contrast findings are grouped by line. The sample with problems now shows five findings, one for each problem.
- The viewer now flags tables of contents tagged as ordinary paragraphs. Open **Why it matters, and how to fix it** to see what to review and try an example PDF.
- Open the [link color example](https://pave.nxf.ai/?example=link-color-similar) and press `[` or `]` to move through its eight links.

Catch up on [keyboard navigation, faster PDF previews and copying a finding](https://github.com/nullptrerror/pave-lens/releases/tag/v0.3.0) in Lens 0.3.0.

## 0.3.0

Find the right page faster, move through a long report with the keyboard and copy a single finding for a teammate. This viewer uses [PAVE Core 0.3.1](https://github.com/nullptrerror/pave-core/releases/tag/v0.3.1).

### Find and review a problem

- Search for a rule, a reference or text quoted from the PDF. **Clear filters** restores the full list.
- Use the arrow keys to move between tabs, locations and pages. Press `[` or `]` to step through a finding. Long lists show up to 60 locations at a time and keep the selection in view.
- On small screens, use **View PDF** and **Back to report** to switch between a finding and the page. The page fits the screen until you change the zoom.
- Choose **Copy summary** for JSON with the rule, count, up to ten page numbers and a guidance link. It omits the filename and individual excerpts. If the browser blocks copying, use the selected text and press Escape to return to the button.

### Faster previews and clearer navigation

- Large PDFs draw the pages in view and their neighbors first. You can still jump to any finding in the report.
- Zoom keeps the selected page in view. Inspecting a table that spans pages shows the part you chose.
- Opening a new PDF clears the previous report even if the new file fails to open.

### Learn and report problems

- Read [how to check a PDF](https://pave.nxf.ai/about) and [how to fix each finding](https://pave.nxf.ai/findings). Most guidance pages include an example you can open in the viewer.
- Compare the two sample PDFs to see five common problems and their corrections. Use the reporting form if a result looks wrong.

## 0.2.1

It has the checks of [pave-core 0.3.0](https://github.com/nullptrerror/pave-core/releases/tag/v0.3.0).

### What is better

- **Untagged files have shorter lists.** Text that is not tagged or has no language, and body text that is marked as an artifact, is listed once for each line, not for each piece that the file paints. The finding quotes the text.
- Form fields outside the structure tree are named.

## 0.2.0

The first release with a zip file, to host the viewer yourself. It has the checks of [pave-core 0.2.1](https://github.com/nullptrerror/pave-core/releases/tag/v0.2.1).

### What is new

- **PDF/UA-2:** files that declare it are checked against it, and the score, the badges and the exports name it.
- **What could not be checked is shown** in grey, in the list, on the page and in the map of the pages. Such a document never shows 100 % or "passed".
- **What the WCAG result covers** can be opened below the score. It names the criteria that a person still has to check.
- **Each finding names the clause of the standard** behind it, also in the exports. The filter finds it, for example "13-004".
- Links to the source, to what is new, and to a form for problems are at the bottom of the page, with the versions of the viewer and of the checks.

### What is better

- A finding says what it is about: the structure element, the font, the address of a link, or the text.
- An element that goes on over several pages has its box on each of them.
- The website contains the licences of all its libraries, in the folder `licenses`.

## 0.1.0

The first public version.
