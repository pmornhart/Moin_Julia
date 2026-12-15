import type { StreamChatMessage } from '@moin/shared';

/**
 * Anbindung an MoinBeats: Julia liest den Chat und reicht Musik-Befehle (!sr, !song, !queue …) an MoinBeats weiter.
 * MoinBeats sagt, ob es den Befehl kennt (handled) und was im Chat stehen soll (reply).
 */

const TIMEOUT_MS = 5000;

export type MoinBeatsRole = 'viewer' | 'sub' | 'vip' | 'mod' | 'broadcaster';

export interface MoinBeatsAnswer {
  handled: boolean;
  reply: string | null;
}

export interface MoinBeatsPort {
  chat(msg: StreamChatMessage): Promise<MoinBeatsAnswer>;
}

export class MoinBeatsError extends Error {}

/** Höchste Rolle der Person – MoinBeats prüft damit, wer z. B. !skip darf */
export function moinbeatsRole(msg: StreamChatMessage): MoinBeatsRole {
  if (msg.isBroadcaster) return 'broadcaster';
  if (msg.isMod) return 'mod';
  if (msg.isVip) return 'vip';
  if (msg.isSub) return 'sub';
  return 'viewer';
}

export function moinbeatsPort(url: string, token: string, fetchFn: typeof fetch = fetch): MoinBeatsPort {
  return {
    async chat(msg) {
      const response = await fetchFn(`${url}/api/ext/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ platform: msg.platform, user: msg.displayName, role: moinbeatsRole(msg), text: msg.text }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new MoinBeatsError(`MoinBeats antwortet mit ${response.status}`);
      const data = (await response.json()) as Partial<MoinBeatsAnswer>;
      return { handled: data.handled === true, reply: typeof data.reply === 'string' && data.reply ? data.reply : null };
    },
  };
}
