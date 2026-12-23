import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { loadGuildSecrets } from '@moin/db';
import {
  apiLimitReached,
  parseApiLimitEur,
  usageMonth,
  buildSystemPrompt,
  compatBaseUrl,
  compatChat,
  compatModelChain,
  shouldTryNextModel,
  compatModels,
  CompatError,
  COMPAT_PROVIDERS,
  isCompatProvider,
  parseRoyal,
  royalNames,
  royalRuler,
  costMicroUsd,
  extractMemory,
  hasOllamaModel,
  ollamaChat,
  OllamaError,
  ollamaModels,
  parseOllamaEndpoints,
  resolveOllama,
  type FetchLike,
  type JuliaConfig,
  type JuliaMode,
  type OllamaEndpoint,
  claudeEffort,
} from '@moin/shared';
import { appSettings } from './config';
import { db } from './db';
import { isDemoMode } from './env';

/**
 * Julia aus dem Dashboard testen (gleiche Regeln + Persona wie im Bot) und Ollama prüfen.
 * Der Chat selbst läuft im Bot (apps/bot/src/modules/julia).
 */

export interface TestAnswer {
  ok: boolean;
  text: string;
  costMicro: number;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export async function testJulia(
  config: JuliaConfig,
  guildName: string,
  question: string,
  user: { id: string; name: string; guildOwnerId?: string | null },
  guildId = '',
  mode: JuliaMode | null = null,
): Promise<TestAnswer> {
  const userName = user.name;
  if (isDemoMode()) {
    return { ok: true, text: mode ? `Moin! Hier spricht der Modus „${mode.name || 'Vorschau'}“ – im echten Betrieb antworte ich mit seiner Persona.` : 'Moin! ⚓ Ich bin Julia – das hier ist eine Demo-Antwort, im echten Betrieb antworte ich mit Claude oder Ollama.', costMicro: 0 };
  }
  // Vorschau eines Modus: dessen Persona, Länge, Stil und Modell
  if (mode) config = { ...config, persona: mode.persona, model: mode.model || config.model, aiModel: mode.ollamaModel || config.aiModel };
  const s = await appSettings();
  // Wie im Bot: der Herrscher wird auch im Test ehrfürchtig begrüßt
  const royal = parseRoyal(s.juliaRoyal);
  if (!royal.ownerName && user.id === s.instanceOwnerId) royal.ownerName = userName;
  const ruler = royalRuler(royal, user.id, s.instanceOwnerId);
  const prompt = buildSystemPrompt({
    serverName: guildName,
    persona: config.persona,
    length: mode?.length ?? 'kurz',
    creativity: mode?.creativity ?? 'normal',
    memoryEnabled: config.memoryEnabled,
    speaker: { name: userName, profile: null },
    flirty: false,
    ruler,
    loyalTo: royalNames(royal),
    style: mode?.style ?? config.defaultStyle,
  });
  const system = `${prompt.stable}\n\n${prompt.dynamic}`;
  const messages = [{ role: 'user' as const, content: `[${userName.replace(/[[\]\n]/g, '')}]: ${question}` }];
  if (config.provider === 'ollama') {
    const target = resolveOllama(parseOllamaEndpoints(s.ollamaEndpoints, { url: s.ollamaUrl, model: s.ollamaModel }), config.ollamaEndpointId);
    if (!target) return { ok: false, text: 'Ollama ist noch nicht verbunden (Reiter „Verbindung“).', costMicro: 0 };
    try {
      const reply = await ollamaChat(target.endpoint, target.model, [{ role: 'system', content: system }, ...messages], fetch as unknown as FetchLike, () => AbortSignal.timeout(120_000));
      return { ok: true, text: extractMemory(reply.text).text, costMicro: 0, usage: { input: reply.usage.input, output: reply.usage.output, cacheRead: 0, cacheWrite: 0 } };
    } catch (error) {
      return { ok: false, text: error instanceof OllamaError ? `${target.endpoint.name}: ${error.message}` : `Ollama unter ${target.endpoint.url} ist nicht erreichbar.`, costMicro: 0 };
    }
  }
  const own = guildId ? await loadGuildSecrets(db(), guildId).catch(() => null) : null;
  if (isCompatProvider(config.provider)) {
    const p = config.provider;
    const info = COMPAT_PROVIDERS[p];
    const apiKey = own?.[`${p}ApiKey`] ?? '';
    const baseUrl = compatBaseUrl(p, config.customBaseUrl);
    if ((!apiKey && p !== 'custom') || !baseUrl) return { ok: false, text: `${info.label} ist für diesen Server noch nicht eingerichtet (Reiter „Verbindung“ → Eigene Schlüssel).`, costMicro: 0 };
    // Wie im Bot (0.83.2): gewähltes Modell, danach die schnellen Ausweich-Modelle
    const wanted = config.aiModel || info.defaultModel;
    const chain = compatModelChain(p, wanted);
    const failures: string[] = [];
    for (const [i, model] of chain.entries()) {
      try {
        const reply = await compatChat(
          { baseUrl, apiKey, model, label: info.label },
          [{ role: 'system', content: system }, ...messages],
          fetch as unknown as FetchLike,
          () => AbortSignal.timeout(chain.length > 1 ? (i === 0 ? 30_000 : 20_000) : 90_000),
        );
        const note = model !== wanted ? `\n\n_(„${wanted}“ ging nicht – geantwortet hat „${model}“.)_` : '';
        return { ok: true, text: extractMemory(reply.text).text + note, costMicro: 0, usage: { input: reply.usage.input, output: reply.usage.output, cacheRead: 0, cacheWrite: 0 } };
      } catch (error) {
        if (!(error instanceof CompatError)) return { ok: false, text: `${info.label} ist nicht erreichbar.`, costMicro: 0 };
        failures.push(error.message);
        if (!shouldTryNextModel(error.kind)) break;
      }
    }
    return { ok: false, text: failures.length > 1 ? `Kein Modell hat geantwortet:\n• ${failures.join('\n• ')}` : (failures[0] ?? `${info.label} ist nicht erreichbar.`), costMicro: 0 };
  }
  const anthropicKey = own?.anthropicApiKey ?? s.anthropicApiKey;
  if (!anthropicKey) return { ok: false, text: 'Claude ist noch nicht verbunden (Reiter „Verbindung“).', costMicro: 0 };
  // API-Kostenlimit der Instanz (Wunsch Philip, 15.10.): auch die Vorschau zählt, wenn sie den Schlüssel der Instanz nutzt
  const instanceKey = !own?.anthropicApiKey;
  if (instanceKey && apiLimitReached((await db().instanceUsage.findUnique({ where: { month: usageMonth(new Date()) } }).catch(() => null))?.costMicroUsd ?? 0, parseApiLimitEur(s.apiLimitEur))) {
    return { ok: false, text: '💸 Das API-Limit der Instanz ist für diesen Monat erreicht (System → API-Limit).', costMicro: 0 };
  }
  try {
    const client = new Anthropic({ apiKey: anthropicKey, maxRetries: 1, timeout: 45_000 });
    const response = await client.messages.create({
      model: config.model,
      max_tokens: 4096,
      system: [
        { type: 'text', text: prompt.stable, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: prompt.dynamic },
      ],
      messages,
      ...(claudeEffort(config.model) ? { output_config: { effort: claudeEffort(config.model)! } } : {}),
    });
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    const usage = {
      input: response.usage.input_tokens,
      output: response.usage.output_tokens,
      cacheRead: response.usage.cache_read_input_tokens ?? 0,
      cacheWrite: response.usage.cache_creation_input_tokens ?? 0,
    };
    const costMicro = costMicroUsd(config.model, usage);
    if (instanceKey) {
      const month = usageMonth(new Date());
      await db()
        .instanceUsage.upsert({ where: { month }, create: { month, requests: 1, costMicroUsd: costMicro }, update: { requests: { increment: 1 }, costMicroUsd: { increment: costMicro } } })
        .catch(() => undefined);
    }
    if (response.stop_reason === 'refusal') return { ok: true, text: '(Julia lehnt diese Frage ab.)', costMicro, usage };
    return { ok: true, text: extractMemory(text).text, costMicro, usage };
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) return { ok: false, text: 'Der Anthropic-Schlüssel ist ungültig.', costMicro: 0 };
    if (error instanceof Anthropic.APIError) return { ok: false, text: `Anthropic-Fehler ${error.status ?? ''}: ${error.message}`.slice(0, 300), costMicro: 0 };
    return { ok: false, text: 'Anthropic ist gerade nicht erreichbar.', costMicro: 0 };
  }
}

