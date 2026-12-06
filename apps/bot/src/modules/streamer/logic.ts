import { kickBadgeFlags, twitchBadgeFlags, type StreamChatMessage } from '@moin/shared';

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
  cheer?: { bits: number } | null;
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
    ...(event.cheer?.bits ? { bits: event.cheer.bits } : {}),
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

/** Läuft das Token in den nächsten 5 Minuten ab? */
export function needsRefresh(expiresAt: Date | null, now = Date.now()): boolean {
  return !!expiresAt && expiresAt.getTime() - now < 5 * 60_000;
}
