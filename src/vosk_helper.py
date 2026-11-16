#!/usr/bin/env python3
# Ponte de voz offline (STT) da Sexta-Feira.
# Protocolo: JSON por linha nos dois sentidos (stdin/stdout).
#   entrada : {"cmd":"reset"} | {"cmd":"pcm","audio":"<base64 int16 LE>"} | {"cmd":"final"} | {"cmd":"quit"}
#   saída   : {"type":"ready"} | {"type":"partial","text":"..."} | {"type":"result","text":"..."} | {"type":"final","text":"..."}
import base64
import json
import sys

from vosk import KaldiRecognizer, Model, SetLogLevel


def main():
    SetLogLevel(-1)
    model_path = sys.argv[1]
    model = Model(model_path)
    out = sys.stdout.buffer

    def send(obj):
        out.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
        out.flush()

    send({"type": "ready"})

    rec = None
    for raw in sys.stdin.buffer:
        try:
            msg = json.loads(raw.decode("utf-8"))
        except Exception:
            continue

        cmd = msg.get("cmd")

        if cmd == "reset":
            rec = KaldiRecognizer(model, 16000)
            rec.SetWords(False)

        elif cmd == "pcm" and rec is not None:
            pcm = base64.b64decode(msg.get("audio", ""))
            if rec.AcceptWaveform(pcm):
                res = json.loads(rec.Result())
                send({"type": "result", "text": res.get("text", "")})
            else:
                res = json.loads(rec.PartialResult())
                send({"type": "partial", "text": res.get("partial", "")})

        elif cmd == "final" and rec is not None:
            res = json.loads(rec.FinalResult())
            send({"type": "final", "text": res.get("text", "")})

        elif cmd == "quit":
            break


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001 — reporta e encerra com erro
        sys.stderr.write(f"vosk_helper fatal: {exc}\n")
        sys.exit(1)
