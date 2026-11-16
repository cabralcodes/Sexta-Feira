'use strict';

// Cérebro da Sexta-Feira.
// Camadas (inspirado no Kobi):
//   1. fast-path local (regex) — hora, data, clima, contas sem IA
//   2. LLM compatível com OpenAI com function calling
//   3. fallback amigável quando nada está configurado

const OpenAI = require('openai');
const { loadEnv } = require('./env');
const { getHora, getData, getClima, calcular } = require('./tools');

loadEnv();

const SYSTEM_PROMPT = (() => {
  const hoje = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  return [
    'Você é a Sexta-Feira, assistente pessoal de desktop do Matheus.',
    'Responda sempre em português do Brasil, de forma curta e direta (1 a 3 frases), sem emojis.',
    'Use as ferramentas disponíveis sempre que a pergunta envolver hora, data, clima/temperatura ou contas.',
    'Nunca invente dados de clima: use a ferramenta get_clima.',
    `Hoje é ${hoje}.`,
  ].join(' ');
})();

/* ---------- Camada 1: fast-path local ---------- */

const CAPACITY_HINT =
  'Sem IA configurada, mas consigo ajudar com o básico: '
  + '“que horas são”, “que dia é hoje”, “clima em Curitiba” e contas como “quanto é 15% de 200”. '
  + 'Para conversa livre, veja o .env.example e configure uma chave (Groq/Gemini) ou rode o Ollama.';

async function fastPath(text) {
  const t = text.toLowerCase().trim();

  // Contas: percentual ("15% de 200") ANTES do genérico, depois "quanto é …",
  // "calcule …", ou expressão pura
  let m = t.match(/^(?:quanto é\s+)?(\d+(?:[.,]\d+)?)\s?%\s?de\s+(\d+(?:[.,]\d+)?)$/i);
  if (m) return calcular(`${m[1]}/100*${m[2]}`);

  m = t.match(/^(?:quanto é|calcule|calcular)\s+(.+)$/i);
  if (m) return calcular(m[1]);

  if (/^[-+*/^%().\d\s,x×÷]+$/.test(t) && /\d/.test(t)) return calcular(t);

  // Hora
  if (/(que horas|horas s[aã]o|hora agora|qual (é|e) a hora|me diga as horas|^hora$|horário agora)/i.test(t)) {
    return getHora();
  }

  // Data
  if (/(que dia [ée] hoje|qual (a|o) data|data de hoje|^data$|dia de hoje|que dia estamos|dia é hoje)/i.test(t)) {
    return getData();
  }

  // Clima / temperatura
  if (/(clima|temperatura|que tempo|vai chover|chove hoje|previsão do tempo|calor|frio)/i.test(t)) {
    const cityMatch = t.match(/(?:em|na|no|de|para)\s+([a-zà-ÿ][a-zà-ÿ\s.'-]{1,80})/i);
    let cidade;
    if (cityMatch) {
      // Corta palavras temporais no fim ("clima em Curitiba agora mesmo")
      const candidate = cityMatch[1]
        .split(/\s+(?:neste|nesse|nessa|no momento|hoje|agora|agora mesmo|amanhã|aí)\b/i)[0]
        .replace(/[?!.,]+$/, '')
        .trim();
      if (candidate.length >= 2 && !/^(hoje|agora|amanhã|aí)$/i.test(candidate)) cidade = candidate;
    }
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
    model: () => process.env.SEXTA_FEIRA_GROQ_MODEL || 'llama-3.3-70b-versatile',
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
};

function resolveProvider() {
  const explicit = (process.env.SEXTA_FEIRA_PROVIDER || '').toLowerCase().trim();
  if (explicit && PROVIDERS[explicit]) return explicit;
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return 'ollama';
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
      description: 'Retorna o clima atual de uma cidade via Open-Meteo.',
      parameters: {
        type: 'object',
        properties: {
          cidade: {
            type: 'string',
            description: 'Cidade para a previsão, ex.: "Curitiba". Omita para usar a cidade padrão configurada.',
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
];

const TOOL_IMPL = {
  get_hora: async () => getHora(),
  get_data: async () => getData(),
  get_clima: async (args) => getClima(args?.cidade),
  calcular: async (args) => calcular(args?.expressao),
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

/* ---------- Entrada pública ---------- */

async function reply(text) {
  const clean = String(text ?? '').trim();
  if (!clean) return { reply: 'Diga alguma coisa que eu te ouço.', via: 'local' };

  const local = await fastPath(clean);
  if (local !== null && local !== undefined) {
    return { reply: local, via: 'local' };
  }

  const provider = resolveProvider();
  try {
    return await callLlm(clean, provider);
  } catch (err) {
    const msg = String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 220);
    if (provider === 'ollama' && !process.env.GROQ_API_KEY && !process.env.GEMINI_API_KEY) {
      return { reply: `${CAPACITY_HINT}\n\n(Detalhe técnico: ${msg})`, via: 'fallback' };
    }
    return { reply: `Não consegui falar com a IA (${provider}): ${msg}`, via: 'error' };
  }
}

module.exports = { reply };
