import Anthropic from '@anthropic-ai/sdk';
import { claudeEffort, compatChat, CompatError, ollamaChat, OllamaError, type ClaudeModel, type FetchLike, type OllamaEndpoint } from '@moin/shared';

/**
 * KI-Anbieter für Julia. Beide liefern Text + Verbrauch; Fehler werden als JuliaError mit Art geworfen,
 * damit der Bot passend reagieren kann (z. B. „nicht verbunden“ statt „Fehler“).
 */

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** System-Prompt: „stable“ (Regeln + Modus, gecacht) und „dynamic“ (Profil der Person, pro Anfrage) */
export interface SystemPrompt {
  stable: string;
  dynamic: string;
}

export interface Completion {
  text: string;
  refused: boolean;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export class JuliaError extends Error {
  constructor(
    public readonly kind: 'auth' | 'rate' | 'unavailable' | 'timeout' | 'model' | 'other',
    message: string,
  ) {
    super(message);
  }
}

/** Minimale Schnittstelle des SDK-Clients – im Test durch eine Attrappe ersetzbar */
export type AnthropicLike = Pick<Anthropic, 'messages'>;

const clients = new Map<string, Anthropic>();
function anthropicClient(apiKey: string): Anthropic {
  let client = clients.get(apiKey);
  if (!client) {
    client = new Anthropic({ apiKey, maxRetries: 1, timeout: 45_000 });
    clients.clear();
    clients.set(apiKey, client);
  }
  return client;
}

function effortOption(model: ClaudeModel): { output_config?: { effort: 'low' | 'medium' } } {
  const effort = claudeEffort(model);
  return effort ? { output_config: { effort } } : {};
}

export async function claudeComplete(
  opts: { apiKey: string; model: ClaudeModel; system: SystemPrompt; messages: ChatMessage[] },
  client: AnthropicLike = anthropicClient(opts.apiKey),
): Promise<Completion> {
  try {
    const response = await client.messages.create({
      model: opts.model,
      // Platz fürs Mitdenken (zählt bei 5.5-Modellen mit) – die Antwort selbst bleibt kurz
      max_tokens: 4096,
      // Feste Regeln + Persona vorne und gecacht – der wechselnde Chatverlauf kommt dahinter
      system: [
        { type: 'text', text: opts.system.stable, cache_control: { type: 'ephemeral' } },
        ...(opts.system.dynamic ? [{ type: 'text' as const, text: opts.system.dynamic }] : []),
      ],
      messages: opts.messages,
      // Haiku 5.5 denkt mittel (klüger, kaum teurer), Sonnet/Opus wenig, Haiku 4.5 gar nicht
      ...effortOption(opts.model),
    });
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    return {
      text,
      refused: response.stop_reason === 'refusal',
      usage: {
        input: response.usage.input_tokens,
        output: response.usage.output_tokens,
        cacheRead: response.usage.cache_read_input_tokens ?? 0,
        cacheWrite: response.usage.cache_creation_input_tokens ?? 0,
      },
    };
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new JuliaError('auth', 'Der Anthropic-Schlüssel ist ungültig oder gesperrt.');
    if (error instanceof Anthropic.RateLimitError) throw new JuliaError('rate', 'Anthropic: zu viele Anfragen – kurz warten.');
    if (error instanceof Anthropic.APIConnectionError || error instanceof Anthropic.InternalServerError) throw new JuliaError('unavailable', 'Anthropic ist gerade nicht erreichbar.');
    if (error instanceof Anthropic.APIError) throw new JuliaError('other', `Anthropic-Fehler ${error.status ?? ''}${error.message ? `: ${error.message.replace(/^\d{3}\s*/, '').slice(0, 160)}` : ''}`.trim());
    throw error;
  }
}

/**
 * Ollama über die Standard-REST-API (`/api/chat`) – eigener Endpunkt (lokal, Proxy oder Ollama Cloud).
 * Die eigentliche Anfrage kommt aus @moin/shared, damit Dashboard-Test und Bot gleich arbeiten.
 */
export async function ollamaComplete(
  opts: { endpoint: OllamaEndpoint; model: string; system: SystemPrompt; messages: ChatMessage[] },
  f: typeof fetch = fetch,
): Promise<Completion> {
  try {
    const reply = await ollamaChat(
      opts.endpoint,
      opts.model,
      [{ role: 'system', content: `${opts.system.stable}\n\n${opts.system.dynamic}`.trim() }, ...opts.messages],
      f as unknown as FetchLike,
      () => AbortSignal.timeout(120_000),
    );
    return { text: reply.text, refused: false, usage: { input: reply.usage.input, output: reply.usage.output, cacheRead: 0, cacheWrite: 0 } };
  } catch (error) {
    if (error instanceof OllamaError) throw new JuliaError(error.kind === 'auth' ? 'auth' : error.kind === 'unreachable' ? 'unavailable' : 'other', error.message);
    throw error;
  }
}

/** Gemini, OpenAI, OpenRouter, Groq, Mistral, xAI, NVIDIA oder eigene Adresse – alle über die OpenAI-kompatible Schnittstelle */
export async function compatComplete(
  opts: { baseUrl: string; apiKey: string; model: string; label: string; system: SystemPrompt; messages: ChatMessage[]; timeoutMs?: number },
  f: typeof fetch = fetch,
): Promise<Completion> {
  try {
    const reply = await compatChat(
      { baseUrl: opts.baseUrl, apiKey: opts.apiKey, model: opts.model, label: opts.label },
      [{ role: 'system', content: `${opts.system.stable}\n\n${opts.system.dynamic}`.trim() }, ...opts.messages],
      f as unknown as FetchLike,
      () => AbortSignal.timeout(opts.timeoutMs ?? 90_000),
    );
    return { text: reply.text, refused: false, usage: { input: reply.usage.input, output: reply.usage.output, cacheRead: 0, cacheWrite: 0 } };
  } catch (error) {
    if (error instanceof CompatError) throw new JuliaError(error.kind === 'auth' ? 'auth' : error.kind === 'rate' ? 'rate' : error.kind === 'unreachable' ? 'unavailable' : error.kind === 'timeout' ? 'timeout' : error.kind === 'model' || error.kind === 'empty' ? 'model' : 'other', error.message);
    throw error;
  }
}
