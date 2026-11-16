#!/bin/sh
# Instala o Piper (TTS offline) + voz pt_BR-faber-medium em
#   ~/.local/share/sexta-feira/piper/
# Sem sudo, sem dependências além de curl/tar. Uso:
#   packaging/install-piper.sh
set -e

BASE="$HOME/.local/share/sexta-feira/piper"
PIPER_URL="https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz"
VOICE_BASE="https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/pt/pt_BR/faber/medium"
TMP="$BASE/.download"

mkdir -p "$BASE"
mkdir -p "$TMP"
cd "$TMP"

if [ "$FORCE" != "1" ] && [ -x "$BASE/piper" ] && [ -s "$BASE/pt_BR-faber-medium.onnx" ]; then
  echo "Piper e a voz já estão instalados — pulando download (FORCE=1 para refazer)."
else
  echo "Baixando o Piper (binário Linux x86_64)..."
  curl -fL --progress-bar -o piper.tar.gz "$PIPER_URL"
  tar -xzf piper.tar.gz -C "$BASE" --strip-components=1
  rm -f piper.tar.gz
  chmod +x "$BASE/piper"

  echo "Baixando a voz pt_BR-faber-medium (~65 MB)..."
  curl -fL --progress-bar -o "$BASE/pt_BR-faber-medium.onnx" "$VOICE_BASE/pt_BR-faber-medium.onnx"
  curl -fsSL -o "$BASE/pt_BR-faber-medium.onnx.json" "$VOICE_BASE/pt_BR-faber-medium.onnx.json"
fi

# Sai do $TMP ANTES de apagá-lo, senão o subprocesso falha ao resolver o cwd
cd "$BASE"
rm -rf "$TMP"

echo "Gerando fala de teste..."
echo "Olá, eu sou a Sexta-Feira." | "$BASE/piper" --model "$BASE/pt_BR-faber-medium.onnx" --output_file "$BASE/teste.wav" --quiet
if [ -s "$BASE/teste.wav" ]; then
  echo "OK — voz offline instalada e funcionando."
  echo "Dados em: $BASE"
  echo "(teste.wav pode ser apagado com: rm $BASE/teste.wav)"
else
  echo "Geração de teste falhou — veja as mensagens acima." >&2
  exit 1
fi
