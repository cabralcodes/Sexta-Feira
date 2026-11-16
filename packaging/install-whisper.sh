#!/bin/sh
# Instala a escuta offline com faster-whisper (modelo "large-v3-turbo", pt-BR):
#   - adiciona faster-whisper no MESMO venv isolado da escuta (~/.local/share/sexta-feira/vosk/venv)
#   - pré-baixa o modelo "small" (~460 MB) e roda uma transcrição de teste com 1s de silêncio
# Requer: uv e internet. Sem sudo. Uso: packaging/install-whisper.sh
set -e

BASE="$HOME/.local/share/sexta-feira/vosk"
VENV="$BASE/venv"
PYTHON="$VENV/bin/python"
UV="$(command -v uv || true)"; [ -z "$UV" ] && UV="$HOME/.local/bin/uv"

if [ ! -d "$VENV" ]; then
  echo "venv não encontrado — rode antes packaging/install-vosk.sh" >&2
  exit 1
fi

echo "Instalando faster-whisper..."
"$UV" pip install --python "$PYTHON" faster-whisper

echo "Pré-baixando o modelo 'large-v3-turbo' e testando a transcrição (1º uso pode levar minutos, ~1,6 GB)..."
"$PYTHON" - <<'EOF'
import os, tempfile, wave
import numpy as np
path = os.path.join(tempfile.gettempdir(), 'stt-silence.wav')
with wave.open(path, 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
    w.writeframes(b'\x00\x00' * 16000)  # 1s de silêncio
with wave.open(path, 'rb') as w:
    frames = w.readframes(w.getnframes())
audio = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
from faster_whisper import WhisperModel
model = WhisperModel('large-v3-turbo', device='cpu', compute_type='int8')
segments, _ = model.transcribe(audio, language='pt')
list(segments)  # força a carga do modelo
print('faster-whisper large-v3-turbo instalado e funcional.')
EOF
rm -f /tmp/stt-silence.wav
echo "OK"
