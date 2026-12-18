# Third-Party Notices

`dsh-terminal-pro` bundles the following MIT-licensed packages into
`src/client.js` (xterm.js core and its add-ons, plus the ligature helper
dependencies pulled in by `@xterm/addon-ligatures`). `react` is not bundled;
it is provided by the DSH Web client at runtime. Build and test tools are not
shipped in the runtime bundle.

| Package | Version | License |
| --- | --- | --- |
| `@xterm/xterm` | 6.0.0 | MIT |
| `@xterm/addon-fit` | 0.11.0 | MIT |
| `@xterm/addon-webgl` | 0.19.0 | MIT |
| `@xterm/addon-search` | 0.16.0 | MIT |
| `@xterm/addon-unicode11` | 0.9.0 | MIT |
| `@xterm/addon-web-links` | 0.12.0 | MIT |
| `@xterm/addon-clipboard` | 0.2.0 | MIT |
| `@xterm/addon-image` | 0.9.0 | MIT |
| `@xterm/addon-ligatures` | 0.10.0 | MIT |
| `react` (peer/runtime, not bundled) | 19.3.1 | MIT |
| `esbuild` (dev) | 0.25.12 | MIT |

The xterm.js packages are copyright (c) The xterm.js authors. React is
copyright (c) Meta Platforms, Inc. and affiliates. esbuild is copyright
(c) Evan Wallace. Full license texts are available in the respective
`node_modules/<package>/LICENSE` files after `npm install`.

Ligature font inspection may additionally load `font-ligatures` and
`font-finder` at build time through `@xterm/addon-ligatures` (MIT); in the
browser bundle their Node-only filesystem paths are stubbed and unused.
