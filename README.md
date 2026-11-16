# Sexta-Feira

Assistente pessoal de desktop inspirado no [Kobi](https://hiagorzandonadi.github.io/kobi), construído do zero como MVP usando apenas serviços e ferramentas gratuitas.

**Status:** em desenvolvimento — etapa 1 (interface) concluída.

## Objetivo do MVP

- Tocar/pausar música (via `playerctl` / MPRIS)
- Hora, data e temperatura (Open-Meteo, sem chave)
- Agenda do dia (Google Calendar API, somente leitura)
- Conversa por texto e por voz (`pt-BR`)

## Stack

- **Electron** (janela frameless, always-on-top)
- Renderer **vanilla** HTML/CSS/JS (sem framework)
- Cérebro: API compatível com OpenAI (Groq / Gemini Flash-Lite / Ollama local)
- Voz: `SpeechRecognition` + `speechSynthesis` (pt-BR)

## Como rodar

```bash
npm install
npm start
```

## Roadmap

- [x] Janela mínima com botão de microfone e área de conversa
- [ ] Núcleo texto → resposta (hora, clima, calcular)
- [ ] Voz: push-to-talk + síntese de fala
- [ ] Spotify/player via `playerctl` (sem Premium)
- [ ] Agenda do dia (Google Calendar, `calendar.readonly`)
- [ ] Wake word (por último — opcional)

## Estrutura

```
src/
  main.js              # processo principal do Electron
  preload.js           # contextBridge (APIs expostas ao renderer)
  renderer/
    index.html         # interface
    styles.css         # tema dark
    renderer.js        # lógica da UI
```
