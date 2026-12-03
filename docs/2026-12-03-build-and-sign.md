# Building, signing and developing Gradia

## Requirements

- Node.js 18 or later (build and tests; the extension itself has no npm dependencies).
- `ZXPSignCmd` from Adobe's [CEP-Resources](https://github.com/Adobe-CEP/CEP-Resources) (folder `ZXPSignCMD`).
- A code-signing certificate (`.p12`). A self-signed certificate is enough for ZXP distribution:
  `ZXPSignCmd -selfSignedCert <country> <state> <organization> <common name> <password> cert.p12`
- Only for regenerating the Starter pack: Python 3 with Pillow and NumPy.

## Make the ZXP (Windows)

1. Copy `tools\sign.config.example.bat` to `tools\sign.config.bat`. Fill in the path to `ZXPSignCmd.exe`, your
   certificate, its password and (optionally) a timestamp server. This file is gitignored. **Never commit it.**
   If you already have your own signing batch file, point these values at the same tool and certificate.
2. If you want the Starter gradients in the build, place `starter.gradia-pack` in `starter-gradients\`.
3. Run `tools\sign.bat`. It:
   - stages the extension in `dist\Gradia\` (`npm run build`; only runtime files: `CSXS`, `host`, `ui`
     without `ui/dev`, `core`, `starter`, notices),
   - signs it with a timestamp into `dist\Gradia-<version>.zxp`,
   - verifies the signature,
   - copies the customer install scripts next to the ZXP.
4. Zip `Gradia-<version>.zxp` together with the two `Install Gradia …` scripts. That zip is what customers download.

On macOS use `tools/sign.sh` with `tools/sign.config.sh`; it does the same steps.

**Version bumps:** change `version` in `package.json`, `ExtensionBundleVersion` and the extension `Version` in
`CSXS/manifest.xml`, and `G.VERSION` in `ui/js/license.js`. The build stops if they disagree.

## Tests

```bash
npm test
```

The unit tests run on real files: After Effects projects and presets, Photoshop `.grd`, CSS and SVG. One extra test
reads a large third-party `.grd` when `GRADIA_NINE_GRD` points to it.

## Developing the panel without signing

1. Turn on CEP debug mode so After Effects loads unsigned panels. On Windows, set the registry value
   `PlayerDebugMode` (string, `1`) under `HKEY_CURRENT_USER\Software\Adobe\CSXS.11` and also under `CSXS.12`.
   On macOS: `defaults write com.adobe.CSXS.11 PlayerDebugMode 1` (and `.12`).
2. Link or copy the repository folder to the user extensions folder as `com.gradia.panel`:
   Windows `%APPDATA%\Adobe\CEP\extensions\com.gradia.panel`, macOS `~/Library/Application Support/Adobe/CEP/extensions/com.gradia.panel`.
3. Restart After Effects and open **Window › Extensions › Gradia**. The `.debug` file opens a remote debugger at
   `http://localhost:8098`.

## Developing in a normal browser

The panel also runs outside After Effects, against an in-memory file system and a mock host (`ui/dev/`, never packaged):

```bash
python3 -m http.server 8765
```

Open `http://localhost:8765/ui/index.html`. URL options: `?many=3000` (generated presets, for speed tests),
`?team=1` (a shared team folder), `?empty=1`, `?nohost=1`. The mock host checks every `.ffx` and `.aep` the panel
generates with the real parsers, so apply and capture are exercised end to end, except for the After Effects side.

## Regenerating the Starter pack

See `starter-gradients/README.md`. In short:

```bash
npm run starter
```

It reads `starter-gradients/screenshots/*.jpg` and `starter-gradients/names.json`, then writes `starter.gradia-pack`.
None of these files is committed.

`tools/build_starter.js` merges the screenshot categories into seven (`CATEGORY_MAP`: Earth & Nature, Iridescent & Gems,
Metallic, Vivid, Soft, Dark, Colorama Classics) and drops near-duplicates: a gradient whose average OkLab distance to
one already kept is under `SIMILAR` (0.07) is left out. It prints how many it dropped.

## Extension points (not implemented yet)

- **Licence activation:** `ui/js/license.js` (`G.license.status / activate / deactivate`).
- **Update check:** `ui/js/license.js` (`G.updates.check`).

Neither makes network calls today.
