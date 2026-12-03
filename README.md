# Gradia

A gradient library panel for Adobe After Effects (2024 and later). With it you can:

- browse, search and organize gradients, with conic or linear disk thumbnails from 32 to 256 px;
- apply gradients to Colorama, Gradient Ramp, 4-Color Gradient, shape Gradient Fill/Stroke, and the Gradient Overlay / Outer Glow / Inner Glow layer styles;
- capture any of those back into the library from a layer;
- edit gradients with separate color and opacity stops, midpoints and blend spaces;
- import and export CSS, SVG, Photoshop `.grd` and the open `.gradia` format;
- share a team library through any shared folder, with no server.

## Repository layout

| Folder | What |
|---|---|
| `core/` | Host-independent JavaScript: gradient model and color math, After Effects binary formats (RIFX, Colorama, native gradient XML), codecs (CSS, SVG, GRD, .gradia), thumbnails, library store. Runs in Node, CEP and (later) UXP. |
| `host/` | ExtendScript that runs inside After Effects (`gradia.jsx`). |
| `ui/` | The CEP panel (HTML/CSS/JS). `ui/dev/` runs it in a normal browser for development and is never packaged. |
| `CSXS/` | CEP manifest. |
| `tests/` | `npm test`: unit tests against real sample files. |
| `tools/` | Build, sign, and Starter-pack extraction scripts. |
| `install/` | Customer install scripts (shipped next to the ZXP). |
| `docs/` | Feasibility and platform decision, format spec, install guide, build and sign, manual test checklist. |

## Quick start

```bash
npm test
```

```bash
npm run build
```

`npm run build` stages the extension in `dist/Gradia/`. To make the signed ZXP, run `tools\sign.bat` (Windows) or
`tools/sign.sh` (macOS) after creating your local, gitignored signing config. See
[docs/2026-12-03-build-and-sign.md](docs/2026-12-03-build-and-sign.md).

- Customers: [docs/2026-12-03-install-guide.md](docs/2026-12-03-install-guide.md)
- What is possible per target, and why CEP: [docs/2026-12-03-gradia-feasibility.md](docs/2026-12-03-gradia-feasibility.md)
- File formats: [docs/2026-12-03-gradia-format-spec.md](docs/2026-12-03-gradia-format-spec.md)
- Testing in After Effects: [docs/2026-12-03-manual-test-checklist.md](docs/2026-12-03-manual-test-checklist.md)

## License

Proprietary. See [LICENSE](LICENSE). Third-party material: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
