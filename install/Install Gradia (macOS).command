#!/bin/bash
# Installs the Gradia .zxp next to this file with Adobe's plugin installer (UPIA, part of Creative Cloud).
# Double-click it; macOS may ask you to allow it in System Settings > Privacy & Security the first time.
DIR="$(cd "$(dirname "$0")" && pwd)"
UPIA="/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent"
ZXP="$(ls "$DIR"/Gradia*.zxp 2>/dev/null | head -n 1)"
if [ -z "$ZXP" ]; then echo "Could not find Gradia*.zxp next to this file."; read -r -p "Press Return to close"; exit 1; fi
if [ ! -x "$UPIA" ]; then
  echo "Adobe's plugin installer was not found. Install or update the Creative Cloud desktop app,"
  echo "or use the aescripts ZXP Installer and drop $ZXP onto it."
  read -r -p "Press Return to close"; exit 1
fi
echo "Installing $ZXP ..."
if "$UPIA" --install "$ZXP"; then
  echo "Gradia is installed. Restart After Effects and open Window > Extensions > Gradia."
else
  echo "The installer reported a problem. Quit After Effects and try again, or use the aescripts ZXP Installer."
fi
read -r -p "Press Return to close"
