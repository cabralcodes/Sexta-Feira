# Jarvis

Assistente pessoal de desktop inspirado no [Kobi](https://hiagorzandonadi.github.io/kobi), construído do zero como MVP usando apenas serviços e ferramentas gratuitas.

**Status:** em desenvolvimento — etapas 1 (interface), 2 (núcleo texto → resposta) e 3 (voz) concluídas.

## Objetivo do MVP

- Tocar/pausar música (via `playerctl` / MPRIS)
- Hora, data e temperatura (Open-Meteo, sem chave)
- Agenda do dia (Google Calendar API, somente leitura)
- Conversa por texto e por voz (`pt-BR`)

## Stack

- **Electron** (janela frameless, always-on-top + pin no Hyprland)
- Renderer **vanilla** HTML/CSS/JS (sem framework)
- Cérebro: API compatível com OpenAI (Groq `openai/gpt-oss-120b` por padrão / Gemini Flash-Lite / Ollama local)
- Voz: push-to-talk offline (faster-whisper pt-BR) + fala (Fish Audio / Piper fallback) · **atalho global: `F9`** (troque com `SEXTA_FEIRA_HOTKEY` no `.env`)
- Pausar/retomar a fala: botão de pausa ao lado do alto-falante (dimmed quando nada toca), **Espaço** com a fala em curso, ou por voz — diga **"pausa a fala"** / **"retoma a fala"**
- Música: MPRIS via D-Bus (`gdbus`) — sem playerctl, sem API Premium; resolução de faixas via **MusicBrainz → Deezer→ISRC→MusicBrainz → DuckDuckGo/Bing** (`src/track-resolver.js`)
- Roteamento de intenção de mídia isolado em `src/intents.js` (puro, sem IO)
- Testes: **Vitest** (`npm test`) cobre o roteamento e o resolver de faixas

### Decisão de arquitetura (nov/2026): por que Electron + vanilla — e não Tauri/React/Svelte

- **Tauri (Rust)** exigiria instalar toolchain Rust + dependências de sistema (webkit2gtk) **com sudo** e reescrever as ~700 linhas do processo principal que falam com D-Bus (gdbus), Hyprland (hyprctl), wpctl, systemd e sockets — risco alto, ganho zero em funcionalidade hoje.
- **React/Svelte** no renderer: a UI (pill/gaveta, XWayland transparente) está estabilizada e foi tunada pixel a pixel; um rewrite às cegas arrisca regredir tudo isso. Vanilla aguenta bem este tamanho (~1,1 mil linhas de UI). Reavalie quando a UI crescer (ex.: tempo real de widgets, múltiplas janelas) — migração para **Svelte 5 + Vite + TS** é o caminho, incremental e por partes.
- **O que melhorou de verdade sem reescrever:** tipagem via JSDoc progressiva na lógica crítica, rota cérebro→spotify corrigida (nunca mais "Pausado." ao pedir abrir), resolução de faixas com fonte estruturada (MusicBrainz), e testes automatizados.
- **Electron continua sendo a escolha certa** aqui: acesso direto ao D-Bus da sessão (MPRIS), execução de `hyprctl`/`wpctl`, sockets Unix e instalação sem sudo (AppImage/.desktop já montados).

## Como rodar

```bash
npm install
npm start
```

### Voz (etapa 3)

Push-to-talk com atalho global **F9**: pressione de qualquer lugar (mesmo sem o app em foco) para iniciar/parar a escuta. Também dá para tocar na orbe/botão de microfone na tela. Troque o atalho com `SEXTA_FEIRA_HOTKEY=…` no `.env`.

Push-to-talk **100% offline**: toque no microfone, fale ("que horas são") e a resposta chega por texto — e **falada**, se a voz estiver ativada (botão de alto-falante ao lado do pin; preferência salva).

- **Escuta**: [faster-whisper](https://github.com/SYSTRAN/faster-whisper) (modelo **large-v3-turbo**, pt-BR, `int8` na CPU), no mesmo venv isolado. Instalação:
  ```bash
  packaging/install-vosk.sh      # cria o venv (fica para o vosk legado/fallback)
  packaging/install-whisper.sh   # instala o faster-whisper + pré-baixa o modelo (~1,6 GB)
  ```
  Medido nesta máquina (Ryzen 5 5500): `small` ≈ 1,8s · `medium` ≈ 4,8s · `large-v3-turbo` ≈ 7s — qualidade cresce na mesma ordem (o turbo foi o único a acertar "vai chover amanhã" no áudio sintético). Para trocar, edite `SEXTA_FEIRA_WHISPER_MODEL=small|medium|large-v3-turbo` no `.env`.
  O microfone captura via `getUserMedia` → PCM 16 kHz → o processo principal transcreve no fim do push-to-talk (VAD com ~1,3s de silêncio encerra).
- **Trocar de motor** (sem mexer no código): `.env` → `SEXTA_FEIRA_STT_ENGINE=whisper` (padrão, offline) · `groq` (online, grátis, ~1000 req/dia; crie a chave em console.groq.com/keys e defina `GROQ_API_KEY`) · `vosk` (legado, mais rápido e menos preciso). O caminho do `groq` (modelo `whisper-large-v3-turbo`) está implementado mas **não testado** — sem uma chave no momento. Dois passos quando quiser ligá-lo: 1) criar a chave, 2) trocar a env.
- **Fala**: vozes do sistema (`speechSynthesis`) quando existem; se `FISH_API_KEY` estiver no `.env`, a voz sai neural pelo **Fish Audio** (`s2.1-pro-free`, grátis até pelo menos 30/11/2026, online); senão cai no **Piper** (`packaging/install-piper.sh`, offline).

## Abrir como aplicativo

