# Installing Gradia

Gradia works in Adobe After Effects 2024 and later, on Windows 10/11 and macOS.

## Install (recommended)

1. Close After Effects.
2. Unzip the download. Keep `Gradia-1.0.0.zxp` and the installer script in the same folder.
3. Run the installer for your system:
   - **Windows:** double-click **Install Gradia (Windows).bat**.
   - **macOS:** double-click **Install Gradia (macOS).command**. If macOS blocks it, open System Settings › Privacy & Security and click *Open Anyway*.
4. Start After Effects and open **Window › Extensions › Gradia**. Dock the panel wherever you like.

The installer uses Adobe's own plugin installer (UPIA), which comes with the Creative Cloud desktop app.

## Install with the aescripts ZXP Installer (alternative)

1. Download the free [ZXP Installer from aescripts + aeplugins](https://aescripts.com/learn/zxp-installer/).
2. Drag `Gradia-1.0.0.zxp` onto it.
3. Restart After Effects and open **Window › Extensions › Gradia**.

## Where Gradia keeps your gradients

| What | Windows | macOS |
|---|---|---|
| My Library (default) | `Documents\Gradia Library` | `~/Documents/Gradia Library` |
| Settings, favorites, recents | `%APPDATA%\Gradia` | `~/Library/Application Support/Gradia` |

To change the library folder or add a team folder, use **⋯ › Settings**. Your library is a plain folder of small
`.gradia` files, so you can back it up, sync it, or put it on a shared drive.

## Uninstall

- **Windows:** run in Command Prompt:
  `"%CommonProgramFiles%\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe" /remove Gradia`
- **macOS:** run in Terminal:
  `"/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent" --remove Gradia`
- Alternatively, remove it in the aescripts ZXP Installer.

Uninstalling never deletes your library folder.

## Troubleshooting

| Problem | Fix |
|---|---|
| Gradia is not under Window › Extensions | Restart After Effects after installing. Check that the installer said "installed". On Windows, try running the installer as administrator. |
| The panel is blank or grey | Close and reopen the panel. If it stays blank, reinstall. Make sure you are on After Effects 2024 or later. |
| "Not connected to After Effects" in the status bar | Close any open After Effects dialog, then click in the panel again. |
| "Save your project once" when capturing | Capture reads gradients from the saved project file. Use File › Save As once, then capture again. |
| Color Shift / proGradient "not supported yet" | Gradia cannot read or write these effects yet. Select a layer that has the effect, then use **⋯ › Report an unsupported gradient** and send the saved file to support. The file contains only the effect's data, not your project. |
| The installer says UPIA was not found | Install or update the Creative Cloud desktop app, or use the aescripts ZXP Installer. |
