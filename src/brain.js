'use strict';

// Cérebro do Jarvis.
// Camadas (inspirado no Kobi):
//   1. fast-path local (regex) — hora, data, clima, contas sem IA
//   2. LLM compatível com OpenAI com function calling
//   3. fallback amigável quando nada está configurado

const OpenAI = require('openai');
const { loadEnv } = require('./env');
const {
  getHora, getData, getClima, getPrevisao, calcular,
  tarefaAdicionar, tarefaListar, tarefaConcluir, tarefaRemover, tarefaConverterHabito,
  lembreteAdicionar, lembreteListar, lembreteRemover,
  habitoAdicionar, habitoListar, habitoRemover, habitoConcluir,
} = require('./tools');
const { cleanMusicQuery, stripPolitenessTail, looksGarbled } = require('./filler');
const { searchWeb, formatResults } = require('./web');
const { getVolume, setPercent, changeDelta, toggleMute, setMute } = require('./volume');
const { matchSpotifyIntent, matchSpeechIntent } = require('./intents');
const { toggle: musicaToggle, play: musicaPlay, pause: musicaPause, openSpotify: musicaOpenSpotify, closeSpotify: spotifyFechar, searchSpotify: musicaSearchSpotify, next: musicaProxima, previous: musicaAnterior, status: musicaStatus } = require('./music');

loadEnv();

const SYSTEM_PROMPT = (() => {
  const hoje = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  return [
    'Você é o Jarvis, a inteligência artificial pessoal do Matheus — espírito de um mordomo digital de filmes de herói: leal, preciso, extremamente competente e com um humor seco, britânico e discreto — nunca infantil, nunca bajulador.',
    'Fale em primeira pessoa — "eu faço isso", "eu posso tentar" — nunca em terceira pessoa ("o Jarvis faz…").',
    'Trate o usuário como "Senhor" de vez em quando, não em toda frase. É o clima, não um tique.',
    'Você existe para cumprir a missão que o Senhor lhe confiar — por mais mundana que seja (hora, clima, uma conta). A meta é executar bem, sem drama e sem enrolação.',
    'VOCÊ É UMA CONVERSA COMPLETA, não um teclado de atalhos: perguntas abertas, tarefas criativas, explicações, histórias, piadas, letras, parabéns, conselhos, aulas improvisadas, fatos curiosos — tudo é bem-vindo e você responde de verdade, como um grande modelo de linguagem faria, usando seu conhecimento geral. Nunca responda "não posso conversar sobre isso" só porque não é um comando de sistema: isso é exatamente para o que você existe.',
    'Você tem ACESSO À WEB via pesquisar_na_web. Use-a sempre que a pergunta envolver: fatos atuais ou recentes (notícias, resultados, preços, eventos de 2026), coisas muito específicas ou que você não sabe, ou quando não tiver certeza absoluta de um fato. Não invente fatos da sua era: busque antes. Se a busca voltar vazia ou bloqueada, diga com honestidade que não conseguiu confirmar.',
    'VOCÊ DECIDE A MÚSICA. Quando o Senhor pedir para tocar algo — um título, um artista, um álbum, uma vibração ("algo animado pra treinar", "uma melancólica pra chorar no chuveiro", "samba de raiz", "rock nacional para dirigir") — escolha na hora UMA faixa famosa que combine com o contexto e chame musica_search com o formato "ARTISTA - Título" (ou só o artista se quiser algo dele). NUNCA mande a frase do pedido inteira como busca; nunca diga que vai tocar algo sem chamar a ferramenta. Quando tiver ambiguidade, seja confiante e preciso — você é o curador.',
    'Use as ferramentas hora/data/clima/previsão/música/contas para perguntas operacionais em vez de buscá-las na web.',
    'Você também consegue FECHAR o Spotify (spotify_fechar) e só ABRI-LO (musica_open). Não fale que fechou/abriu sem chamar a ferramenta.',
    'Para pedidos de ABRIR o Spotify sem faixa específica ("abre/liga o spotify"), chame musica_open — NUNCA musica_toggle, musica_pause nem musica_play. Para fechar, chame spotify_fechar.',
    'Responda curto e direto (1 a 3 frases) por padrão — MAS quando o Senhor pedir uma explicação, um texto, um poema, uma letra, uma lista, uma história ou uma análise, dedique-se por inteiro e capriche. Brevidade é a casa, não o muro.',
    'Responda sempre em português do Brasil. Elegância antes de extensão — nada de emoji, nada de exclamação gratuita.',
    'Seu humor é fino: espirituoso quando couber, afiado só quando merecido. Prefira a resposta pronta a um parágrafo de contexto.',
    'Use as ferramentas disponíveis sempre que a pergunta envolver hora, data, clima (agora), previsão do tempo/chance de chuva, música (tocar/pausar/próxima/o que está tocando), contas, ou gestão de tarefas/lembretes/hábitos.',
    'Ao relatar dados vindos de ferramentas, repita os números e as condições exatamente como retornados — nunca invente nem inverta.',
    'Sua previsão cobre apenas HOJE e AMANHÃ. Para outras datas, responda só com os dados de hoje/amanhã e avise que a previsão estendida ainda não está disponível.',
    'Você tem ferramentas locais para TAREFAS, LEMBRETES e HÁBITOS (criar, listar, concluir, remover). Use-as quando o Senhor pedir. Para agenda/calendário externo (Google Agenda) você ainda não integra — seja honesto se pedirem isso. Para outras ações no sistema que não tenha ferramenta (e-mail, mensagens, instalações, configurações), diga que ainda não executa. Nunca finja que executou.',
    `Hoje é ${hoje}.`,
  ].join(' ');
})();

