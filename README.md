# Face Program Generator

Writes a ready-to-run face milling program for the Mazak or the Big Mills,
in the same layout as the Bolt Slot Generator's milling output.

- Face mill is always Tool 1: pick 3", 4" or 6". Spindle speed comes from SFM
  (default 450) and the face mill size; feed defaults to 60 IPM.
- Every pass starts with the whole cutter off the stock (cutter radius plus the
  approach clearance), rapids to Z.250 above the stock, then feeds down. It never
  rapids or plunges onto the part.
- The last pass hangs past the far edge so no lip is left. A finish pass is one
  level at full depth.
- Depth is either Step down (roughing levels to the stock you remove, plus an
  optional finish pass) or Single pass at Z0, for lowering G54 Z and running the
  same program again for each cut.
- Every coordinate carries a decimal point.
- Program numbers 8000 to 9999 are refused (control macro range).

## Layout

- `src/facing.js` writes the program, `src/format.js` formats numbers,
  `src/parse.js` reads a program back for the preview and the tests.
- `web/template.html` is the page; `web/build.mjs` inlines the code into
  `dist/index.html`.
- `tests/facing.test.js` checks a grid of every option, 20,000 random jobs and
  bad inputs on both machines.

## Run

```
npm test
npm run build
```

Pushing to `main` runs the tests, builds the page and deploys it to the
`gh-pages` branch for GitHub Pages.
