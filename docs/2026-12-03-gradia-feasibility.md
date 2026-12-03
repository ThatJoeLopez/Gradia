# Gradia: feasibility and platform decision

Date: 2026-12-03. Scope: After Effects 2024 (24.x) through 2027, Windows 11 first, macOS supported.

## Platform: CEP panel (HTML/JS + ExtendScript), shipped as a signed ZXP

| Option | Verdict |
|---|---|
| **CEP** (HTML panel + Node + ExtendScript) | **Chosen.** Works in every After Effects version in scope, gives the panel full file access through Node (library folders, team folders, import/export, temp presets), and ships as the ZXP that was asked for. |
| UXP | Not used for 1.0. The gradient logic (`core/`) is plain JavaScript with no CEP dependency, so a later UXP panel can reuse it unchanged; only `ui/js/host.js` and the file access would change. |
| ScriptUI (.jsx only) | Rejected: no fast thumbnail grid, no real editor UI, no virtualized lists. |

Risks of CEP, and how Gradia handles them:

- **Adobe may retire CEP in a future version.** Mitigation: everything except the bridge is host-independent (`core/`), and covered by Node tests.
- **Unsigned panels do not load.** Mitigation: `tools/sign.bat` signs and verifies the ZXP with a timestamp, and the install scripts use Adobe's own installer.
- **Node must be enabled.** The manifest enables it (`--enable-nodejs --mixed-context`). If a host ever refuses it, the panel shows a clear message instead of a blank panel (`ui/js/boot.js`).

## What scripting can and cannot do, per target

ExtendScript reads and writes most effect parameters with `Property.setValue`. Gradient data is the exception: Colorama's Output Cycle and the native gradient "Colors" properties (shape Gradient Fill/Stroke, Layer Style gradients) are custom-value properties that `setValue` cannot write and `value` cannot read ([AE scripting guide: Property object, `PropertyValueType`](https://ae-scripting.docsforadobe.dev/property/property/)). Gradia therefore writes and reads those through After Effects' own file formats.

