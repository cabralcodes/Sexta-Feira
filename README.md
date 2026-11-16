# Sexta-Feira

Assistente pessoal de desktop inspirado no [Kobi](https://hiagorzandonadi.github.io/kobi), construído do zero como MVP usando apenas serviços e ferramentas gratuitas.

**Status:** em desenvolvimento — etapas 1 (interface), 2 (núcleo texto → resposta) e 3 (voz) concluídas.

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

### Voz (etapa 3)

Push-to-talk **100% offline**: toque no microfone, fale ("que horas são") e a resposta chega por texto — e **falada**, se a voz estiver ativada (botão de alto-falante ao lado do pin; preferência salva).

- **Escuta**: [Vosk](https://alphacephei.com/vosk) com o modelo `vosk-model-small-pt-0.3` (pt_BR, ~32 MB) rodando em um venv Python isolado, instalado sem sudo via `uv`. No terminal:
  ```bash
  packaging/install-vosk.sh   # instala o módulo vosk + modelo pt-BR
  ```
  O microfone captura via `getUserMedia` → PCM 16 kHz → o processo principal alimenta o reconhecedor. (A rota antiga com `SpeechRecognition` foi abandonada: ela depende de rede e de chave Google que o Electron não tem.)
- **Fala**: vozes do sistema (`speechSynthesis`) quando existem; senão o **Piper** (`packaging/install-piper.sh`).
- **Limitação honesta**: o modelo pequeno pode perder palavras em frases longas — em comandos curtos ("que horas são", "vai chover amanhã") ele vai bem. Um modelo pt-BR maior existe, mas triplica o download e as exigências de CPU/RAM.

## Abrir como aplicativo

Instale o atalho (uma vez só) — depois é só procurar por **Sexta-Feira** no menu de aplicativos, clicar no atalho da Área de trabalho ou digitar `sexta-feira`:

```bash
packaging/install-desktop.sh
```

O script cria `~/.local/bin/sexta-feira`, a entrada `.desktop` no menu (Utilitários) e um ícone na Área de trabalho. Não gera binário nem mexe no sistema; para desinstalar: apague esses três arquivos.

## Configuração (opcional)

Sem nenhuma chave, o núcleo responde o básico na hora (hora, data, contas — tudo local) e o clima via Open-Meteo. O clima usa sua localização automaticamente (geolocalização por IP, cache de 24h em `~/.config/sexta-feira/location.json`); para forçar outra cidade, defina `SEXTA_FEIRA_CITY` no `.env` (nome ou `lat,lon`). Para conversa livre com function calling, copie `.env.example` para `.env` e escolha um caminho:

| Caminho | Custo | Como ativar |
|---|---|---|
| **Ollama local** (recomendado: 100% offline) | grátis | `ollama pull qwen3:4b-instruct-2507-q4_K_M` (modelo escolhido via [llmfit](https://github.com/AlexsJones/llmfit) para RX 7600 8GB + 15GB RAM) |
| **Groq** | grátis (~30 req/min) | defina `GROQ_API_KEY` no `.env` |
| **Gemini Flash-Lite** | grátis | defina `GEMINI_API_KEY` no `.env` (conteúdo grátis pode treinar o Google) |

A resolução automática é: `SEXTA_FEIRA_PROVIDER` → Groq → Gemini → Ollama. As ferramentas (`hora`, `data`, `clima`, `calcular`) são chamadas pelo modelo via *function calling*.

### Testando as ferramentas no terminal

```bash
node -e "const t=require('./src/tools'); console.log(t.getHora(), t.getData(), t.calcular('(3+4)*5'))"
```

## Roadmap

- [x] Janela mínima com botão de microfone e área de conversa
- [x] Núcleo texto → resposta (hora, clima via Open-Meteo, data e calcular) com function calling
- [x] Voz push-to-talk offline (Vosk pt-BR) + fala offline (Piper pt_BR)
- [ ] Spotify/player via `playerctl` (sem Premium)
- [ ] Agenda do dia (Google Calendar, `calendar.readonly`)
- [ ] Wake word (por último — opcional)

## Estrutura

```
src/
  main.js              # processo principal do Electron (+ IPC brain:send)
  preload.js           # contextBridge (APIs expostas ao renderer)
  env.js               # carregador mínimo de .env (sem dependência)
  tools.js             # ferramentas locais: hora, data, clima, calcular (Node puro)
  brain.js             # cérebro: fast-path local + LLM com function calling
  piper.js             # ponte com o Piper (TTS offline pt_BR) — fallback de fala
  vosk-bridge.js       # ponte com a escuta offline (Vosk pt_BR, via venv isolado)
  vosk_helper.py       # helper Python: recognizer Vosk, protocolo JSON-por-linha
  renderer/
    index.html         # interface
    styles.css         # tema dark
    renderer.js        # lógica da UI
```
