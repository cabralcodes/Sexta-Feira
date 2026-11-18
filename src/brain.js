'use strict';

// Cérebro da Sexta-Feira.
// Camadas (inspirado no Kobi):
//   1. fast-path local (regex) — hora, data, clima, contas sem IA
//   2. LLM compatível com OpenAI com function calling
//   3. fallback amigável quando nada está configurado

const OpenAI = require('openai');
const { loadEnv } = require('./env');
const { getHora, getData, getClima, getPrevisao, calcular } = require('./tools');
const { toggle: musicaToggle, play: musicaPlay, pause: musicaPause, openSpotify: musicaOpenSpotify, searchSpotify: musicaSearchSpotify, next: musicaProxima, previous: musicaAnterior, status: musicaStatus } = require('./music');

loadEnv();

const SYSTEM_PROMPT = (() => {
  const hoje = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  return [
    'Fale de você sempre em primeira pessoa — "eu sou a Sexta-Feira", "eu faço isso", "eu posso te ajudar" — nunca em terceira pessoa ("a Sexta-Feira faz…").',
    'Você é a Sexta-Feira, assistente pessoal de desktop do Matheus.',
    'Responda sempre em português do Brasil, de forma curta e direta (1 a 3 frases), sem emojis.',
    'Use as ferramentas disponíveis sempre que a pergunta envolver hora, data, clima (agora), previsão do tempo/chance de chuva, música (tocar/pausar/próxima/o que está tocando) ou contas.',
    'Ao relatar dados vindos de ferramentas, repita os números e as condições exatamente como retornados — nunca invente nem inverta.',
    'Sua previsão cobre apenas HOJE e AMANHÃ. Para outras datas, responda só com os dados de hoje/amanhã e avise que a previsão estendida ainda não está disponível.',
    'Se o usuário pedir uma tarefa que você não consegue fazer (abrir apps, agenda, lembretes, etc.), responda exatamente: "Ainda não estou preparada para fazer isso." — não invente capacidades.',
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

// Coisas que ela AINDA não faz (música, apps, agenda, lembretes, sistema…) —
// responder com honestidade em vez de deixar a IA alucinar um "comando".
function unsupportedCapability(t) {
  return /(abre\s|abra\s|abrir\s|inicia\s+o\s+app|agenda|calend|lembra|lembrete|anota|marcar\s+reun|reunião|consulta|alarme|acordar|google|pesquis|busca\s+na\s+web|instalar|baixar|volume|wifi|wi-fi|bluetooth|modo\s+noturno|captura|screenshot|email|whatsapp|mensagem)/i.test(t);
}

async function fastPath(text) {
  const t = text.toLowerCase().trim();

  // Contas: percentual ("15% de 200") ANTES do genérico, depois "quanto é …",
  // "calcule …", ou expressão pura
  let m = t.match(/^(?:quanto é\s+)?(\d+(?:[.,]\d+)?)\s?%\s?de\s+(\d+(?:[.,]\d+)?)$/i);
  if (m) return calcular(`${m[1]}/100*${m[2]}`);

  m = t.match(/^(?:quanto é|calcule|calcular)\s+(.+)$/i);
  if (m) return calcular(m[1]);

  if (/^[-+*/^%().\d\s,x×÷]+$/.test(t) && /\d/.test(t)) return calcular(t);

  // Abrir o Spotify (sem tocar no que estiver tocando no momento)
  if (/^(abre|abra|abrir)\s+(o\s+)?spotify\b/i.test(t)) return musicaOpenSpotify();

  // "toque <algo>" / "toque" sozinho → play via MPRIS; com termo → abre busca do Spotify
  if (/^(tocar|toque|toca|play)\b/i.test(t)) {
    const m2 = t.match(/^(?:tocar|toque|toca|play)\s*(.*)$/i);
    const term = (m2?.[1] ?? '').trim();
    const stripped = term
      .replace(/(^|\s)(uma|um|alguma|algo|qualquer|continuar|resto|música|musica|coisa|nada|aí|lá|agora|por\s+favor|pra\s+mim|por\s+enquanto)(?=\s|$)/giu, ' ')
      .replace(/^\s*(de|da|do)\s+/i, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!stripped) return musicaPlay();
    return musicaSearchSpotify(stripped);
  }

  // "pause" / "pausa a música" / "pare" → pause direto (nunca retoma por engano)
  if (/^(paus[ae]|pause|pare)\b/i.test(t) || /(paus[ae]|pause|pare)\s+(a\s+)?(m[úu]sica|spotify|v[ií]deo|player|isso|essa\s+m[úu]sica)/i.test(t)) {
    return musicaPause();
  }

  // Música/mídia (MPRIS) — antes da IA
  if (/(spotify|pule|pula\s|pr[óo]xim|o que est[áa] tocando|que m[úu]sica|qual m[úu]sica|volta\s+(a|para)\s+(a\s+)?(m[úu]sica|anterior)|anterior)/i.test(t)) {
    if (/(pr[óo]xim|pule|pula\s|avan[cç]a|skip|passe|passa\s+a\s+m[úu]sica)/i.test(t)) return musicaProxima();
    if (/(anterior|volta\s+(a|para))/i.test(t)) return musicaAnterior();
    if (/(o que est[áa] tocando|que m[úu]sica|qual m[úu]sica|qual é a m[úu]sica)/i.test(t)) return musicaStatus();
    return musicaToggle();
  }

  // Identidade — resposta instantânea local, sem gastar IA
  if (/^(quem é você|quem é ela|quem é vc|quem é voce|o que é você|o que você é|quem você é|qual (é o )?seu nome|qual (é o )?teu nome|quem tá falando|com quem eu falo|quem tu és)(\s*\?)?$/i.test(t)) {
    return 'Olá! Meu nome é Sexta-Feira e eu sou uma assistente pessoal feita pelo dev Matheus Augusto. '
      + 'Tô aqui para tornar seu dia mais leve: digo a hora e a data, busco o clima e a previsão '
      + 'para qualquer cidade, faço as contas que você pedir e ainda converso sobre quase qualquer '
      + 'assunto — tudo local, grátis e sempre disponível. Pode mandar ver!';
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
    return `${saud}! Em que posso te ajudar?`;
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
    model: () => process.env.SEXTA_FEIRA_GROQ_MODEL || 'qwen/qwen3.8-27b',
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
      name: 'musica_search',
      description: 'Abre a busca do Spotify com um termo (artista, música, playlist…).',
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
];

const TOOL_IMPL = {
  get_hora: async () => getHora(),
  get_data: async () => getData(),
  get_clima: async (args) => getClima(args?.cidade),
  get_previsao: async (args) => getPrevisao({ cidade: args?.cidade, quando: args?.quando }),
  calcular: async (args) => calcular(args?.expressao),
  musica_toggle: async () => musicaToggle(),
  musica_play: async () => musicaPlay(),
  musica_pause: async () => musicaPause(),
  musica_open: async () => musicaOpenSpotify(),
  musica_search: async (args) => musicaSearchSpotify(args?.termo),
  musica_proxima: async () => musicaProxima(),
  musica_anterior: async () => musicaAnterior(),
  musica_status: async () => musicaStatus(),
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

/* ---------- Entrada pública ---------- */

async function reply(text) {
  const clean = String(text ?? '').trim();
  if (!clean) return { reply: 'Diga alguma coisa que eu te ouço.', via: 'local' };

  const local = await fastPath(clean);
  if (local !== null && local !== undefined) {
    return { reply: local, via: 'local' };
  }

  // Capacidade ainda não implementada → recusa honesta, sem chamar IA
  if (unsupportedCapability(clean.toLowerCase())) {
    return {
      reply: 'Ainda não estou preparada para fazer isso. Hoje eu digo a hora, o clima, a previsão e faço contas.',
      via: 'local',
    };
  }

  const providers = candidateProviders();
  const errors = [];

  for (const provider of providers) {
    try {
      const result = await callLlm(clean, provider);
      if (provider === 'ollama' && process.env.SEXTA_FEIRA_OLLAMA_UNLOAD === '1') {
        // fire-and-forget: descarrega o modelo após a resposta (economiza ~4 GB entre perguntas)
        unloadOllama().catch(() => {});
      }
      return result;
    } catch (err) {
      const msg = String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 140);
      errors.push(`${provider}: ${msg}`);
      console.error(`[cerebro] ${provider} falhou:`, msg);
    }
  }

  return {
    reply: `Não consegui falar com nenhuma IA agora (${errors.join(' · ')}). `
      + 'Verifique se o Ollama está rodando (localhost:11434) ou configure uma chave no .env.',
    via: 'error',
  };
}

module.exports = { reply };
