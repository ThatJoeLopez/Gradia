# Manual test checklist (After Effects)

Run it in each After Effects version you support (2027, 2026, 2024 at least). Note the version and OS at the top of
your copy, and tick each line. **Bold** items are the riskiest: they have never run inside After Effects.

Setup: new project, saved once (File › Save As). One comp 1920×1080 containing:

- a solid,
- a shape layer with a rectangle,
- a text layer,
- a camera.

## 0. Install and open

- [ ] ZXP installs with **Install Gradia (Windows).bat** (and with the aescripts ZXP Installer).
- [ ] Window › Extensions › Gradia opens. The status bar says Ready. Starter categories are listed.
- [ ] No warning dialogs appear in After Effects when the panel opens.
- [ ] Resize, dock and undock the panel. The header stays two rows; below about 460 px wide, Save from layer shrinks to its eyedropper icon. Close and reopen After Effects: target, mode, size and folded sections are kept.
- [ ] ⋯ › Settings › Reset settings asks first, then restores defaults. Gradients are untouched.
- [ ] Coming from 1.0.0 with a custom library folder: Gradia offers once to copy those gradients into `Documents\Gradia Library`.

## 1. Library and browsing

- [ ] Thumbnails render. In **View**, the size slider (32–256) re-renders instantly and Circle/Linear switches the style.
- [ ] With **Sort: By folder**, gradients are grouped under folder headings. Clicking a heading folds it.
- [ ] Starter shows 546 gradients in 7 groups: Earth & Nature, Iridescent & Gems, Metallic, Vivid, Soft, Dark, Colorama Classics. Scrolling is smooth.
- [ ] A fresh install (or one upgraded from 1.0.1) shows small disks (56 px).
- [ ] Search by name. `tag:warm` finds tagged gradients. Each sort works (By folder, Name, Recently used, Newest).
- [ ] The Show menu switches between All, Favorites, Recently used, My Library, Starter (and Team when set).
- [ ] Favorites: press F or use the context menu. Recents fill after applying.
- [ ] Folders: create (⋯ › New folder), nest, and move with the Move dialog. Rename (F2), duplicate (Ctrl+D), delete (Del → `.gradia-trash`).
- [ ] Settings › click to apply: single click / double click both behave as chosen.

## 2. Apply, per target

For each target: select the layer(s), pick the target in the **Apply to** menu, double-click a multi-stop gradient with a
midpoint (e.g. one you edit to have 4 stops and a 30% midpoint). Check the result visually against the thumbnail.
Then press Ctrl+Z once: the whole apply must undo in one step.

| # | Target | Replace mode | Add new mode | Notes |
|---|---|---|---|---|
| 2.1 | **Colorama** | [ ] Existing Colorama gets the new Output Cycle. All other settings, keyframes, expressions, name, on/off and stack position are kept. | [ ] A second Colorama is added | [ ] On a plain solid, text layer and shape layer, one click shows the whole gradient (a black-to-white Gradient Ramp is added above Colorama, spanning the content). [ ] Footage and precomps get no ramp. **[ ] The preset loads in AE 2024.** |
| 2.1b | **proGradient** | [ ] Colors change; every other setting is kept | [ ] A proGradient is added, Start/End across the layer's content, Color Space RGB | [ ] A gradient with transparency sets the Opacity Ramp. [ ] Without proGradient installed: a clear message. |
| 2.2 | Gradient Ramp | [ ] Start/End colors change | [ ] New Ramp added | [ ] The note "only holds 2 colors" appears for 3+ stops |
| 2.3 | 4-Color Gradient | [ ] 4 colors change | [ ] New effect added | [ ] Note appears |
| 2.4 | **Shape Gradient Fill** | [ ] Colors change. Type, start/end points and opacity are kept. | [ ] A gradient fill is added (in the selected group, or at the top of Contents), its start and end points across that shape, not the comp. Try a moved and scaled group. | [ ] No imported items are left in the Project panel. [ ] Opacity stops come across. |
| 2.5 | **Shape Gradient Stroke** | [ ] as 2.4 | [ ] as 2.4 | |
| 2.6 | **Layer Style: Gradient Overlay** | [ ] Colors change | [ ] Style added if missing. On a small, off-center shape the overlay spans the shape (scale and offset set). | **[ ] Pasting a shape gradient onto a style gradient works.** |
| 2.7 | **Layer Style: Outer Glow** | [ ] Colors change and the glow switches to Gradient | [ ] Style added if missing | |
| 2.8 | **Layer Style: Inner Glow** | [ ] as 2.7 | [ ] as 2.7 | |

