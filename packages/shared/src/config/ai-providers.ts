import type { FetchLike } from './ollama.js';

/**
 * Weitere KI-Anbieter für Julia. Alle sprechen die OpenAI-kompatible Schnittstelle
 * (POST {baseUrl}/chat/completions, GET {baseUrl}/models) – auch Google Gemini über seinen
 * OpenAI-Zugang. Darum reicht eine Umsetzung für alle.
 * Standard-Modelle sind nur ein Startwert: „Modelle laden“ holt die echte Liste beim Anbieter.
 */
export const COMPAT_PROVIDERS = {
  gemini: { label: 'Google Gemini', icon: '✨', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-2.5-flash', keyUrl: 'https://aistudio.google.com/apikey', keyHint: 'AIza…' },
  openai: { label: 'OpenAI (ChatGPT)', icon: '🟢', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4.1-mini', keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-…' },
  openrouter: { label: 'OpenRouter', icon: '🔀', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'openrouter/auto', keyUrl: 'https://openrouter.ai/keys', keyHint: 'sk-or-…' },
  groq: { label: 'Groq', icon: '⚡', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'llama-3.3-70b-versatile', keyUrl: 'https://console.groq.com/keys', keyHint: 'gsk_…' },
  mistral: { label: 'Mistral', icon: '🌬️', baseUrl: 'https://api.mistral.ai/v1', defaultModel: 'mistral-small-latest', keyUrl: 'https://console.mistral.ai/api-keys', keyHint: '' },
  xai: { label: 'xAI (Grok)', icon: '✖️', baseUrl: 'https://api.x.ai/v1', defaultModel: 'grok-3-mini', keyUrl: 'https://console.x.ai', keyHint: 'xai-…' },
  nvidia: { label: 'NVIDIA (kostenlos)', icon: '🟩', baseUrl: 'https://integrate.api.nvidia.com/v1', defaultModel: 'z-ai/glm-5.3-flash', keyUrl: 'https://build.nvidia.com/settings/api-keys', keyHint: 'nvapi-…' },
  ollamacloud: { label: 'Ollama Cloud', icon: '🦙', baseUrl: 'https://ollama.com/v1', defaultModel: 'gpt-oss:120b', keyUrl: 'https://ollama.com/settings/keys', keyHint: '' },
  custom: { label: 'Eigene Adresse (OpenAI-kompatibel)', icon: '🛠️', baseUrl: '', defaultModel: '', keyUrl: '', keyHint: '' },
} as const;
export type CompatProvider = keyof typeof COMPAT_PROVIDERS;

/**
 * Schnelle Ausweich-Modelle (0.80.1): große Denk-Modelle (z. B. kimi-k3.1-pro bei NVIDIA) brauchen oft
 * länger als Discord-Nutzer warten wollen. Antwortet das gewählte Modell nicht rechtzeitig oder ist es
 * unbekannt, nimmt Julia der Reihe nach diese Modelle.
 */
export const COMPAT_FAST_FALLBACKS: Partial<Record<CompatProvider, readonly string[]>> = {
  // Alle Chat-Modelle aus NVIDIAs Liste (Stand 19.12.2026) – Bild-, Such- und Übersetzungs-Modelle können nicht chatten
  nvidia: [
    'z-ai/glm-5.3-flash',
    'qwen/qwen4-35b-a3b',
    'google/gemma-3-12b-it',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'minimaxai/minimax-m3.1-flash',
    'thinkingmachines/inkling-2-small',
    'stepfun-ai/step-5-preview',
    'nvidia/nemotron-3.5-bolt-e4b',
    'google/gemma-3-4b-it',
    'thinkingmachines/inkling-2-mini',
  ],
};

/** Welche Modelle nacheinander versucht werden: gewähltes zuerst – außer es war gerade zu langsam */
export function compatModelChain(
  provider: CompatProvider,
  model: string,
  recentlySlow: (model: string) => boolean = () => false,
  max = 6,
  /** Zuletzt erfolgreiches Modell – kommt direkt nach dem gewählten dran (0.83.2) */
  lastGood?: string | null,
): string[] {
  const all = [...new Set([model, lastGood, ...(COMPAT_FAST_FALLBACKS[provider] ?? [])].filter((m): m is string => !!m))];
  const usable = all.filter((m) => !recentlySlow(m));
  // Gehen gerade alle nicht, trotzdem alle versuchen (vielleicht ist es wieder frei)
  return (usable.length ? usable : all).slice(0, max);
}
export const COMPAT_PROVIDER_IDS = Object.keys(COMPAT_PROVIDERS) as CompatProvider[];

export function isCompatProvider(id: string): id is CompatProvider {
  return id in COMPAT_PROVIDERS;
}

/** Name des Server-Schlüssels für einen Anbieter (GuildSecret.key) */
export function providerSecretKey(provider: 'anthropic' | CompatProvider): `${'anthropic' | CompatProvider}ApiKey` {
  return `${provider}ApiKey`;
}

/** Basis-Adresse ohne Schrägstrich am Ende; bei „custom“ die eingetragene */
export function compatBaseUrl(provider: CompatProvider, customUrl = ''): string {
  return (provider === 'custom' ? customUrl : COMPAT_PROVIDERS[provider].baseUrl).trim().replace(/\/+$/, '');
}

export class CompatError extends Error {
  constructor(
    public readonly kind: 'auth' | 'rate' | 'model' | 'unreachable' | 'timeout' | 'empty' | 'other',
    message: string,
  ) {
    super(message);
  }
}

export interface CompatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function headers(apiKey: string): Record<string, string> {
  return { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}), 'x-title': 'Moin_Julia' };
}

