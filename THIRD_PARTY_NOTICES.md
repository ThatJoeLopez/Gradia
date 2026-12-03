# Third-party notices

Gradia includes the following third-party material. Both are under the MIT License; the full texts follow.

| Material | Where in Gradia | Source | License |
|---|---|---|---|
| Colorama effect block (`APC Colorama.sspc`), base64-embedded | `core/ae/data/colorama-sspc.js` | [py-aep](https://github.com/forticheprod/py-aep) `data/effects/` | MIT, © 2023 Fortiche production |
| Sample project `gradient.aep`, used as the shape-gradient template | `core/ae/data/shape-gradient-template.aep` | [py-aep](https://github.com/forticheprod/py-aep) `samples/models/` | MIT, © 2023 Fortiche production |
| Sample project `psd_layer_styles.aep` (test fixture only, not shipped) | `tests/fixtures/ae/layer-styles.aep` | [py-aep](https://github.com/forticheprod/py-aep) `samples/models/` | MIT, © 2023 Fortiche production |
| Photoshop gradient file `kiwi.grd` (test fixture only, not shipped) | `tests/fixtures/grd/kiwi.grd` | [gradient](https://github.com/zeevallin/gradient) `spec/fixtures/` | MIT, © 2015 Philip Vieira |

The Colorama Built-in starter categories reproduce the palettes of After Effects' own Colorama presets.

---

## py-aep

MIT License

Copyright (c) 2023 Fortiche production

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

---

## gradient

The MIT License (MIT)

Copyright (c) 2015 Philip Vieira

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

---

## proGradient parameter layout

proGradient is a product of irrealix. `core/ae/data/progradient-sspc.js` holds the effect's parameter table as
After Effects stores it in an animation preset, so Gradia can write proGradient presets. It contains no plugin code.
Gradia needs a licensed copy of proGradient installed to apply it.
