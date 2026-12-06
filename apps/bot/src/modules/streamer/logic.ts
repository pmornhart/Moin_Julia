import { kickBadgeFlags, parseChatCommand, twitchBadgeFlags, type StreamChatMessage, type StreamerConfig } from '@moin/shared';

/**
 * Streamer-Modus: reine Logik ohne Netzwerk (gut testbar) – Nachrichten von Twitch/Kick in ein
 * gemeinsames Format bringen und eingebaute Befehle beantworten.
 */

interface TwitchChatEvent {
  broadcaster_user_id: string;
  chatter_user_id: string;
  chatter_user_login: string;
  chatter_user_name: string;
  message_id: string;
  message: { text: string };
  badges?: { set_id: string }[];
}

export function fromTwitch(event: TwitchChatEvent): StreamChatMessage {
  return {
    platform: 'twitch',
    channelId: event.broadcaster_user_id,
    messageId: event.message_id,
    userId: event.chatter_user_id,
    login: event.chatter_user_login,
    displayName: event.chatter_user_name,
    text: event.message?.text ?? '',
    ...twitchBadgeFlags(event.badges ?? []),
  };
}

interface KickUser {
  user_id: number | string;
  username: string;
  identity?: { badges?: { type: string }[] } | null;
}

interface KickChatBody {
  message_id: string;
  broadcaster: KickUser;
  sender: KickUser;
  content: string;
}

export function fromKick(body: unknown): StreamChatMessage | null {
  const b = body as Partial<KickChatBody> | null;
  if (!b?.message_id || !b.broadcaster || !b.sender || typeof b.content !== 'string') return null;
  const channelId = String(b.broadcaster.user_id);
  const userId = String(b.sender.user_id);
  return {
    platform: 'kick',
    channelId,
    messageId: b.message_id,
    userId,
    login: b.sender.username.toLowerCase(),
    displayName: b.sender.username,
    text: b.content,
    ...kickBadgeFlags(b.sender.identity?.badges ?? [], userId === channelId),
  };
}

/** Antwort auf eine Chat-Nachricht (oder null = nichts sagen). S2: nur !ping. */
export function builtinReply(msg: StreamChatMessage, config: StreamerConfig): string | null {
  const cmd = parseChatCommand(msg.text, config.prefix);
  if (!cmd) return null;
  if (cmd.name === 'ping' && config.builtins.ping) return `🏓 Pong, @${msg.displayName}!`;
  return null;
}

/** Läuft das Token in den nächsten 5 Minuten ab? */
export function needsRefresh(expiresAt: Date | null, now = Date.now()): boolean {
  return !!expiresAt && expiresAt.getTime() - now < 5 * 60_000;
}