/** Ollama erreichbar (+ Modell vorhanden, wenn angegeben)? Liefert die Modell-Liste für die Auswahl */
export async function checkOllama(endpoint: Pick<OllamaEndpoint, 'url' | 'apiKey'>, model?: string): Promise<{ ok: boolean; message: string; models?: string[]; version?: string | null }> {
  if (isDemoMode()) return { ok: true, message: 'Demo: Ollama nicht geprüft.', models: ['llama3.2:latest', 'qwen3:8b', 'gpt-oss:20b'], version: 'demo' };
  try {
    const { models, version } = await ollamaModels(endpoint, fetch as unknown as FetchLike, () => AbortSignal.timeout(8000));
    const v = version ? ` (Ollama ${version})` : '';
    if (!model) return { ok: true, message: models.length ? `${models.length} Modell(e) gefunden${v}.` : `Verbunden${v}, aber noch kein Modell geladen – auf dem Ollama-Rechner z. B.: ollama pull llama3.2`, models, version };
    if (!hasOllamaModel(models, model)) {
      return { ok: false, message: models.length ? `Das Modell „${model}“ fehlt. Vorhanden: ${models.slice(0, 8).join(', ')}. Laden mit: ollama pull ${model}` : `Noch kein Modell geladen. Auf dem Ollama-Rechner: ollama pull ${model}`, models, version };
    }
    return { ok: true, message: `Ollama ist verbunden (${model})${v}.`, models, version };
  } catch (error) {
    return { ok: false, message: error instanceof OllamaError ? error.message : 'Ollama antwortet nicht wie erwartet.' };
  }
}

/** Gemini, OpenAI & Co. prüfen: Modell-Liste laden (zeigt gleichzeitig, ob Schlüssel und Adresse stimmen) */
export async function checkCompat(
  provider: Parameters<typeof compatBaseUrl>[0],
  apiKey: string,
  customUrl = '',
): Promise<{ ok: boolean; message: string; models: string[] }> {
  const info = COMPAT_PROVIDERS[provider];
  if (isDemoMode()) return { ok: true, message: `Demo: ${info.label} nicht geprüft.`, models: [info.defaultModel || 'demo-modell', 'demo-modell-gross'].filter(Boolean) };
  const baseUrl = compatBaseUrl(provider, customUrl);
  if (!baseUrl) return { ok: false, message: 'Bitte eine Adresse eintragen.', models: [] };
  try {
    const models = await compatModels({ baseUrl, apiKey, label: info.label }, fetch as unknown as FetchLike, () => AbortSignal.timeout(15_000));
    return { ok: true, message: `${info.label} ist verbunden – ${models.length} Modelle gefunden.`, models };
  } catch (error) {
    return { ok: false, message: error instanceof CompatError ? error.message : `${info.label} ist nicht erreichbar.`, models: [] };
  }
}
