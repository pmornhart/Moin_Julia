import type { NukeKind } from '@moin/shared';

/**
 * Reine Logik des Server-Schutzes – ohne Discord testbar.
 */

/** Zählt Ereignisse pro Schlüssel in einem gleitenden Zeitfenster. */
export class WindowCounter {
  private readonly events = new Map<string, number[]>();

  add(key: string, now: number, windowMs: number): number {
    const list = (this.events.get(key) ?? []).filter((ts) => now - ts < windowMs);
    list.push(now);
    this.events.set(key, list);
    return list.length;
  }

  clear(key: string): void {
    this.events.delete(key);
  }

  sweep(now: number, maxAgeMs: number): void {
    for (const [key, list] of this.events) {
      if (!list.some((ts) => now - ts < maxAgeMs)) this.events.delete(key);
    }
  }
}

/** Beitritts-Welle erkennen. Liefert true genau einmal pro Welle (danach erst wieder nach Ende des Raid-Modus). */
export class RaidDetector {
  private readonly joins = new WindowCounter();
  private readonly activeUntil = new Map<string, number>();

  join(guildId: string, now: number, threshold: number, windowMs: number): boolean {
    if (this.isActive(guildId, now)) return false;
    const count = this.joins.add(guildId, now, windowMs);
    if (count < threshold) return false;
    // Sofort sperren, damit parallele Beitritte nicht erneut auslösen, bis start() die echte Dauer setzt
    this.start(guildId, now + 60_000);
    return true;
  }

  start(guildId: string, until: number): void {
    this.activeUntil.set(guildId, until);
    this.joins.clear(guildId);
  }

  end(guildId: string): void {
    this.activeUntil.delete(guildId);
  }

  isActive(guildId: string, now: number): boolean {
    const until = this.activeUntil.get(guildId);
    if (until === undefined) return false;
    if (now >= until) {
      this.activeUntil.delete(guildId);
      return false;
    }
    return true;
  }
}

/** Zählt verdächtige Aktionen pro Person und Art; meldet beim Erreichen der Schwelle (einmal je Fenster). */
export class NukeDetector {
  private readonly counter = new WindowCounter();

  record(guildId: string, executorId: string, kind: NukeKind, now: number, threshold: number, windowMs: number): number | null {
    const key = `${guildId}:${executorId}:${kind}`;
    const count = this.counter.add(key, now, windowMs);
    if (count >= threshold) {
      this.counter.clear(key);
      return count;
    }
    return null;
  }

  /** Alte Einträge entfernen (sonst wächst die Liste mit jedem Ausführenden) */
  sweep(now: number, maxAgeMs: number): void {
    this.counter.sweep(now, maxAgeMs);
  }
}

/** Audit-Log-Aktion → beobachtete Art (Werte aus discord.js AuditLogEvent) */
export const AUDIT_KIND: Record<number, NukeKind> = {
  12: 'channelDelete', // ChannelDelete
  32: 'roleDelete', // RoleDelete
  22: 'ban', // MemberBanAdd
  20: 'kick', // MemberKick
  50: 'webhookCreate', // WebhookCreate
};

/** Ist jemand vom Anti-Nuke ausgenommen? */
export function isExempt(p: { executorId: string; ownerId: string; botId: string; roleIds: string[]; whitelistUserIds: string[]; whitelistRoleIds: string[] }): boolean {
  if (p.executorId === p.ownerId || p.executorId === p.botId) return true;
  if (p.whitelistUserIds.includes(p.executorId)) return true;
  return p.roleIds.some((r) => p.whitelistRoleIds.includes(r));
}

/** Account-Alter in ganzen Tagen */
export function accountAgeDays(createdAt: Date, now: Date): number {
  return Math.floor((now.getTime() - createdAt.getTime()) / 864e5);
}

/** „3 Tage“, „5 Std.“, „12 Min.“ */
export function formatAge(createdAt: Date, now: Date, locale: 'de' | 'en' | 'dummies'): string {
  const ms = now.getTime() - createdAt.getTime();
  const days = Math.floor(ms / 864e5);
  if (days >= 1) return locale !== 'en' ? `${days} ${days === 1 ? 'Tag' : 'Tage'}` : `${days} ${days === 1 ? 'day' : 'days'}`;
  const hours = Math.floor(ms / 36e5);
  if (hours >= 1) return locale !== 'en' ? `${hours} Std.` : `${hours} h`;
  return locale !== 'en' ? `${Math.max(1, Math.floor(ms / 6e4))} Min.` : `${Math.max(1, Math.floor(ms / 6e4))} min`;
}

