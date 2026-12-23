import { PermissionFlagsBits } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotContext, ComponentContext } from '../../core/types.js';
import { actionPrompt, canModerate, executeActions, onActionButton, resetPendingActions } from './actions.js';
import { parseJuliaConfig } from '@moin/shared';

// Mod-Aktionen laufen über die Moderation (Fall, Mod-Log) – hier nachgebildet: führt die Discord-Aktion aus
const moderateMock = vi.hoisted(() => vi.fn());
vi.mock('../moderation/actions.js', () => ({
  ModerationError: class ModerationError extends Error {
    constructor(readonly key: string, readonly vars: Record<string, string> = {}) {
      super(key);
    }
  },
  moderate: moderateMock,
}));
moderateMock.mockImplementation(async (_bot: unknown, input: { type: string; targetMember: { timeout: (ms: number | null, r: string) => Promise<unknown> } | null; durationMs?: number; reason: string }) => {
  if (input.type === 'TIMEOUT') await input.targetMember!.timeout(input.durationMs!, input.reason);
  return { modCase: { id: 1 } };
});

vi.mock('@moin/db', () => ({ loadSettings: vi.fn(async () => ({ instanceOwnerId: '100000000000000999', juliaRoyal: null })) }));

const GUILD = '100000000000000001';
const ANNA = '100000000000000300';
const MAX = '100000000000000301';
const OWNER = '100000000000000999';

const roleAt = (position: number) => ({ roles: { highest: { position } } });

function setup(opts: { toolsOn?: boolean; annaMod?: boolean; maxRank?: number; targetId?: string } = {}) {
  const target = { id: opts.targetId ?? MAX, user: { bot: false }, moderatable: true, timeout: vi.fn(async () => ({})), send: vi.fn(async () => ({})), ...roleAt(opts.maxRank ?? 1) };
  const anna = { id: ANNA, displayName: 'Anna', user: { username: 'anna' }, permissions: { has: (p: bigint) => (opts.annaMod ?? true) && (p === PermissionFlagsBits.ModerateMembers || p === PermissionFlagsBits.BanMembers) }, ...roleAt(5) };
  const guild = {
    id: GUILD,
    name: 'Moin',
    ownerId: '100000000000000777',
    members: { fetch: vi.fn(async (id: string) => (id === ANNA ? anna : id === target.id ? target : null)), me: { permissions: { has: () => true } } },
    channels: { create: vi.fn(async () => ({})) },
  };
  const bot = {
    modules: { config: async (_g: string, _m: string, parse: (raw: unknown) => unknown) => parse({ tools: { enabled: opts.toolsOn ?? true, allowed: ['dm', 'timeout', 'kanal', 'ban'] } }) },
    client: { users: { fetch: vi.fn(async (id: string) => ({ id, bot: false, tag: 'max' })) } },
    logger: { info: vi.fn(), warn: vi.fn() },
    prisma: {},
  } as unknown as BotContext;
  const press = (customId: string, userId = ANNA) => {
    const [, , answer, id] = customId.split(':');
    const interaction = {
      isButton: () => true,
      guildId: GUILD,
      guild,
      user: { id: userId },
      update: vi.fn(async () => undefined),
      reply: vi.fn(async () => undefined),
      deferUpdate: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
    };
    return { interaction, run: () => onActionButton({ interaction, action: 'act', args: [answer!, id!], locale: 'de', bot } as unknown as ComponentContext) };
  };
  return { target, guild, bot, press };
}

const buttonId = (prompt: ReturnType<typeof actionPrompt>, i: number) => (prompt.components[0]!.toJSON().components[i] as { custom_id: string }).custom_id;