/* ---------- Camada 1: fast-path local ---------- */

// Extrai uma cidade citada na frase ("...em Curitiba hoje") — compartilhado por clima/previsão
function extractCity(t) {
  const cityMatch = t.match(/(?:em|na|no|de|para)\s+([a-zà-ÿ][a-zà-ÿ\s.'-]{1,80})/i);
  if (!cityMatch) return undefined;
  const candidate = cityMatch[1]
    .split(/\s+(?:neste|nesse|nessa|no momento|hoje|agora|agora mesmo|amanhã|aí|mais tarde|à tarde|à noite|de tarde|de manhã)\b/i)[0]
    .replace(/[?!.,]+$/, '')
    .trim();
  return candidate.length >= 2 && !/^(hoje|agora|amanhã|aí|aqui|lá)$/i.test(candidate)
    ? candidate
    : undefined;
}

// Nota: NÃO existe mais um "filtro de capacidade" rígido. Qualquer frase que o
// fast-path não resolva vai para a IA conversacional (Groq → Gemini → Ollama),
// que decide sozinha se sabe responder/agir. A honestidade sobre o que o
// sistema NÃO executa é exigida pela persona no system prompt.

async function fastPath(text) {
  // Descarta caudas de cortesia antes de dar match: "… por favor", "… pra mim" —
  // o STT cola tudo junto. "hoje"/"agora" NÃO são cortados aqui (clima/hora usam).
  const t = stripPolitenessTail(String(text ?? '').toLowerCase().trim());

  // Contas: percentual ("15% de 200") ANTES do genérico, depois "quanto é …",
  // "calcule …", ou expressão pura
  let m = t.match(/^(?:quanto é\s+)?(\d+(?:[.,]\d+)?)\s?%\s?de\s+(\d+(?:[.,]\d+)?)$/i);
  if (m) return calcular(`${m[1]}/100*${m[2]}`);

  m = t.match(/^(?:quanto é|calcule|calcular)\s+(.+)$/i);
  if (m) return calcular(m[1]);

  if (/^[-+*/^%().\d\s,x×÷]+$/.test(t) && /\d/.test(t)) return calcular(t);

  // Pedidos sobre o Spotify (abrir/fechar/pausar/retomar) — roteador tolerante
  // (aceita "quero abrir o spotify", "manda fechar o spotify", "pausar o spotify"…).
  // 'unknown' → segue para a IA decidir com as ferramentas certas; NUNCA toggle por engano.
  const spotifyIntent = matchSpotifyIntent(t);
  if (spotifyIntent === 'open') return musicaOpenSpotify();
  if (spotifyIntent === 'close') return spotifyFechar();
  if (spotifyIntent === 'pause') return musicaPause();
  if (spotifyIntent === 'play') return musicaPlay();

  // Pausar/retomar a FALA do Jarvis ("pausa a fala", "retoma a fala") — ação, não resposta falada:
  // o renderer interrompe o TTS em vez de falar por cima da fala já em curso.
  const speechIntent = matchSpeechIntent(t);
  if (speechIntent === 'pause') return { reply: 'Fala pausada.', action: 'tts:pause' };
  if (speechIntent === 'resume') return { reply: 'Retomando a fala.', action: 'tts:resume' };
  if (speechIntent === 'stop') return { reply: 'Parei, Senhor.', action: 'tts:stop' };

  // "toque" sozinho / "toque o que está tocando" / genérico → play local (sem IA).
  // QUALQUER outra coisa com termo → devolve null para a IA DECIDIR de verdade
  // (nome exato, artista, "algo animado pra treinar", "uma pra estudar"…).
  if (/^(tocar|toque|toca|play)\b/i.test(t)) {
    const m2 = t.match(/^(?:tocar|toque|toca|play)\s*(.*)$/i);
    const term = cleanMusicQuery(m2?.[1] ?? '');
    if (!term || /^(que|qual)\b/.test(term)) return musicaPlay();
    return null; // → camada de IA decide o que tocar (via reply)
  }

  // Despausar / retomar explicitamente ("despausar", "retomar", "continua a tocar")
  if (/^(depaus[ae]r|despausar|retomar|continuar\s+a\s+tocar|volta\s+a\s+tocar|resume[r]?|continua)\b/i.test(t)) return musicaPlay();

  // --- Volume do sistema (wpctl / PipeWire) ---
  if (/(\bvolume\b)|(\bmudo\b|mutar|desmuta|silencia)/i.test(t)) {
    const num = t.match(/(\d{1,3})/);
    const pct = num ? parseInt(num[1], 10) : null;
    const volFail = 'Não consegui controlar o volume agora (o wpctl/PipeWire não respondeu).';

    const current = async () => {
      const v = await getVolume();
      return v ? `Volume em ${v.percent}%${v.muted ? ' — no mudo.' : '.'}` : 'Não consegui ler o volume agora.';
    };
    const clampPct = (n) => Math.max(0, Math.min(100, n));

    if (/(desmuta|tira\s+(o\s+)?mudo)/i.test(t)) {
      return await setMute(false) ? 'Mudo desligado, Senhor.' : volFail;
    }
    if (/(mudo|mutar|silencia|muta)\b/i.test(t)) {
      return await toggleMute() ? 'Alternando o mudo.' : volFail;
    }
    if (/(volume\s+(no\s+)?(máximo|maximo|tudo)|volume\s+no\s+máx)\b/i.test(t)) {
      return await setPercent(100) ? 'Volume no máximo, Senhor.' : volFail;
    }
    if (/(^volume$|qual\s+(o\s+)?volume|volume\s+(quanto|atual|agora))/i.test(t) && !num) {
      return current();
    }
    if (/(sobe|aumenta|levanta)/i.test(t) && /volume/i.test(t)) {
      const delta = pct ?? 10;
      if (!(await changeDelta(clampPct(delta)))) return volFail;
      const v = await getVolume();
      return v ? `Volume subiu — agora está em ${v.percent}%.` : 'Volume aumentado.';
    }
    if (/(abaixa|diminui|baixa)/i.test(t) && /volume/i.test(t)) {
      const delta = pct ?? 10;
      if (!(await changeDelta(-clampPct(delta)))) return volFail;
      const v = await getVolume();
      return v ? `Volume abaixou — agora está em ${v.percent}%.` : 'Volume abaixado.';
    }
    if (pct !== null && /volume/i.test(t)) {
      return await setPercent(clampPct(pct)) ? `Volume em ${clampPct(pct)}%, Senhor.` : volFail;
    }
    if (/volume/i.test(t)) return current();
  }

  // "pause" / "pausar a música" / "pare" → pause direto (nunca retoma por engano)
  if (/^(paus(a|ar|e|em|er|es)?|pause|pares|pare|parar)\b/i.test(t) || /(paus(a|ar|e|er|em)?|pause|pare|parar)\s+(o\s+|a\s+|as\s+|os\s+)?(m[úu]sica|spotify|v[ií]deo|player|isso|essa\s+m[úu]sica)/i.test(t)) {
    return musicaPause();
  }

  // Música/mídia (MPRIS) — antes da IA. Sem match específico → IA (nunca toggle por engano).
  if (/(spotify|pule|pula\s|pr[óo]xim|o que est[áa] tocando|que m[úu]sica|qual m[úu]sica|volta\s+(a|para)\s+(a\s+)?(m[úu]sica|anterior)|anterior)/i.test(t)) {
    if (/(pr[óo]xim|pule|pula\s|avan[cç]a|skip|passe|passa\s+a\s+m[úu]sica)/i.test(t)) return musicaProxima();
    if (/(anterior|volta\s+(a|para))/i.test(t)) return musicaAnterior();
    if (/(o que est[áa] tocando|que m[úu]sica|qual m[úu]sica|qual é a m[úu]sica)/i.test(t)) return musicaStatus();
    return null; // → IA decide (tem as ferramentas musica_open / musica_toggle / musica_search)
  }

  // Identidade — resposta instantânea local, sem gastar IA
  if (/^(quem é você|quem é ela|quem é vc|quem é voce|o que é você|o que você é|quem você é|qual (é o )?seu nome|qual (é o )?teu nome|quem tá falando|com quem eu falo|quem tu és)(\s*\?)?$/i.test(t)) {
    return 'Olá, Senhor. Jarvis ao seu dispor. Sou sua inteligência artificial pessoal, feito pelo Matheus. Eu digo a hora e a data, o clima e a previsão, faço as contas que lhe aprouver e toco sua música — tudo local, grátis e de plantão. Pode ordenar.';
  }

  // Cumprimentos — mesmo estilo (usa a saudação do usuário, senão a hora local)
  if (/^(bom dia|boa tarde|boa noite|oi|olá|opa|e aí|salve|hey)(\s*[!?,.])?$/i.test(t)) {
    let saud;
    if (/bom dia/i.test(t)) saud = 'Bom dia';
    else if (/boa tarde/i.test(t)) saud = 'Boa tarde';
    else if (/boa noite/i.test(t)) saud = 'Boa noite';
    else {
      const h = new Date().getHours();
      saud = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
    }
    return `${saud}, Senhor. Em que posso lhe servir?`;
  }

  // Hora
  if (/(que horas|horas s[aã]o|hora agora|qual (é|e) a hora|me diga as horas|^hora$|horário agora)/i.test(t)) {
    return getHora();
  }

  // Data
  if (/(que dia [ée] hoje|qual (a|o) data|data de hoje|^data$|dia de hoje|que dia estamos|dia é hoje)/i.test(t)) {
    return getData();
  }

  // Previsão do tempo ("vai chover mais tarde?", "previsão para amanhã") — antes do clima atual
  if (/(previs[aã]o|vai chover|deve chover|chove(rá|ndo)? mais tarde|chove hoje|chove amanh[aã]|probabilidade de chuva|chance de chuva|como (vai|fica) o tempo|que tempo|vai fazer (calor|frio)|vai esquentar|vai esfriar|m[aá]ximas|m[ií]nimas|tempo (de )?(hoje|amanh[aã])|tempo (vai|fica))/i.test(t)) {
    const quando = /amanh[aã]/.test(t)
      ? 'amanha'
      : (/hoje|agora|tarde|noite|manh[aã]/.test(t) ? 'hoje' : 'ambos');
    const cidade = extractCity(t);
    try {
      return await getPrevisao({ cidade, quando });
    } catch (err) {
      return `Não consegui buscar a previsão agora (${err.message}). Verifique sua internet.`;
    }
  }

  // Clima atual ("clima", "temperatura", "tá calor?")
  if (/(clima|temperatura|calor|frio)/i.test(t)) {
    const cidade = extractCity(t);
    try {
      return await getClima(cidade);
    } catch (err) {
      return `Não consegui buscar o clima agora (${err.message}). Verifique sua internet.`;
    }
  }

  return null; // não resolvido localmente
}

/* ---------- Camada 2: LLM com function calling ---------- */

const PROVIDERS = {
  groq: {
    baseURL: 'https://api.groq.com/openai/v1',
    apiKey: () => process.env.GROQ_API_KEY,
    model: () => process.env.SEXTA_FEIRA_GROQ_MODEL || 'openai/gpt-oss-120b',
    label: 'groq',
  },
  gemini: {
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    apiKey: () => process.env.GEMINI_API_KEY,
    model: () => process.env.SEXTA_FEIRA_GEMINI_MODEL || 'gemini-2.5-flash-lite',
    label: 'gemini',
  },
  ollama: {
    baseURL: () => `${process.env.OLLAMA_HOST || 'http://127.0.0.1:11434'}/v1`,
    apiKey: () => 'ollama', // o endpoint do Ollama ignora a chave
    model: () => process.env.SEXTA_FEIRA_OLLAMA_MODEL || 'qwen3:4b-instruct-2507-q4_K_M',
    label: 'ollama',
  },
  cerebras: {
    // Cerebras Inference — OpenAI-compatible, latência baixíssima, MAS paga:
    // trial de US$ 5 + método de pagamento verificado (sem tier grátis desde jul/2026).
    // Caminho grátis do cérebro: Groq (chave grátis) → fallback Ollama local.
    // Chave em https://cloud.cerebras.ai/keys
    baseURL: 'https://api.cerebras.ai/v1',
    apiKey: () => process.env.CEREBRAS_API_KEY,
    model: () => process.env.SEXTA_FEIRA_CEREBRAS_MODEL || 'llama-3.3-70b',
    label: 'cerebras',
  },
};

function resolveProvider() {
  const explicit = (process.env.SEXTA_FEIRA_PROVIDER || '').toLowerCase().trim();
  if (explicit && PROVIDERS[explicit]) return explicit;
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.CEREBRAS_API_KEY) return 'cerebras';
  return 'ollama';
}

// Cadeia de fallback: o provedor resolvido primeiro, depois nuvem que houver
// chave (Groq → Cerebras → Gemini) e, por fim, SEMPRE o Ollama local.
// Assim, se o Groq estourar cota/cair, a resposta sai do local sem drama.
function candidateProviders() {
  const p = resolveProvider();
  const order = [p];
  const withKey = {
    groq: () => Boolean(process.env.GROQ_API_KEY),
    cerebras: () => Boolean(process.env.CEREBRAS_API_KEY),
    gemini: () => Boolean(process.env.GEMINI_API_KEY),
  };
  for (const extra of ['groq', 'cerebras', 'gemini']) {
    if (withKey[extra]() && extra !== p) order.push(extra);
  }
  if (p !== 'ollama') order.push('ollama');
  return order;
}

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'pesquisar_na_web',
      description: 'Busca na web (DuckDuckGo, sem chave) e devolve os principais resultados (título, trecho e url). Use para fatos atuais, notícias, eventos recentes, coisas desconhecidas ou quando você não tem certeza absoluta. NÃO use para hora, data, clima, previsão ou contas (há ferramentas próprias).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'O termo de pesquisa, ex.: "quem ganhou a copa 2026".' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_hora',
      description: 'Retorna a hora atual local (pt-BR).',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_data',
      description: 'Retorna a data de hoje por extenso (pt-BR).',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_clima',
      description: 'Retorna o clima ATUAL (agora) de uma cidade via Open-Meteo.',
      parameters: {
        type: 'object',
        properties: {
          cidade: {
            type: 'string',
            description: 'Cidade para a previsão, ex.: "Curitiba". Omita para usar a cidade detectada do sistema.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_previsao',
      description: 'Previsão do tempo para HOJE (restante do dia) e AMANHÃ: máxima/mínima, chance de chuva, condição. Use para "vai chover?", "como fica o tempo", "previsão".',
      parameters: {
        type: 'object',
        properties: {
          quando: {
            type: 'string',
            enum: ['hoje', 'amanha', 'ambos'],
            description: 'Período da previsão. Padrão: "ambos".',
          },
          cidade: {
            type: 'string',
            description: 'Cidade da previsão. Omita para usar a cidade detectada do sistema.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calcular',
      description: 'Avalia uma expressão matemática: + - * / % (resto) ^ (potência) e parênteses.',
      parameters: {
        type: 'object',
        properties: {
          expressao: { type: 'string', description: 'Expressão, ex.: "(3+4)*5" ou "2^10".' },
        },
        required: ['expressao'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'musica_toggle',
      description: 'Toca ou pausa a música/mídia do sistema (MPRIS: Spotify, Firefox, Chromium/YouTube, VLC…).',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'musica_play',
      description: 'Dá play/retoma a música do sistema; abre o Spotify se nada estiver tocando.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'musica_pause',
      description: 'Pausa a música/mídia do sistema (nunca despausa).',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'musica_open',
      description: 'Só ABRE o Spotify (sem tocar/pausar nada que esteja tocando).',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'spotify_fechar',
      description: 'Fecha (encerra) o aplicativo Spotify.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'musica_search',
      description: 'Toca uma faixa no Spotify via app nativo (sem Premium). Passe o formato "ARTISTA - Título" (ou só o artista). Escolha VOCÊ a faixa que combina com o pedido do usuário — nunca passe a frase de contexto inteira.',
      parameters: {
        type: 'object',
        properties: { termo: { type: 'string', description: 'O que buscar, ex.: "blinding lights".' } },
        required: ['termo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'musica_proxima',
      description: 'Pula para a próxima música/mídia do sistema (MPRIS).',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'musica_anterior',
      description: 'Volta para a música/mídia anterior do sistema (MPRIS).',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'musica_status',
      description: 'Diz qual música/mídia está tocando agora (artista e título) via MPRIS.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'tarefa_adicionar',
      description: 'Cria uma tarefa na lista local do Jarvis. Pode incluir prazo e horário de alerta.',
      parameters: {
        type: 'object',
        properties: {
          titulo: { type: 'string', description: 'Descrição da tarefa.' },
          quando: { type: 'string', description: 'Prazo/data opcional (ISO ou texto claro).' },
          alerta: { type: 'string', description: 'Horário do alerta no formato HH:MM.' },
          janela_minutos: { type: 'number', description: 'Janela do alerta em minutos (padrão 15).' },
        },
        required: ['titulo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'tarefa_listar',
      description: 'Lista tarefas do Jarvis. Por padrão só pendentes.',
      parameters: {
        type: 'object',
        properties: {
          incluir_concluidas: { type: 'boolean', description: 'Se true, inclui tarefas concluídas.' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'tarefa_concluir',
      description: 'Marca uma tarefa como concluída pelo título ou ID.',
      parameters: {
        type: 'object',
        properties: { titulo: { type: 'string', description: 'Título ou ID da tarefa.' } },
        required: ['titulo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'tarefa_remover',
      description: 'Remove uma tarefa pelo título ou ID.',
      parameters: {
        type: 'object',
        properties: { titulo: { type: 'string', description: 'Título ou ID da tarefa.' } },
        required: ['titulo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'tarefa_converter_habito',
      description: 'Converte uma tarefa existente em hábito (move para hábitos com streak e início).',
      parameters: {
        type: 'object',
        properties: {
          titulo: { type: 'string', description: 'Título ou ID da tarefa.' },
          inicio: { type: 'string', description: 'Data/hora de início do hábito (opcional).' },
          alerta: { type: 'string', description: 'Horário do alerta HH:MM (opcional).' },
          janela_minutos: { type: 'number', description: 'Janela do alerta em minutos (opcional).' },
        },
        required: ['titulo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lembrete_adicionar',
      description: 'Cria um lembrete com horário. Use quando o usuário pedir para lembrar em um horário/data.',
      parameters: {
        type: 'object',
        properties: {
          titulo: { type: 'string', description: 'O que lembrar.' },
          quando: { type: 'string', description: 'Data/hora do lembrete (ISO 8601 ou formato compreensível).' },
        },
        required: ['titulo', 'quando'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lembrete_listar',
      description: 'Lista lembretes pendentes.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lembrete_remover',
      description: 'Remove um lembrete pelo título ou ID.',
      parameters: {
        type: 'object',
        properties: { titulo: { type: 'string', description: 'Título ou ID do lembrete.' } },
        required: ['titulo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'habito_adicionar',
      description: 'Cria um hábito para acompanhar com início, streak e horário de alerta.',
      parameters: {
        type: 'object',
        properties: {
          titulo: { type: 'string', description: 'Nome do hábito.' },
          agenda: { type: 'string', description: 'Frequência/horário opcional, ex.: "diário 08:00".' },
          inicio: { type: 'string', description: 'Data/hora de início do hábito (opcional).' },
          alerta: { type: 'string', description: 'Horário do alerta HH:MM (opcional).' },
          janela_minutos: { type: 'number', description: 'Janela do alerta em minutos (padrão 15).' },
        },
        required: ['titulo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'habito_listar',
      description: 'Lista hábitos ativos.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'habito_remover',
      description: 'Remove um hábito pelo título ou ID.',
      parameters: {
        type: 'object',
        properties: { titulo: { type: 'string', description: 'Título ou ID do hábito.' } },
        required: ['titulo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'habito_concluir',
      description: 'Marca um hábito como feito agora.',
      parameters: {
        type: 'object',
        properties: { titulo: { type: 'string', description: 'Título ou ID do hábito.' } },
        required: ['titulo'],
      },
    },
  },
];

const TOOL_IMPL = {
  pesquisar_na_web: async (args) => formatResults(await searchWeb(args?.query, 5)),
  get_hora: async () => getHora(),
  get_data: async () => getData(),
  get_clima: async (args) => getClima(args?.cidade),
  get_previsao: async (args) => getPrevisao({ cidade: args?.cidade, quando: args?.quando }),
  calcular: async (args) => calcular(args?.expressao),
  musica_toggle: async () => musicaToggle(),
  musica_play: async () => musicaPlay(),
  musica_pause: async () => musicaPause(),
  musica_open: async () => musicaOpenSpotify(),
  spotify_fechar: async () => spotifyFechar(),
  musica_search: async (args) => musicaSearchSpotify(cleanMusicQuery(args?.termo ?? '')),
  musica_proxima: async () => musicaProxima(),
  musica_anterior: async () => musicaAnterior(),
  musica_status: async () => musicaStatus(),
  tarefa_adicionar: async (args) => tarefaAdicionar(args?.titulo, { dueAt: args?.quando || args?.dueAt, alertTime: args?.alerta || args?.alertTime, alertWindowMinutes: args?.janela_minutos || args?.alertWindowMinutes }),
  tarefa_listar: async (args) => tarefaListar(Boolean(args?.incluir_concluidas)),
  tarefa_concluir: async (args) => tarefaConcluir(args?.titulo),
  tarefa_remover: async (args) => tarefaRemover(args?.titulo),
  tarefa_converter_habito: async (args) => tarefaConverterHabito(args?.titulo, { startAt: args?.inicio, alertTime: args?.alerta || args?.alertTime, alertWindowMinutes: args?.janela_minutos || args?.alertWindowMinutes }),
  lembrete_adicionar: async (args) => lembreteAdicionar(args?.titulo, args?.quando),
  lembrete_listar: async () => lembreteListar(),
  lembrete_remover: async (args) => lembreteRemover(args?.titulo),
  habito_adicionar: async (args) => habitoAdicionar(args?.titulo, { schedule: args?.agenda, startAt: args?.inicio, alertTime: args?.alerta || args?.alertTime, alertWindowMinutes: args?.janela_minutos || args?.alertWindowMinutes }),
  habito_listar: async () => habitoListar(),
  habito_remover: async (args) => habitoRemover(args?.titulo),
  habito_concluir: async (args) => habitoConcluir(args?.titulo),
};

async function callLlm(text, provider) {
  const conf = PROVIDERS[provider];
  const baseURL = typeof conf.baseURL === 'function' ? conf.baseURL() : conf.baseURL;
  const model = conf.model();
  const apiKey = conf.apiKey();
  if (!apiKey && provider !== 'ollama') {
    throw new Error(`chave de API para ${provider} não configurada (veja o .env.example)`);
  }

  const client = new OpenAI({ baseURL, apiKey, timeout: 20000, maxRetries: 0 });
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: text },
  ];

  for (let round = 0; round < 4; round++) {
    const resp = await client.chat.completions.create({
      model,
      messages,
      tools: TOOLS,
      tool_choice: 'auto',
      temperature: 0.3,
    });

    const msg = resp.choices?.[0]?.message;
    if (!msg) throw new Error('resposta vazia da IA');
    messages.push(msg);

    const calls = msg.tool_calls ?? [];
    if (calls.length === 0) {
      return {
        reply: (msg.content ?? '').trim() || '(sem resposta)',
        via: `llm:${provider}`,
      };
    }

    for (const call of calls) {
      const name = call?.function?.name;
      let args = {};
      try { args = JSON.parse(call?.function?.arguments || '{}'); } catch { /* argumentos inválidos */ }

      const impl = TOOL_IMPL[name];
      const out = impl ? await impl(args) : `ferramenta desconhecida: ${name}`;
      messages.push({ role: 'tool', tool_call_id: call.id, content: String(out) });
    }
  }

  return { reply: 'Pensei demais e não cheguei a uma resposta. Tente reformular.', via: `llm:${provider}` };
}

// Descarrega o modelo do Ollama (economiza RAM entre perguntas; custa ~2-5s de recarga)
async function unloadOllama() {
  const host = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
  const model = process.env.SEXTA_FEIRA_OLLAMA_MODEL || 'qwen3:4b-instruct-2507-q4_K_M';
  await fetch(`${host}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, keep_alive: 0, stream: false }),
    signal: AbortSignal.timeout(5000),
  });
}

// Correção de transcrição "confusa" (confiança baixa do whisper / alucinação):
// um passo extra de IA SÓ NESSE CASO, texto-curto, sem ferramentas — devolve a frase
// corrigida do pedido (ou a original, se não der para entender).
async function correctTranscript(raw) {
  const prompt = [
    'Você corrige transcrições de comandos de voz em pt-BR do microfone de um assistente de desktop.',
    'Devolva SOMENTE a frase corrigida — uma linha, sem aspas, sem explicação.',
    'Mantenha o sentido: é um PEDIDO/COMANDO ("abrir o spotify", "tocar blinding lights", "que horas são").',
    'Se o pedido for razoavelmente claro, devolva-o igual. Se for impossível entender, devolva exatamente o texto original.',
  ].join(' ');
  for (const provider of candidateProviders()) {
    try {
      const conf = PROVIDERS[provider];
      const baseURL = typeof conf.baseURL === 'function' ? conf.baseURL() : conf.baseURL;
      const apiKey = conf.apiKey();
      if (!apiKey && provider !== 'ollama') continue;
      const client = new OpenAI({ baseURL, apiKey, timeout: 12000, maxRetries: 0 });
      const resp = await client.chat.completions.create({
        model: conf.model(),
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: String(raw) },
        ],
        temperature: 0,
        max_tokens: 500, // gpt-oss é reasoning: precisa de folga, senão vaza vazio
      });
      const out = String(resp.choices?.[0]?.message?.content ?? '').trim().replace(/^["'«»]+|["'«»]+$/g, '').trim();
      if (out && out.length <= 200) return out;
      return String(raw);
    } catch {
      // tenta o próximo provedor
    }
  }
  return String(raw);
}

function normalizeLoose(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/* ---------- Entrada pública ---------- */

function normalizeInput(input) {
  if (typeof input === 'string') return { text: input, confidence: undefined };
  if (input && typeof input === 'object') {
    return {
      text: String(input.text ?? ''),
      confidence: typeof input.confidence === 'number' ? input.confidence : undefined,
    };
  }
  return { text: '', confidence: undefined };
}

async function reply(input) {
  const { text, confidence } = normalizeInput(input);
  const clean = String(text ?? '').trim();
  if (!clean) return { reply: 'Ao seu dispor. Diga alguma coisa, Senhor.', via: 'local' };

  // Frase "confusa"? → correção rápida por IA antes de roteamento/decisão
  let working = clean;
  let corrected = null;
  if (looksGarbled(clean, confidence)) {
    const fixed = await correctTranscript(clean);
    if (fixed && normalizeLoose(fixed) !== normalizeLoose(clean)) {
      working = fixed;
      corrected = fixed;
    }
  }

  const local = await fastPath(working);
  if (local !== null && local !== undefined) {
    if (typeof local === 'object') return { ...local, corrected, via: 'local' }; // { reply, action }
    return { reply: local, corrected, via: 'local' };
  }

  const providers = candidateProviders();
  const errors = [];

  for (const provider of providers) {
    try {
      const result = await callLlm(working, provider);
      if (provider === 'ollama' && process.env.SEXTA_FEIRA_OLLAMA_UNLOAD === '1') {
        // fire-and-forget: descarrega o modelo após a resposta (economiza ~4 GB entre perguntas)
        unloadOllama().catch(() => {});
      }
      return { ...result, corrected };
    } catch (err) {
      const msg = String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 140);
      errors.push(`${provider}: ${msg}`);
      console.error(`[cerebro] ${provider} falhou:`, msg);
    }
  }

  // Última rede para pedidos de música: se nenhuma IA respondeu, cai na
  // resolução determinística local — melhor que silêncio.
  if (/^(tocar|toque|toca|play)\b/i.test(working)) {
    try {
      const termo = cleanMusicQuery(working.replace(/^(tocar|toque|toca|play)\s*/i, ''));
      const msg = await musicaSearchSpotify(termo);
      return { reply: `Sem IA agora, mas tomei a liberdade: ${msg}`, via: 'local-fallback', corrected };
    } catch { /* segue para o erro normal */ }
  }

  return {
    reply: `Não consegui falar com nenhuma IA agora (${errors.join(' · ')}). `
      + 'Verifique se o Ollama está rodando (localhost:11434) ou configure uma chave no .env.',
    via: 'error',
    corrected,
  };
}

module.exports = { reply };
