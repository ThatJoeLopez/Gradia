# Gradia file formats: `.gradia` and `.gradia-pack` (version 1)

Both are UTF-8 JSON, so they are easy to read, diff, generate and share. Readers must ignore unknown fields.
The reference implementation is `core/codecs/gradia.js`, with `core/gradient.js` for the model.

## `.gradia`: one gradient

```json
{
  "format": "gradia",
  "version": 1,
  "id": "m3x9k2-4f7a1c",
  "name": "Sunset Strip",
  "category": "Warm/Evening",
  "tags": ["sunset", "warm"],
  "credit": "Studio X",
  "author": "",
  "license": "CC-BY-4.0",
  "interpolation": "srgb",
  "colorStops": [
    { "pos": 0,    "color": [0.2, 0.05, 0.3], "mid": 0.5 },
    { "pos": 0.45, "color": [0.95, 0.3, 0.3], "mid": 0.4 },
    { "pos": 1,    "color": [1, 0.85, 0.4],   "mid": 0.5 }
  ],
  "alphaStops": [
    { "pos": 0, "alpha": 1, "mid": 0.5 },
    { "pos": 1, "alpha": 1, "mid": 0.5 }
  ],
  "created": "2026-12-03T10:00:00.000Z",
  "modified": "2026-12-03T10:05:00.000Z",
  "source": { "format": "grd", "file": "brand.grd" }
}
```

| Field | Required | Meaning |
|---|---|---|
| `format` | yes | `"gradia"` |
| `version` | yes | `1`. A reader that meets a newer version reads what it can and warns. |
| `colorStops` | yes | At least one stop. `pos` is 0–1. `color` is sRGB `[r, g, b]`, 0–1, non-linear (as shown on screen). |
| `alphaStops` | no | Opacity stops, separate from color stops (as in After Effects and Photoshop). Omitted means fully opaque. `alpha` is 0–1. |
| `mid` | no | Midpoint of the segment that **starts** at this stop, 0.01–0.99 of the way to the next stop (default 0.5). The blend factor is `t^(ln 0.5 / ln mid)`, the same curve as Photoshop, After Effects and CSS color hints. |
| `interpolation` | no | `srgb` (default; matches After Effects), `linear` (linear-light RGB), `oklab`, `oklch` (hue takes the shorter way round), `hsl`. Targets that only blend in RGB receive extra stops so the result looks the same. |
| `id` | no | Stable identifier, unique within a library. Generated if missing. |
| `name`, `category`, `tags`, `credit`, `author`, `license` | no | Metadata. `category` is a folder path with `/` separators. |
| `created`, `modified` | no | ISO 8601 timestamps. |
| `source` | no | Where it came from (import format and file, or the After Effects target it was captured from). |

Stops are sorted by `pos`. Two stops at the same `pos` make a hard edge. Before the first stop and after the last, the
gradient holds the end colors.

## `.gradia-pack`: many gradients in one file

```json
{
  "format": "gradia-pack",
  "version": 1,
  "name": "Brand gradients",
  "author": "Studio X",
  "license": "Internal use",
  "description": "Optional text",
  "created": "2026-12-03T10:00:00.000Z",
  "presets": [ { "format": "gradia", "version": 1, "name": "…", "colorStops": [ … ] } ]
}
```

Each entry in `presets` is a `.gradia` object. Pack-level `author` and `license` apply to presets that leave them
empty. On import, a pack's own `category` paths are kept under **My Library › Imported**.

## Library folder layout

A library is a plain folder, so it works on a network drive or a synced folder with no server:

```
<Library>/
  Warm/
    Evening/
      sunset-strip--4f7a1c.gradia      <name slug>--<last 6 characters of id>.gradia
  .gradia-trash/                       deleted presets (recoverable by hand)
```

- The **folder on disk is the truth** for a preset's category, so moving files by hand works.
- Writes are atomic: Gradia writes a temporary file in the same folder, then renames it.
- **Concurrent edits** (shared folders): if a file changed on disk since Gradia loaded it, Gradia keeps the other
  person's version and saves its own as "<name> (conflict copy)". Nothing is overwritten silently.
- Two people saving the same name never collide, because the file name includes the id.
- Favorites and recents are per user (`%APPDATA%\Gradia\state.json` on Windows), not stored in the shared folder.

## Other formats Gradia reads and writes

| Format | Import | Export | Notes |
|---|---|---|---|
| CSS | `linear-`, `radial-`, `conic-gradient` (and `repeating-`), named and hex colors, `rgb()`, `hsl()`, `hwb()`, `oklab()`, `oklch()`, `transparent`, two-position stops, color hints (become midpoints), `in <space>` | `:root` custom properties `--gradia-<name>` (linear, radial or conic) | Stops in px/em cannot become positions; those gradients are skipped with that reason. |
| SVG | `linearGradient`/`radialGradient`, `stop-opacity`, `style=""`, `href` inheritance, Inkscape labels | One gradient per preset plus swatches | Midpoints and blend spaces are baked into extra stops. |
| Photoshop `.grd` | Version 5 (descriptor) and version 3. RGB, HSB, CMYK, Grayscale and Lab colors; midpoints; opacity stops | Version 5, RGB | Noise gradients and Book (spot) colors are skipped, with the reason given. |
| After Effects `.ffx` | Colorama palettes and native gradient data inside presets | — (Gradia makes presets internally to apply Colorama) | |