describe('Julia-Werkzeuge: Bestätigung', () => {
  beforeEach(() => resetPendingActions());

  it('Rangfolge wie in Discord', () => {
    const guild = { ownerId: OWNER };
    expect(canModerate(guild, { id: ANNA, ...roleAt(5) }, { id: MAX, ...roleAt(1) })).toBe(true);
    expect(canModerate(guild, { id: ANNA, ...roleAt(5) }, { id: MAX, ...roleAt(5) })).toBe(false);
    expect(canModerate(guild, { id: ANNA, ...roleAt(5) }, { id: ANNA, ...roleAt(1) })).toBe(false);
    expect(canModerate(guild, { id: ANNA, ...roleAt(99) }, { id: OWNER, ...roleAt(0) })).toBe(false);
    expect(canModerate(guild, { id: OWNER, ...roleAt(0) }, { id: MAX, ...roleAt(50) })).toBe(true);
  });

  it('nur die fragende Person; „Ja“ führt den Timeout aus', async () => {
    const w = setup();
    const prompt = actionPrompt(GUILD, 'c', ANNA, [{ kind: 'timeout', userId: MAX, minutes: 10, reason: 'Spam' }], 'de');
    expect(prompt.content).toContain('soll ich das wirklich tun?');
    const other = w.press(buttonId(prompt, 0), MAX);
    await other.run();
    expect(other.interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: 'Nur die Person, die gefragt hat, kann das bestätigen.' }));
    expect(w.target.timeout).not.toHaveBeenCalled();

    const ok = w.press(buttonId(prompt, 0));
    await ok.run();
    expect(w.target.timeout).toHaveBeenCalledWith(600_000, 'Spam (über Julia)');
    expect(ok.interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining('✅ Erledigt') }));
    // Zweimal drücken geht nicht
    const again = w.press(buttonId(prompt, 0));
    await again.run();
    expect(again.interaction.update).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining('abgelaufen') }));
    expect(w.target.timeout).toHaveBeenCalledTimes(1);
  });

  it('beim Klick wird neu geprüft: Recht weg, Funktion aus, Herrscher, höherer Rang', async () => {
    const cases = [
      { opts: { annaMod: false }, text: 'dir fehlt das nötige Discord-Recht' },
      { opts: { toolsOn: false }, text: 'Julia-Werkzeuge sind auf diesem Server aus' },
      { opts: { targetId: OWNER }, text: 'kann Julia nicht moderieren' },
      { opts: { maxRank: 9 }, text: 'kann Julia nicht moderieren' },
    ];
    for (const c of cases) {
      resetPendingActions();
      const w = setup(c.opts);
      const prompt = actionPrompt(GUILD, 'c', ANNA, [{ kind: 'timeout', userId: w.target.id, minutes: 5, reason: '' }], 'de');
      const p = w.press(buttonId(prompt, 0));
      await p.run();
      expect(w.target.timeout).not.toHaveBeenCalled();
      expect(p.interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining(c.text) }));
    }
  });

  it('„Abbrechen“ tut nichts; Privatnachricht nennt Absender', async () => {
    const w = setup();
    const prompt = actionPrompt(GUILD, 'c', ANNA, [{ kind: 'dm', userId: MAX, text: 'Bitte ruhiger.' }], 'de');
    const no = w.press(buttonId(prompt, 1));
    await no.run();
    expect(no.interaction.update).toHaveBeenCalledWith(expect.objectContaining({ content: '❌ Abgebrochen – nichts passiert.' }));
    expect(w.target.send).not.toHaveBeenCalled();

    const prompt2 = actionPrompt(GUILD, 'c', ANNA, [{ kind: 'dm', userId: MAX, text: 'Bitte ruhiger.' }], 'de');
    await w.press(buttonId(prompt2, 0)).run();
    expect(w.target.send).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining('im Auftrag von Anna') }));
  });
});

describe('Julia mit Mod-Rechten (0.89.0)', () => {
  beforeEach(() => {
    resetPendingActions();
    moderateMock.mockClear();
  });

  it('Bann läuft über die Moderation mit der fragenden Person als Moderator', async () => {
    const w = setup();
    const config = parseJuliaConfig({ tools: { enabled: true, allowed: ['ban'], confirm: false } });
    const anna = await w.guild.members.fetch(ANNA);
    const lines = await executeActions(w.bot, w.guild as never, anna as never, 'c', [{ kind: 'ban', userId: MAX, reason: 'Spam-Bot' }], 'de', config, null);
    expect(moderateMock).toHaveBeenCalledWith(w.bot, expect.objectContaining({ type: 'BAN', moderator: anna, reason: 'Spam-Bot (über Julia)' }));
    expect(lines[0]).toContain('bannen');
    expect(lines[0]).not.toContain('nicht geklappt');
  });

  it('ohne Bann-Recht, gegen Höhergestellte oder Werkzeug nicht erlaubt: kein Bann', async () => {
    const config = parseJuliaConfig({ tools: { enabled: true, allowed: ['ban'] } });
    for (const opts of [{ annaMod: false }, { maxRank: 9 }]) {
      const w = setup(opts);
      const anna = await w.guild.members.fetch(ANNA);
      await executeActions(w.bot, w.guild as never, anna as never, 'c', [{ kind: 'ban', userId: MAX, reason: '' }], 'de', config, null);
    }
    const w = setup();
    const anna = await w.guild.members.fetch(ANNA);
    await executeActions(w.bot, w.guild as never, anna as never, 'c', [{ kind: 'kick', userId: MAX, reason: '' }], 'de', config, null);
    expect(moderateMock).not.toHaveBeenCalled();
  });

  it('alte Einstellung „alle Werkzeuge“ bekommt die neuen dazu, Bestätigung bleibt Standard', () => {
    const c = parseJuliaConfig({ tools: { enabled: true, allowed: ['dm', 'timeout', 'kanal', 'rolle'] } });
    expect(c.tools.allowed).toEqual(expect.arrayContaining(['ban', 'kick', 'warn', 'loeschen']));
    expect(c.tools.confirm).toBe(true);
    expect(parseJuliaConfig({ tools: { enabled: true, allowed: ['dm'] } }).tools.allowed).toEqual(['dm']);
  });
});