| Target | Apply (write) | Capture (read) | Difficulty | How |
|---|---|---|---|---|
| **Colorama** (Output Cycle) | Yes | Yes | Hard | Write: Gradia generates a Colorama effect preset (`.ffx`) containing the palette and applies it with `Layer.applyPreset`. Replace mode copies every other setting (values, keyframes, expressions, name, on/off, position in the stack) from the old instance to the new one, then removes the old one. Colorama recolors by brightness, so on a solid, shape or text layer with no ramp-like effect Gradia first adds a black-to-white Gradient Ramp across the layer's content; footage and precomps are left as they are. Read: the palette is decoded from the saved project. Colorama holds at most 64 stops, and Gradia simplifies to fit. |
| **Gradient Ramp** | Yes | Yes | Easy | `setValue` on Start/End Color. Only 2 colors: Gradia samples the gradient and says so. |
| **4-Color Gradient** | Yes | Yes | Easy | `setValue` on the 4 colors (nested in a group, found by match name). It is a 2D effect: Gradia uses 4 evenly spaced samples and says so. |
| **Shape layer Gradient Fill / Gradient Stroke** | Yes | Yes | Hard | Write: Gradia writes a tiny AE project whose shape gradient holds the new stops, imports it, copies its Colors property (`app.executeCommand` Copy) and pastes it onto the target property (Paste), then deletes the imported items. A new fill or stroke gets its start and end points across the shape it paints (`sourceRectAtTime`, converted into the group's own coordinates); an existing one keeps its points unless they are still at the default (0,0)-(100,0). Read: from the saved project. |
| **Layer Styles: Gradient Overlay, Outer Glow, Inner Glow** | Yes | Yes | Hard | Same copy/paste route as shapes. For glows Gradia switches the style's color mode to Gradient. If the style is missing it is added (scripting first, then the Layer > Layer Styles menu command). Shape layers are as big as the comp, so Gradia scales and offsets a Gradient Overlay to span the shape, while its scale and offset are still at their defaults. The overlay's offset units still need confirming on a real project (a diagnostic of an off-center shape). |
| **proGradient** (irrealix, 1.4.2) | Yes (1.0.2) | Yes (1.0.2) | Hard | Its Gradient is arbitrary data that scripting can't set, so Gradia uses the Colorama route: a preset (`.ffx`) built from an AE 2026 proGradient block with the colors written in, applied with `Layer.applyPreset`; Replace carries the other settings over. A new proGradient gets RGB blending and Start/End across the layer's content. Gradients with transparency also fill the Opacity Ramp. Read: from the saved project. |

*⋯ › Save diagnostic* saves a file to the Desktop with every setting of every effect and Layer Style on the selected layer (match names, types, values), the effect's raw data blocks and the layer's content bounds, and no layer, comp or project names. It is how support learns a new effect's format.

### File formats verified

- **RIFX containers** (`.aep`, `.ffx`): big-endian chunks, LIST chunks typed, bodies padded to even length, plus an XMP trailer after the root. Parsed and rewritten byte-exactly (`core/ae/riff.js`).
- **Colorama palette** (`aRbp`, 520 bytes): 64 slots of `u32 position (0x10000 = 1.0), A, R, G, B`, then a `u32` stop count. Verified against After Effects-saved presets and projects (`core/ae/colorama.js`).
- **Native gradient XML** ("Gradient Color Data"): alpha stops `[pos, mid, alpha]`, color stops `[pos, mid, r, g, b, 1]`, keys in string order. Gradia reproduces After Effects' output byte for byte, including float formatting (`core/ae/gradient-xml.js`).
- **Effect preset header**: Gradia writes the AE 2024 version byte for Colorama, so presets load in 2024 and every later version. The proGradient preset keeps the AE 2026 header of the block it was built from; loading it in AE 2024 and 2025 is untested.
- **proGradient Gradient** (`aRbp`, `irrealix proGradient-0004`): UTF-8 JSON `{"keys":[[pos,{"color":[r,g,b],"type":0}],…]}`, no terminator. **Opacity Ramp** (`-0017`): little-endian `u32 0, u32 curve type, u32 count`, then `count × (f32 pos, f32 opacity)` (`core/ae/progradient.js`).

## Capture ("Save from layer")

Scripting cannot read these gradients, so capture works as follows:

1. Gradia lists the gradients on the selection, narrowed to the selected properties if there are any.
2. It saves the project, after asking.
3. It reads the saved `.aep` from disk.
4. It finds each layer by its scripting `Layer.id` (stored as the first field of the layer's `ldta` chunk, AE 22+).
5. It walks the property path by match name and decodes the data.

Ramp and 4-Color colors are read directly. If something cannot be read, Gradia shows the reason, and nothing is saved.

## Untested in After Effects (no After Effects in the build environment)

These steps are built on verified file formats and documented APIs, but have not run inside After Effects yet. Each one is on the manual test checklist:

1. After Effects accepting the generated Colorama `.ffx` (structure verified against an AE-saved preset).
2. Copy/paste of a gradient property via `executeCommand` from a panel, and whether a shape gradient pastes onto a Layer Style gradient.
3. Adding Layer Styles by script versus by menu command.
4. Importing the template project with no warning dialogs (version byte, color settings and expression engine are normalized to avoid them).

## Sources

- [After Effects Scripting Guide](https://ae-scripting.docsforadobe.dev/): Property, Layer.applyPreset, app.executeCommand, Layer.id
- [CEP Resources (Adobe)](https://github.com/Adobe-CEP/CEP-Resources): manifest, Node in CEP, ZXPSignCmd
- [py-aep](https://github.com/forticheprod/py-aep): sample projects and the Colorama effect block (MIT)
- [Adobe: install plugins with the UPIA command-line tool](https://helpx.adobe.com/creative-cloud/apps/integration-with-other-apps/manage-plugins/install-plugins-using-upia-tool.html)
- Photoshop GRD: [gradient](https://github.com/zeevallin/gradient) gem fixtures; Adobe Photoshop File Formats Specification (descriptor structure)
