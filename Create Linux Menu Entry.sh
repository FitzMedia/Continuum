#!/bin/bash
# Adds Continuum to the Linux application menu and desktop (freedesktop .desktop entry).
here="$(cd "$(dirname "$0")" && pwd)"
entry="[Desktop Entry]
Type=Application
Name=Continuum
Comment=Professional creation studio
Exec=\"$here/Start Continuum.command\"
Icon=$here/CONTINUUM SYSTEM/continuum.png
Terminal=true
Categories=Graphics;3DGraphics;Engineering;"
mkdir -p "$HOME/.local/share/applications"
printf '%s\n' "$entry" > "$HOME/.local/share/applications/continuum.desktop"
chmod +x "$HOME/.local/share/applications/continuum.desktop"
desk="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"
if [ -d "$desk" ]; then cp "$HOME/.local/share/applications/continuum.desktop" "$desk/"; chmod +x "$desk/continuum.desktop"; gio set "$desk/continuum.desktop" metadata::trusted true 2>/dev/null; fi
echo "Continuum added to the application menu${desk:+ and $desk}."
