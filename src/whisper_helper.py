#!/usr/bin/env python3
# Serviço persistente de transcrição (STT) do Jarvis.
# Protocolo: JSON por linha nos dois sentidos.
#   entrada : {"cmd":"transcribe","wav":"/caminho.wav"} | {"cmd":"quit"}
#   saída   : {"type":"ready"} | {"type":"text","text":"..."} | {"type":"error","error":"..."}
# O modelo fica carregado na RAM entre usos — transcrições subsequentes são rápidas.
import json
import sys
import wave

import numpy as np
from faster_whisper import WhisperModel


def load_wav(path):
    with wave.open(path, "rb") as w:
        if w.getnchannels() != 1 or w.getframerate() != 16000 or w.getsampwidth() != 2:
            raise ValueError("esperado WAV 16 kHz mono s16le")
        frames = w.readframes(w.getnframes())
    return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0


def main():
    model_name = sys.argv[1] if len(sys.argv) > 1 else "small"
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    out = sys.stdout.buffer

    def send(obj):
        out.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
        out.flush()

    send({"type": "ready"})

    for raw in sys.stdin.buffer:
        try:
            msg = json.loads(raw.decode("utf-8"))
        except Exception:
            continue

        cmd = msg.get("cmd")

        if cmd == "transcribe":
            try:
                audio = load_wav(msg.get("wav", ""))
                segments, _info = model.transcribe(
                    audio,
                    language="pt",
                    vad_filter=True,
                    condition_on_previous_text=False,
                    initial_prompt=(
                        "Assistente Jarvis. Comandos em português brasileiro: "
                        "toque, tocar, pausa, despausar, próxima, anterior, spotify, playlist, "
                        "volume, clima, previsão, jarvis."
                    ),
                )
                seg_list = list(segments)
                text = " ".join(seg.text for seg in seg_list).strip()
                # confiança mínima entre segmentos (avg_logprob do whisper; menor = pior;
                # um trecho alucinado/embaralhado derruba o mínimo e dispara a revisão por IA)
                confidence = min((seg.avg_logprob for seg in seg_list), default=None)
                send({"type": "text", "text": text,
                      "confidence": round(confidence, 3) if confidence is not None else None})
            except Exception as exc:  # noqa: BLE001 — reporta e continua vivo
                send({"type": "error", "error": str(exc)})

        elif cmd == "quit":
            break


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write(f"whisper-helper fatal: {exc}\n")
        sys.exit(1)
