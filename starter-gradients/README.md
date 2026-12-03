# Starter gradients (generated locally, not published)

Everything in this folder except this README is ignored by git, so nothing here reaches the public repository.

The Starter pack is generated from screenshots of a gradient-wheel grid:

1. Put the screenshots in `starter-gradients/screenshots/` (`1.jpg` … `6.jpg`).
2. Put `names.json` here: the category and name of every disk, in reading order per screenshot
   (format described at the top of `tools/extract_starter.py`).
3. Run `npm run starter`. It writes `samples.json` (raw colors) and `starter.gradia-pack`.
4. `npm run build` copies `starter.gradia-pack` into the extension as the read-only **Starter** library.

The extractor stops with an error if the number of disks it finds in a screenshot differs from the number of
names, so names can never shift onto the wrong gradient.

Before selling a build that includes this pack, make sure you have the right to distribute these gradients.
