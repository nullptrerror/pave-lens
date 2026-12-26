# Contributing

Thank you for your help.

## Report a problem

[Open an issue](https://github.com/nullptrerror/pave-lens/issues/new/choose). If a finding is wrong or missing, the place for it is [pave-core](https://github.com/nullptrerror/pave-core/issues/new/choose), which has the checks. Issues are public, so **do not attach a file with personal or confidential content**.

## Build and test

You need Node.js 22 or newer.

```sh
npm ci
npm run dev          # http://localhost:6969

npm run typecheck
npm test
npm run build
node tests/viewer-in-chrome.mjs [path of Chrome]
```

To try a change of the engine, build its npm package in `pave-core` and run `npm link @nxf/pave-core`. Do not commit the link.

## Correct a page about a problem

The texts of [the pages about problems](https://pave.nxf.ai/findings) are in `pave-core`: [why each problem matters](https://github.com/nullptrerror/pave-core/blob/main/docs/findings-why.json) and [how to fix it](https://github.com/nullptrerror/pave-core/blob/main/docs/findings-fixes.json). You can change them there in the browser, without any code. `build/update-findings.mjs` brings them here.

## Pull requests

- The viewer has to work with a keyboard, a screen reader, large text and without colours, like the documents that it checks.
- Nothing may leave the computer of the user: no analytics, no fonts or scripts from elsewhere.
- Add a line to `CHANGELOG.md`, below a heading `## Unreleased`, if users will notice the change.
- Give the title the form `fix(lens): ...` or `feat(lens): ...` ([Conventional Commits](https://www.conventionalcommits.org)), because it becomes the commit message.

Your contribution gets the licence of the project, the [Mozilla Public License 2.0](LICENSE).
