import {
  clampChatText,
  fillStreamPlaceholders,
  findStreamCommand,
  hasStreamPermission,
  parseChatCommand,
  STREAM_BUILTIN_NAMES,
  streamCommandSchema,
  targetMatches,
  type PlaceholderResolvers,
  type StreamChatMessage,
  type StreamCommand,
  type StreamerConfig,
} from '@moin/shared';
import { handleEconomyCommand, type GiveawayPort, type PendingDuel, type PointsStore } from './economy.js';
import { grantPermit } from './moderation.js';
import { handleSpotifyCommand, type SongRequestBook } from './spotify.js';
import type { SpotifyPort } from './spotify-api.js';
import type { MoinBeatsPort } from './moinbeats.js';
import type { SongRequestLogEntry } from '@moin/shared';

/**
 * Streamer-Modus S3: Befehle im Chat. Reine Logik mit eingesteckten Abhängigkeiten (Datenbank, Stream-Infos),
 * damit alles ohne Netzwerk testbar ist.
 */

export interface QuoteStore {
  random(): Promise<{ number: number; text: string } | null>;
  get(n: number): Promise<{ number: number; text: string } | null>;
  add(text: string, by: string): Promise<number>;
  remove(n: number): Promise<boolean>;
}

export interface CommandEditor {
  /** Speichert die neue Befehlsliste (ersetzt die alte) */
  save(commands: StreamCommand[]): Promise<void>;
}

export interface ChatDeps extends PlaceholderResolvers {
  config: StreamerConfig;
  channelName: string;
  quotes: QuoteStore;
  editor: CommandEditor;
  cooldowns: Map<string, number>;
  /** !permit: „plattform:login“ → bis wann ein Link erlaubt ist */
  permits: Map<string, number>;
  /** S5: Punkte, Spiele, Giveaways (ohne = aus) */
  pointsStore?: PointsStore;
  giveaway?: GiveawayPort;
  duels?: Map<string, PendingDuel>;
  /** S7: Spotify (ohne = aus) */
  spotify?: { port: SpotifyPort | null; book: SongRequestBook; log?: (entry: SongRequestLogEntry) => Promise<void> };
  /** MoinBeats: Musik-Befehle gehen dorthin (ohne = aus). Ist MoinBeats nicht erreichbar, übernimmt Spotify. */
  moinbeats?: MoinBeatsPort | null;
  random?: () => number;
  now?: number;
}

const isBuiltin = (name: string) => (STREAM_BUILTIN_NAMES as readonly string[]).includes(name);

