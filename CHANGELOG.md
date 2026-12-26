# Changelog

Changes of the viewer that matter to the people who use [pave.nxf.ai](https://pave.nxf.ai). What is checked, and how, is in the [changelog of pave-core](https://github.com/nullptrerror/pave-core/blob/main/CHANGELOG.md).

## Unreleased

### What is new

- [How to check a PDF for accessibility](https://pave.nxf.ai/about): what is checked, what the laws ask for, and answers to common questions.
- **[A page for each problem](https://pave.nxf.ai/findings)** that a PDF can have: why it matters to a reader, how to fix it, which clause asks for it, and how common it is. Each finding in the list leads to its page, and most pages open an example file in the checker.
- A link to a form for PDFs that are judged wrongly.

### What is better

- The samples are a page that one can read, with five problems and without any.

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