Instale o atalho (uma vez só) — depois é só procurar por **Jarvis** no menu de aplicativos, clicar no atalho da Área de trabalho ou digitar `sexta-feira`:

```bash
packaging/install-desktop.sh
```

O script cria `~/.local/bin/sexta-feira`, a entrada `.desktop` no menu (Utilitários) e um ícone na Área de trabalho. Não gera binário nem mexe no sistema; para desinstalar: apague esses três arquivos.

## Tela cheia (padrão) ou janelinha?

Por padrão o Jarvis abre em **tela cheia no estilo JARVIS do Iron Man**. Para voltar à janelinha always-on-top de 400×640 no canto inferior direito, adicione ao `.env`:

```bash
SEXTA_FEIRA_FULLSCREEN=0
```

O cérebro é exposto para plugar qualquer API depois via `sendToAI(texto)` no renderer (hoje ele chama o cérebro local via IPC).

## Configuração (opcional)

Sem nenhuma chave, o núcleo responde o básico na hora (hora, data, contas — tudo local) e o clima via Open-Meteo. O clima usa sua localização automaticamente (geolocalização por IP, cache de 24h em `~/.config/sexta-feira/location.json`); para forçar outra cidade, defina `SEXTA_FEIRA_CITY` no `.env` (nome ou `lat,lon`). Para conversa livre com function calling, copie `.env.example` para `.env` e escolha um caminho:

| Caminho | Custo | Como ativar |
|---|---|---|
| **Ollama local** (recomendado: 100% offline) | grátis | `ollama pull qwen3:4b-instruct-2507-q4_K_M` (modelo escolhido via [llmfit](https://github.com/AlexsJones/llmfit) para RX 7600 8GB + 15GB RAM) |
| **Groq** | grátis (~30 req/min) | defina `GROQ_API_KEY` no `.env` — modelo padrão `openai/gpt-oss-120b` (o melhor tool calling gratuito disponível na sua conta); alternativas: `gpt-oss-20b`, `qwen/qwen3.8-27b` |
| **Gemini Flash-Lite** | grátis | defina `GEMINI_API_KEY` no `.env` (conteúdo grátis pode treinar o Google) |

A resolução automática é: `SEXTA_FEIRA_PROVIDER` → Groq → Cerebras → Gemini → Ollama. As ferramentas (`hora`, `data`, `clima`, `calcular`, música/mídia, web) são chamadas pelo modelo via *function calling*.

### Testando as ferramentas no terminal

```bash
node -e "const t=require('./src/tools'); console.log(t.getHora(), t.getData(), t.calcular('(3+4)*5'))"
```

### Testes

```bash
npm install        # pega o vitest (devDependency)
npm test           # vitest run — cobre intents (roteamento spotify) e o resolver de faixas (com fetch mockado)
```

### Desenvolvimento

O app **recarrega sozinho** quando um arquivo do `src/` muda (janela recarrega para interface; app reinicia para código principal). Para desligar: `SEXTA_FEIRA_NO_WATCH=1` no ambiente/.env. RAM: o Whisper e o Vosk descarregam sozinhos após 5 min sem uso; o Ollama mantém o modelo ~5 min — com `SEXTA_FEIRA_OLLAMA_UNLOAD=1` ele descarrega após **cada** resposta (economiza RAM, cobra ~2-5s de recarga por pergunta).

## Roadmap

- [x] Janela mínima com botão de microfone e área de conversa
- [x] Núcleo texto → resposta (hora, clima via Open-Meteo, data e calcular) com function calling
- [x] Voz push-to-talk offline (faster-whisper large-v3-turbo pt-BR) + fala offline (Piper pt_BR) — auto-endpoint por VAD
- [x] Música via `playerctl`/MPRIS (tocar/pausar/próximo/voltar/status; botão no topo, sem Premium)
- [ ] Agenda do dia (Google Calendar, `calendar.readonly`)
- [x] Wake word ("hey jarvis", offline, openwakeword) — escuta contínua; diga "hey jarvis" e fale o comando; desliga com `SEXTA_FEIRA_WAKE=0`

## Estrutura

```
src/
  main.js              # processo principal do Electron (+ IPC brain:send)
  preload.js           # contextBridge (APIs expostas ao renderer)
  env.js               # carregador mínimo de .env (sem dependência)
  tools.js             # ferramentas locais: hora, data, clima, calcular (Node puro)
  brain.js             # cérebro: fast-path local + LLM com function calling
  intents.js           # roteamento de intenção de mídia em pt-BR (puro, sem IO)
  track-resolver.js    # nome → spotify:track:<id> (MusicBrainz → Deezer/ISRC → DDG/Bing)
  music.js             # controle de mídia MPRIS/D-Bus + tocar faixa resolvida
  spotify.js           # abrir/focar a janela do Spotify (hyprctl, XWayland)
  filler.js            # limpeza de comandos de voz (queries de música, caudas de cortesia)
  web.js               # busca na web (DuckDuckGo) para a IA
  volume.js            # volume do sistema via wpctl (PipeWire)
  piper.js             # ponte com o Piper (TTS offline pt_BR) — fallback de fala
  stt.js               # escuta pluggável: faster-whisper (padrão) | groq | vosk
  vosk-bridge.js       # ponte legada com a escuta Vosk (fallback/opção)
  vosk_helper.py       # helper Python: recognizer Vosk, protocolo JSON-por-linha
  whisper_helper.py    # helper Python: transcribe WAV via faster-whisper (sem PyAV)
  renderer/
    index.html         # interface
    styles.css         # tema dark
    renderer.js        # lógica da UI
    fx.js              # esfera/orbe neural (canvas)
    vad.js             # detecção de voz (VAD) no renderer
  test/                  # suíte vitest (intents, track-resolver)
```