function errorText(detail: string): string {
  try {
    const parsed = JSON.parse(detail) as { error?: { message?: string } | string } | Array<{ error?: { message?: string } }>;
    const err = Array.isArray(parsed) ? parsed[0]?.error : parsed.error;
    return String(typeof err === 'string' ? err : (err?.message ?? '')).slice(0, 200);
  } catch {
    return detail.replace(/<[^>]+>/g, ' ').trim().slice(0, 200);
  }
}

function fail(status: number, detail: string, label: string, model: string): never {
  const msg = errorText(detail);
  if (status === 401 || status === 403) throw new CompatError('auth', `${label} lehnt den Schlüssel ab (HTTP ${status}) – Schlüssel prüfen.`);
  if (status === 429) throw new CompatError('rate', `${label}: Limit erreicht oder kein Guthaben (HTTP 429)${msg ? ` – ${msg}` : ''}.`);
  if (status === 404 || (status === 400 && /model/i.test(msg))) throw new CompatError('model', `${label} kennt das Modell „${model}“ nicht${msg ? ` (${msg})` : ''}.`);
  throw new CompatError('other', `${label} antwortet mit HTTP ${status}${msg ? `: ${msg}` : ''}.`);
}

export function isNvidiaUrl(baseUrl: string): boolean {
  return /(^|\/\/)integrate\.api\.nvidia\.com/i.test(baseUrl);
}

/** Bei welchen Fehlern Julia das nächste Ausweich-Modell probiert (alles außer falschem Schlüssel/Adresse) */
export function shouldTryNextModel(kind: CompatError['kind']): boolean {
  return kind === 'timeout' || kind === 'model' || kind === 'empty' || kind === 'rate' || kind === 'other';
}

/** Eine Chat-Antwort holen (Text + Token-Verbrauch) */
export async function compatChat(
  target: { baseUrl: string; apiKey: string; model: string; label: string },
  messages: CompatMessage[],
  fetchFn: FetchLike,
  timeout: () => unknown,
): Promise<{ text: string; usage: { input: number; output: number } }> {
  // NVIDIA (0.83.2): Denk-Modelle (glm, kimi, qwen …) sollen direkt antworten statt minutenlang nachzudenken
  const noThinking = isNvidiaUrl(target.baseUrl);
  const body = (extra: boolean) =>
    JSON.stringify({
      model: target.model,
      messages,
      stream: false,
      ...(extra ? { max_tokens: 1024, chat_template_kwargs: { thinking: false, enable_thinking: false } } : {}),
    });
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    const send = (extra: boolean) =>
      fetchFn(`${target.baseUrl}/chat/completions`, { method: 'POST', headers: headers(target.apiKey), body: body(extra), signal: timeout(), cache: 'no-store' });
    res = await send(noThinking);
    // Kennt ein Modell die Zusatz-Angaben nicht (HTTP 400/422), einmal ohne versuchen
    if (noThinking && (res.status === 400 || res.status === 422)) {
      const detail = await res.text().catch(() => '');
      if (/model/i.test(errorText(detail)) && !/template|kwarg|thinking|max_tokens/i.test(detail)) fail(res.status, detail, target.label, target.model);
      res = await send(false);
    }
  } catch (error) {
    if (error instanceof CompatError) throw error;
    // Zeitlimit (große Denk-Modelle brauchen manchmal sehr lange) – nicht als „nicht erreichbar“ melden
    const name = (error as { name?: string } | null)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') throw new CompatError('timeout', `${target.label} hat zu lange gebraucht (Modell „${target.model}“) – ein schnelleres Modell wählen.`);
    throw new CompatError('unreachable', `${target.label} ist nicht erreichbar.`);
  }
  if (!res.ok) fail(res.status, await res.text().catch(() => ''), target.label, target.model);
  let data: { choices?: { message?: { content?: string | null; refusal?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    throw new CompatError('other', `${target.label} hat keine gültige Antwort geschickt.`);
  }
  const message = data.choices?.[0]?.message;
  const text = (message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  if (!text) throw new CompatError('empty', `${target.label} hat eine leere Antwort geschickt (Modell „${target.model}“).`);
  return { text, usage: { input: data.usage?.prompt_tokens ?? 0, output: data.usage?.completion_tokens ?? 0 } };
}

/** Verfügbare Modelle – gleichzeitig der Test, ob Schlüssel und Adresse stimmen */
export async function compatModels(target: { baseUrl: string; apiKey: string; label: string }, fetchFn: FetchLike, timeout: () => unknown): Promise<string[]> {
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await fetchFn(`${target.baseUrl}/models`, { method: 'GET', headers: headers(target.apiKey), signal: timeout(), cache: 'no-store' });
  } catch {
    throw new CompatError('unreachable', `${target.label} ist nicht erreichbar.`);
  }
  if (!res.ok) fail(res.status, await res.text().catch(() => ''), target.label, '');
  try {
    const data = (await res.json()) as { data?: { id?: string }[] };
    // Gemini liefert „models/gemini-…“ – für den Chat zählt der Name ohne Präfix
    return [...new Set((data.data ?? []).map((m) => String(m.id ?? '').replace(/^models\//, '')).filter(Boolean))].sort().slice(0, 300);
  } catch {
    throw new CompatError('other', `${target.label} hat keine gültige Modell-Liste geschickt.`);
  }
}
