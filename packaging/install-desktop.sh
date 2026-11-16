#!/bin/sh
# Instala a Sexta-Feira como aplicativo de desktop:
#   - wrapper em ~/.local/bin/sexta-feira
#   - .desktop em ~/.local/share/applications/sexta-feira.desktop
#   - atalho na Área de trabalho (xdg-user-dir DESKTOP)
# Uso:  packaging/install-desktop.sh
set -e

REPO_ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
BIN_DIR="$HOME/.local/bin"
APPS_DIR="$HOME/.local/share/applications"
DESKTOP_DIR="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
[ -z "$DESKTOP_DIR" ] && DESKTOP_DIR="$HOME/Desktop"

mkdir -p "$BIN_DIR" "$APPS_DIR"

# Wrapper — caminho do Node via fnm (default alias) + sistema
cat > "$BIN_DIR/sexta-feira" <<EOF
#!/bin/sh
export PATH="$HOME/.local/share/fnm/aliases/default/bin:/usr/local/bin:/usr/bin:/bin:\$PATH"
exec "$REPO_ROOT/node_modules/.bin/electron" --class=sexta-feira "$REPO_ROOT"
EOF
chmod +x "$BIN_DIR/sexta-feira"

# Entrada no menu de aplicativos
cat > "$APPS_DIR/sexta-feira.desktop" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Sexta-Feira
GenericName=Assistente pessoal
Comment=Sua assistente pessoal de desktop
Exec=$HOME/.local/bin/sexta-feira
Icon=$REPO_ROOT/assets/sexta-feira.png
Terminal=false
Categories=Utility;
Keywords=assistente;ia;sexta-feira;
StartupNotify=true
StartupWMClass=sexta-feira
EOF

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi

# Atalho na Área de trabalho
if [ -d "$DESKTOP_DIR" ]; then
  cp "$APPS_DIR/sexta-feira.desktop" "$DESKTOP_DIR/Sexta-Feira.desktop"
  chmod +x "$DESKTOP_DIR/Sexta-Feira.desktop" || true
fi

echo "Instalado:"
echo "  - comando:  sexta-feira"
echo "  - menu:     'Sexta-Feira' em Utilitários"
[ -d "$DESKTOP_DIR" ] && echo "  - atalho:   $DESKTOP_DIR/Sexta-Feira.desktop"
echo ""
echo "Se o KDE pedir, clique com o botão direito no atalho e autorize a execução."