/** Antwort auf eine Chat-Nachricht (null = nichts sagen) */
export async function handleChatCommand(msg: StreamChatMessage, deps: ChatDeps): Promise<string | null> {
  const { config } = deps;
  const cmd = parseChatCommand(msg.text, config.prefix);
  if (!cmd) return null;
  const now = deps.now ?? Date.now();
  const p = config.prefix;
  const isMod = msg.isMod || msg.isBroadcaster;
  const b = config.builtins;

  switch (cmd.name) {
    case 'ping':
      return b.ping ? `🏓 Pong, @${msg.displayName}!` : null;
    case 'befehle':
    case 'commands': {
      if (!b.commandList) return null;
      const usable = config.commands.filter((c) => c.enabled && targetMatches(c.target, msg.platform) && hasStreamPermission(msg, c.permission)).map((c) => `${p}${c.name}`);
      return usable.length ? clampChatText(`📋 Befehle: ${usable.join(', ')}`) : '📋 Noch keine eigenen Befehle.';
    }
    case 'quote':
    case 'zitat': {
      if (!b.quotes) return null;
      const n = Number(cmd.args[0]);
      const q = cmd.args[0] && Number.isInteger(n) ? await deps.quotes.get(n) : await deps.quotes.random();
      if (!q) return cmd.args[0] ? `Zitat #${cmd.args[0]} gibt es nicht.` : `Noch keine Zitate – Mods speichern eins mit ${p}addquote Text.`;
      return clampChatText(`💬 #${q.number}: ${q.text}`);
    }
    case 'addquote': {
      if (!b.quotes || !isMod) return null;
      const text = cmd.args.join(' ').trim();
      if (!text) return `So geht's: ${p}addquote Text des Zitats`;
      const n = await deps.quotes.add(text.slice(0, 400), msg.displayName);
      return `💾 Zitat #${n} gespeichert.`;
    }
    case 'delquote': {
      if (!b.quotes || !isMod) return null;
      const n = Number(cmd.args[0]);
      if (!Number.isInteger(n)) return `So geht's: ${p}delquote Nummer`;
      return (await deps.quotes.remove(n)) ? `🗑️ Zitat #${n} gelöscht.` : `Zitat #${n} gibt es nicht.`;
    }
    case 'permit': {
      if (!b.permit || !isMod) return null;
      const who = (cmd.args[0] ?? '').replace(/^@/, '');
      if (!who) return `So geht's: ${p}permit Name`;
      grantPermit(deps.permits, msg.platform, who, config.moderation.permitSec, now);
      return `✅ @${who} darf in den nächsten ${config.moderation.permitSec} Sek. einen Link schicken.`;
    }
    case 'addcom':
    case 'editcom':
    case 'delcom':
      if (!b.chatEditing || !isMod) return null;
      return editCommand(cmd.name, cmd.args, deps);
    default:
  }

  if (deps.moinbeats) {
    const answer = await deps.moinbeats.chat(msg).catch(() => null);
    if (answer?.handled) return answer.reply ? clampChatText(answer.reply) : null;
  }

  if (deps.spotify) {
    const music = await handleSpotifyCommand(msg, cmd, { config, spotify: deps.spotify.port, book: deps.spotify.book, cooldowns: deps.cooldowns, points: deps.pointsStore, log: deps.spotify.log, now });
    if (music !== undefined) return music;
  }

  if (deps.pointsStore) {
    const eco = await handleEconomyCommand(msg, cmd, {
      config,
      points: deps.pointsStore,
      giveaway: deps.giveaway,
      duels: deps.duels ?? new Map(),
      cooldowns: deps.cooldowns,
      now,
      random: deps.random,
    });
    if (eco !== undefined) return eco;
  }

  const custom = findStreamCommand(config.commands, cmd.name, msg.platform);
  if (!custom || !hasStreamPermission(msg, custom.permission)) return null;
  // Abklingzeiten (Mods und du sind ausgenommen, wie bei den üblichen Stream-Bots)
  if (!isMod) {
    const globalKey = `${custom.name}`;
    const userKey = `${custom.name}:${msg.platform}:${msg.userId}`;
    if ((deps.cooldowns.get(globalKey) ?? 0) > now || (deps.cooldowns.get(userKey) ?? 0) > now) return null;
    if (custom.cooldownSec) deps.cooldowns.set(globalKey, now + custom.cooldownSec * 1000);
    if (custom.userCooldownSec) deps.cooldowns.set(userKey, now + custom.userCooldownSec * 1000);
  }
  const text = await fillStreamPlaceholders(custom.response, { user: msg.displayName, args: cmd.args, channel: deps.channelName, platform: msg.platform }, deps);
  return text.trim() ? clampChatText(text) : null;
}

async function editCommand(kind: 'addcom' | 'editcom' | 'delcom', args: string[], deps: ChatDeps): Promise<string> {
  const p = deps.config.prefix;
  const name = (args[0] ?? '').replace(new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '').toLowerCase();
  const response = args.slice(1).join(' ').trim();
  if (!name) return `So geht's: ${p}${kind} ${p}name ${kind === 'delcom' ? '' : 'Antwort'}`.trim();
  if (isBuiltin(name)) return `${p}${name} ist ein eingebauter Befehl.`;
  const list = [...deps.config.commands];
  const index = list.findIndex((c) => c.name === name || c.aliases.includes(name));
  if (kind === 'delcom') {
    if (index < 0) return `${p}${name} gibt es nicht.`;
    list.splice(index, 1);
    await deps.editor.save(list);
    return `🗑️ ${p}${name} gelöscht.`;
  }
  if (!response) return `So geht's: ${p}${kind} ${p}${name} Antwort`;
  if (kind === 'addcom' && index >= 0) return `${p}${name} gibt es schon – ändern mit ${p}editcom.`;
  if (kind === 'editcom' && index < 0) return `${p}${name} gibt es nicht – anlegen mit ${p}addcom.`;
  const parsed = streamCommandSchema.safeParse(kind === 'addcom' ? { name, response } : { ...list[index], response });
  if (!parsed.success) return `Geht nicht: ${parsed.error.issues[0]?.message ?? 'ungültig'}`;
  if (kind === 'addcom') {
    if (list.length >= 300) return 'Es gibt schon 300 Befehle – mehr geht nicht.';
    list.push(parsed.data);
  } else list[index] = parsed.data;
  await deps.editor.save(list);
  return kind === 'addcom' ? `✅ ${p}${name} angelegt.` : `✅ ${p}${name} geändert.`;
}

// ── Timer ────────────────────────────────────────────────────────────────────

export interface TimerState {
  lastSentAt: number;
  linesSince: number;
  nextMessage: number;
}

/** Ist ein Timer jetzt dran? (Zeit um, genug Chat seit dem letzten Mal) */
export function timerDue(timer: { intervalMin: number; minLines: number }, state: TimerState, now: number): boolean {
  return now - state.lastSentAt >= timer.intervalMin * 60_000 && state.linesSince >= timer.minLines;
}