describe('Julia-Werkzeug „Rolle anlegen“ (Wunsch Philip)', () => {
  function roleSetup(perm: bigint | null) {
    const member = (id: string) => ({ id, displayName: id, user: { username: id }, permissions: { has: (p: bigint) => perm !== null && p === perm }, ...roleAt(5) });
    const guild = {
      id: GUILD,
      name: 'Moin',
      ownerId: '100000000000000777',
      members: { fetch: vi.fn(async (id: string) => member(id)), me: { permissions: { has: () => true } } },
      roles: { create: vi.fn(async () => ({})) },
    };
    const bot = {
      modules: { config: async (_g: string, _m: string, parse: (raw: unknown) => unknown) => parse({ tools: { enabled: true, allowed: ['rolle'] } }) },
      logger: { info: vi.fn() },
      prisma: {},
    } as unknown as BotContext;
    const press = async (userId: string, action: Parameters<typeof actionPrompt>[3][number]) => {
      const prompt = actionPrompt(GUILD, 'c', userId, [action], 'de');
      const [, , answer, id] = buttonId(prompt, 0).split(':');
      const interaction = { isButton: () => true, guildId: GUILD, guild, user: { id: userId }, update: vi.fn(), reply: vi.fn(), deferUpdate: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined) };
      await onActionButton({ interaction, action: 'act', args: [answer!, id!], locale: 'de', bot } as unknown as ComponentContext);
      return (interaction.editReply.mock.calls[0] as unknown as [{ content: string }])[0].content;
    };
    return { guild, press };
  }

  it('Rolle mit „Rollen verwalten“; Mod-Rechte nur, wer sie selbst hat; Administrator nur Owner/Instanz-Admin', async () => {
    const { guild, press } = roleSetup(PermissionFlagsBits.ManageRoles);
    expect(await press(ANNA, { kind: 'rolle', name: 'VIP', rights: 'keine', color: 0x2fd1b8 })).not.toContain('Nicht ausgeführt');
    expect(guild.roles.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'VIP', hoist: false, colors: { primaryColor: 0x2fd1b8 } }));
    // Wie Discord: wer nicht bannen darf, kann sich keine Rolle mit Bann-Rechten bauen lassen
    expect(await press(ANNA, { kind: 'rolle', name: 'Team', rights: 'mod', color: null })).toContain('Nicht ausgeführt');
    expect(await press(ANNA, { kind: 'rolle', name: 'Chef', rights: 'admin', color: null })).toContain('nur auf Bitte des Server-Owners');
    expect(guild.roles.create).toHaveBeenCalledTimes(1);
  });

  it('Instanz-Admin darf auch ohne Rollen-Recht, inklusive Administrator', async () => {
    const { guild, press } = roleSetup(null);
    expect(await press(ANNA, { kind: 'rolle', name: 'X', rights: 'keine', color: null })).toContain('Nicht ausgeführt');
    await press(OWNER, { kind: 'rolle', name: '👑 Owner', rights: 'admin', color: null });
    expect(guild.roles.create).toHaveBeenCalledWith(expect.objectContaining({ name: '👑 Owner', permissions: PermissionFlagsBits.Administrator }));
  });
});