/** Captcha: einfache Rechenaufgabe, Lösung bleibt auf dem Server */
export class CaptchaStore {
  private readonly pending = new Map<string, { answer: number; expires: number }>();

  create(key: string, now: number, random: () => number = Math.random): { a: number; b: number } {
    const a = 2 + Math.floor(random() * 18);
    const b = 2 + Math.floor(random() * 9);
    this.pending.set(key, { answer: a + b, expires: now + 5 * 60_000 });
    // Weggeklickte Aufgaben nicht ewig behalten
    if (this.pending.size > 1000) for (const [k, v] of this.pending) if (v.expires < now) this.pending.delete(k);
    return { a, b };
  }

  /** 'ok' | 'wrong' | 'expired' – eine Aufgabe gilt nur für einen Versuch */
  check(key: string, input: string, now: number): 'ok' | 'wrong' | 'expired' {
    const entry = this.pending.get(key);
    this.pending.delete(key);
    if (!entry || entry.expires < now) return 'expired';
    return Number(input.trim()) === entry.answer ? 'ok' : 'wrong';
  }
}

/**
 * Rollen bei der Verifizierung: Mitglieder-Rolle geben und „Unverifiziert“ & Co. entziehen.
 * Nur Rollen, die es auf dem Server gibt; schon erledigt = nichts mehr zu tun.
 */
export function verifyRoleChanges(
  v: { roleId: string | null; removeRoleIds: string[] },
  memberRoleIds: string[],
  serverRoleIds: string[],
): { add: string[]; remove: string[]; configured: boolean } {
  const exists = new Set(serverRoleIds);
  const has = new Set(memberRoleIds);
  const give = v.roleId && exists.has(v.roleId) ? v.roleId : null;
  const take = v.removeRoleIds.filter((r) => exists.has(r) && r !== v.roleId);
  return {
    configured: Boolean(give) || take.length > 0,
    add: give && !has.has(give) ? [give] : [],
    remove: take.filter((r) => has.has(r)),
  };
}

/**
 * Nachrichten-Flut erkennen (Spam-Sperre, 0.82.0): zählt Nachrichten pro Kanal im Zeitfenster
 * und wie viele verschiedene Mitglieder daran beteiligt sind. Löst pro Server nur einmal aus,
 * solange die Sperre läuft.
 */
export class FloodDetector {
  private readonly hits = new Map<string, { ts: number; user: string }[]>();
  private readonly lockedUntil = new Map<string, number>();

  /** Liefert die Zahlen, sobald die Schwelle erreicht ist (sonst null). */
  hit(
    guildId: string,
    channelId: string,
    userId: string,
    now: number,
    opts: { messages: number; windowMs: number; minUsers: number },
  ): { count: number; users: number } | null {
    if (this.isLocked(guildId, now)) return null;
    const key = `${guildId}:${channelId}`;
    const list = (this.hits.get(key) ?? []).filter((h) => now - h.ts < opts.windowMs);
    list.push({ ts: now, user: userId });
    this.hits.set(key, list);
    if (list.length < opts.messages) return null;
    const users = new Set(list.map((h) => h.user)).size;
    if (users < opts.minUsers) return null;
    this.hits.delete(key);
    // Sofort sperren, damit parallele Nachrichten nicht erneut auslösen
    this.lock(guildId, now + 60_000);
    return { count: list.length, users };
  }

  lock(guildId: string, until: number): void {
    this.lockedUntil.set(guildId, until);
    for (const key of this.hits.keys()) if (key.startsWith(`${guildId}:`)) this.hits.delete(key);
  }

  unlock(guildId: string): void {
    this.lockedUntil.delete(guildId);
  }

  isLocked(guildId: string, now: number): boolean {
    const until = this.lockedUntil.get(guildId);
    if (until === undefined) return false;
    if (now >= until) {
      this.lockedUntil.delete(guildId);
      return false;
    }
    return true;
  }

  sweep(now: number, maxAgeMs: number): void {
    for (const [key, list] of this.hits) if (!list.some((h) => now - h.ts < maxAgeMs)) this.hits.delete(key);
  }
}