Error handling:

- [ ] Nothing selected: the status bar says so.
- [ ] A locked layer and a camera layer in the selection are skipped, and the dialog says why.
- [ ] No open comp: a clear message.
- [ ] With a dialog open in After Effects: "After Effects did not answer", and no crash.
- [ ] `%TEMP%\Gradia` is empty after applying (leftovers older than an hour are removed at next start).

## 3. Capture ("Save from layer"), per target

For each one: set up the gradient in After Effects by hand, select the layer (or only the property), and click
**Save from layer**. Compare the captured gradient in the editor with After Effects.

- [ ] **3.1 Colorama:** the Output Cycle palette is captured with the right colors and positions.
- [ ] 3.2 Gradient Ramp: start and end colors.
- [ ] 3.3 4-Color Gradient: 4 colors, with the note.
- [ ] **3.4 Shape Gradient Fill:** color stops, opacity stops and midpoints are exact.
- [ ] **3.5 Shape Gradient Stroke**, including one inside a nested group.
- [ ] **3.6–3.8 Layer Style Gradient Overlay / Outer Glow / Inner Glow** (glows set to Gradient).
- [ ] A layer with several gradients shows the picker. Unticking one skips it.
- [ ] Selecting only one property captures only that gradient.
- [ ] Unsaved project: asks to save. With "Don't ask again" ticked, it is not asked next time.
- [ ] A never-saved project: the message "Save your project once".
- [ ] An animated gradient: the note "first keyframe captured".
- [ ] Default names are sensible. Gradients land in My Library › Captured. Renaming in the dialog works. "Open in the editor" opens it.
- [ ] proGradient: colors and opacity are captured (save the project first).
- [ ] ⋯ › Save diagnostic with a layer selected: a dated `.json` lands on the Desktop and Explorer opens with it selected. It lists every effect and Layer Style setting and the content bounds, and no layer or comp names.

## 4. Editor

- [ ] Add stops by clicking either track, drag stops and midpoints, drag a stop away to delete it.
- [ ] Hex, RGB, HSL and opacity fields, location, Blend space. The preview updates live.
- [ ] Reverse, Spread evenly, Randomize, the Hue slider.
- [ ] Undo/redo (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y) across all of the above.
- [ ] Apply to selection from the editor.
- [ ] Save, Save as new, Cancel with unsaved changes (asks first).
- [ ] Editing a Starter gradient saves a copy to My Library.

## 5. Import and export

- [ ] Import files: `.grd`, `.css`, `.svg`, `.gradia`, `.gradia-pack`, `.ffx` (a Colorama preset saved from AE).
- [ ] Import a folder (with subfolders). The report lists what was skipped and why (noise gradients, px stops, unknown files).
- [ ] Drag files from Explorer onto the grid: they import.
- [ ] Export selection, folder, view and whole library to every format. Re-import each export. Open the `.grd` in Photoshop and the `.css`/`.svg` in a browser.

## 6. Team folder

Use two computers, or two user accounts, sharing one folder.

- [ ] Settings › Team folder. "Team" appears in the Show menu.
- [ ] A gradient added on machine A appears on machine B within ~15 s.
- [ ] Both edit the same gradient, A saves, then B saves: B gets "(conflict copy)" and A's version is kept.
- [ ] Both save the same name: both are kept.
- [ ] Unplug the network drive: the Show menu says "Team (can't reach)" and the panel keeps working.
