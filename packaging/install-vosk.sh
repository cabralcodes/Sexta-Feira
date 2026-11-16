#!/bin/sh
# Instala a escuta offline da Sexta-Feira (STT):
#   - venv isolado com o módulo vosk (Python) em ~/.local/share/sexta-feira/vosk/venv
#   - modelo PT-BR vosk-model-small-pt-0.3 (~32 MB) em ~/.local/share/sexta-feira/vosk/
# Requer: uv (~/.local/bin/uv) e internet. Sem sudo.
# Uso: packaging/install-vosk.sh
set -e

BASE="$HOME/.local/share/sexta-feira/vosk"
MODEL_URL="https://alphacephei.com/vosk/models/vosk-model-small-pt-0.3.zip"
MODEL_DIR="$BASE/vosk-model-small-pt-0.3"
UV="$(command -v uv || true)"; [ -z "$UV" ] && UV="$HOME/.local/bin/uv"

mkdir -p "$BASE"

# 1) venv isolado com vosk
if [ "$FORCE" != "1" ] && [ -x "$BASE/venv/bin/python" ] && "$BASE/venv/bin/python" -c 'import vosk' >/dev/null 2>&1; then
  echo "vosk já instalado no venv — pulando (FORCE=1 para refazer)."
else
  echo "Criando venv e instalando o vosk..."
  "$UV" venv "$BASE/venv"
  "$UV" pip install --python "$BASE/venv/bin/python" vosk
fi

# 2) modelo pt-BR
if [ "$FORCE" != "1" ] && [ -d "$MODEL_DIR" ] && [ -f "$MODEL_DIR/final.mdl" ]; then
  echo "Modelo já presente em $MODEL_DIR — pulando (FORCE=1 para refazer)."
else
  echo "Baixando o modelo pt-BR (vosk-model-small-pt-0.3, ~32 MB)..."
  curl -fL --progress-bar -o "$BASE/model.zip" "$MODEL_URL"
  "$BASE/venv/bin/python" -c "import zipfile, sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$BASE/model.zip" "$BASE"
  rm -f "$BASE/model.zip"
fi

echo "Instalação concluída em $BASE"
BASE="$BASE" "$BASE/venv/bin/python" - <<'EOF'
import os
from vosk import Model
m = Model(os.path.join(os.environ["BASE"], "vosk-model-small-pt-0.3"))
print("Modelo vosk pt-BR carregado OK.")
EOF
