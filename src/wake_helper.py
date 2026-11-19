#!/usr/bin/env python3
# Serviço persistente de "wake word" do Jarvis — escuta o microfone CONTINUAMENTE e
# avisa o processo principal quando detecta a palavra ("hey jarvis" por padrão).
#
# Protocolo: JSON por linha nos dois sentidos.
#   entrada : {"cmd":"ping"} | {"cmd":"pause"} | {"cmd":"resume"} | {"cmd":"quit"}
#   saída   : {"type":"ready","backend":"openwakeword","model":"hey_jarvis_v0.1"}
#             {"type":"pong"}
#             {"type":"error","error":"..."}
#             {"type":"wake","score":0.87}
#
# Backends:
#   openwakeword (padrão) — detector ML, modelo pré-treinado "hey_jarvis", grátis/offline
#   vosk                  — experimental: gramática ["jarvis", "[unk]"], detecção da palavra SOLA
# Seleciona com SEXTA_FEIRA_WAKE_BACKEND=openwakeword|vosk
# Threshold: SEXTA_FEIRA_WAKE_THRESHOLD=0.5   Cooldown: SEXTA_FEIRA_WAKE_COOLDOWN=2.0
import json
import os
import queue
import sys
import threading
import time

import numpy as np
import sounddevice as sd

CHUNK = 1280          # 80 ms de áudio @ 16 kHz
RATE = 16000
THRESHOLD = float(os.environ.get("SEXTA_FEIRA_WAKE_THRESHOLD", "0.5"))
COOLDOWN = float(os.environ.get("SEXTA_FEIRA_WAKE_COOLDOWN", "2.0"))
BACKEND = os.environ.get("SEXTA_FEIRA_WAKE_BACKEND", "openwakeword").strip().lower()

state = {"paused": False, "quit": False}
last_wake = 0.0
out = sys.stdout.buffer
out = sys.stdout.buffer


def send(obj):
    out.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
    out.flush()


# ---------- backend: openwakeword ("hey jarvis", ML) ----------
class OpenWakeWordBackend:
    def __init__(self):
        import openwakeword
        from openwakeword.model import Model

        pkg = os.path.dirname(openwakeword.__file__)
        self.path = os.path.join(pkg, "resources/models/hey_jarvis_v0.1.onnx")
        self.model = Model(wakeword_model_paths=[self.path])

    def frame(self, pcm_int16):
        scores = self.model.predict(pcm_int16)
        return float(scores.get("hey_jarvis_v0.1", 0.0))

    def info(self):
        return {"type": "ready", "backend": "openwakeword", "model": "hey_jarvis_v0.1", "threshold": THRESHOLD}


# ---------- backend: vosk gramática ("jarvis", experimental) ----------
class VoskBackend:
    def __init__(self):
        from vosk import KaldiRecognizer, Model, SetLogLevel

        SetLogLevel(-1)
        model_path = os.environ.get(
            "SEXTA_FEIRA_VOSK_MODEL",
            os.path.expanduser("~/.local/share/sexta-feira/vosk/vosk-model-small-pt-0.3"),
        )
        self.rec = KaldiRecognizer(Model(model_path), RATE, '["jarvis", "[unk]"]')
        self.rec.SetWords(False)

    def frame(self, pcm_int16):
        # vosk aceita bytes s16; detecta só a palavra exata na gramática
        self.rec.AcceptWaveform(pcm_int16.tobytes())
        res = json.loads(self.rec.Result())
        return 1.0 if res.get("text", "").strip() == "jarvis" else 0.0

    def info(self):
        return {"type": "ready", "backend": "vosk", "model": "vosk-model-small-pt-0.3", "threshold": 1.0}


def main():
    global last_wake
    try:
        backend = OpenWakeWordBackend() if BACKEND != "vosk" else VoskBackend()
    except Exception as exc:  # noqa: BLE001
        send({"type": "error", "error": f"wake backend {BACKEND!r} indisponível: {exc}"})
        sys.exit(2)

    audio_q: queue.Queue[np.ndarray] = queue.Queue(maxsize=400)
    stream_holder = {"stream": None}

    def callback(indata, frames, time_info, status):
        # 16 kHz mono int16 (dtype direto no stream)
        if not audio_q.full():
            audio_q.put(indata[:, 0].copy())

    def ensure_stream():
        if stream_holder["stream"] is None:
            stream = sd.InputStream(samplerate=RATE, channels=1, dtype="int16",
                                    blocksize=CHUNK, callback=callback)
            stream.start()
            stream_holder["stream"] = stream

    def drop_stream():
        stream = stream_holder["stream"]
        if stream is not None:
            try:
                stream.stop()
                stream.close()
            except Exception as exc:  # noqa: BLE001
                send({"type": "error", "error": f"mic: {exc}"})
            finally:
                stream_holder["stream"] = None
        while not audio_q.empty():
            try:
                audio_q.get_nowait()
            except queue.Empty:
                break

    def stdin_loop():
        for raw in sys.stdin.buffer:
            try:
                msg = json.loads(raw.decode("utf-8"))
            except Exception:
                continue
            cmd = msg.get("cmd")
            if cmd == "ping":
                send({"type": "pong"})
            elif cmd == "pause":
                state["paused"] = True
            elif cmd == "resume":
                state["paused"] = False
            elif cmd == "quit":
                state["quit"] = True
                return

    threading.Thread(target=stdin_loop, daemon=True).start()

    send(backend.info())

    while not state["quit"]:
        # paused → LIBERA o microfone de verdade (a escuta do renderer pede acesso exclusivo dele)
        if state["paused"]:
            drop_stream()
            time.sleep(0.2)
            continue
        try:
            ensure_stream()
        except Exception as exc:  # noqa: BLE001
            send({"type": "error", "error": f"mic: {exc}"})
            state["paused"] = True  # evita loop de erro; resume reabre
            continue
        try:
            chunk = audio_q.get(timeout=0.25)
        except queue.Empty:
            continue
        if state["paused"]:
            continue  # descarta frame velho; o próximo giro fecha o stream
        try:
            score = backend.frame(chunk)
        except Exception as exc:  # noqa: BLE001
            send({"type": "error", "error": str(exc)})
            continue
        now = time.time()
        if score >= THRESHOLD and (now - last_wake) > COOLDOWN:
            last_wake = now
            send({"type": "wake", "score": round(float(score), 3)})

    drop_stream()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001
        try:
            sys.stderr.write(f"wake-helper fatal: {exc}\n")
        except Exception:
            pass
        sys.exit(1)
