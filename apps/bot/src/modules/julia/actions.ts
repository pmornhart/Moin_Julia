import { randomBytes } from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, PermissionFlagsBits, type Guild, type GuildMember } from 'discord.js';
import { loadSettings } from '@moin/db';
import { accessIncludes, describeAction, JULIA_TOOL_PERMISSION, MOD_PERMISSIONS, parseJuliaConfig, parseRoyal, royalRuler, t, toolsFor, type JuliaAction, type JuliaConfig, type Locale, type TranslationKey } from '@moin/shared';
import type { BotContext, ComponentContext } from '../../core/types.js';
import { moderate, ModerationError } from '../moderation/actions.js';
import { applySetting, settingsAccessFor } from './settings.js';

/**
 * Julia-Werkzeuge: Julia schlägt Aktionen vor, die fragende Person bestätigt per Knopf.
 * Beim Drücken wird ALLES noch einmal geprüft (Funktion an, Rechte, Rangfolge) – zwischen Vorschlag
 * und Klick kann sich etwas geändert haben.
 */
interface Pending {
  guildId: string;
  channelId: string;
  requesterId: string;
  actions: JuliaAction[];
  expires: number;
}

const EXPIRE_MS = 5 * 60_000;
const pending = new Map<string, Pending>();

export function resetPendingActions(): void {
  pending.clear();
}

/** Bestätigungs-Nachricht mit zwei Knöpfen – nur die fragende Person kann drücken */
export function actionPrompt(guildId: string, channelId: string, requesterId: string, actions: JuliaAction[], locale: Locale) {
  const now = Date.now();
  for (const [key, p] of pending) if (p.expires < now) pending.delete(key);
  const id = randomBytes(6).toString('hex');
  pending.set(id, { guildId, channelId, requesterId, actions, expires: now + EXPIRE_MS });
  return {
    content: t(locale, 'julia.act.ask', { user: `<@${requesterId}>`, list: actions.map(describeAction).join('\n') }),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`julia:act:ok:${id}`).setStyle(ButtonStyle.Danger).setLabel(t(locale, 'julia.act.ok')),
        new ButtonBuilder().setCustomId(`julia:act:no:${id}`).setStyle(ButtonStyle.Secondary).setLabel(t(locale, 'julia.act.no')),
      ),
    ],
    allowedMentions: { users: [requesterId] },
  };
}

type Fail = 'noPermission' | 'disabled' | 'notFound' | 'protected' | 'botCannot' | 'dmClosed' | 'ownerOnly' | 'invalid';

/** Darf diese Person Administrator-Rollen anlegen lassen? Nur Server-Owner und Instanz-Admin (Wunsch Philip) */
export function canCreateAdminRole(guild: Pick<Guild, 'ownerId'>, userId: string, instanceOwnerId: string | null | undefined): boolean {
  return userId === guild.ownerId || (!!instanceOwnerId && userId === instanceOwnerId);
}

/** Rechte-Prüfung für Werkzeuge: Discord-Recht – beim Instanz-Admin zählt „Rolle anlegen“ auch ohne Rollen-Recht */
export function juliaHas(member: Pick<GuildMember, 'id' | 'permissions'>, instanceOwnerId: string | null | undefined) {
  return (p: (typeof JULIA_TOOL_PERMISSION)[keyof typeof JULIA_TOOL_PERMISSION]) => member.permissions.has(PermissionFlagsBits[p]) || (p === 'ManageRoles' && !!instanceOwnerId && member.id === instanceOwnerId);
}

/** Darf `requester` die Person `target` timeouten? (wie Discord selbst: nur Leute mit niedrigerem Rang) */
export function canModerate(guild: Pick<Guild, 'ownerId'>, requester: Pick<GuildMember, 'id'> & { roles: { highest: { position: number } } }, target: Pick<GuildMember, 'id'> & { roles: { highest: { position: number } } }): boolean {
  if (target.id === requester.id || target.id === guild.ownerId) return false;
  if (requester.id === guild.ownerId) return true;
  return requester.roles.highest.position > target.roles.highest.position;
}

async function run(bot: BotContext, guild: Guild, requester: GuildMember, action: JuliaAction, locale: Locale, channelId: string): Promise<Fail | { text: string } | null> {
  const reason = t(locale, 'julia.act.reason', { user: requester.user.username }).slice(0, 400);
  if (action.kind === 'einstellung') {
    const done = await applySetting(bot, guild, action, requester.id);
    return done.ok ? null : 'invalid';
  }
  if (action.kind === 'rolle') {
    const me = guild.members.me;
    if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) return 'botCannot';
    if (action.rights === 'admin') {
      const settings = await loadSettings(bot.prisma).catch(() => null);
      if (!canCreateAdminRole(guild, requester.id, settings?.instanceOwnerId)) return 'ownerOnly';
    }
    const permissions = action.rights === 'admin' ? PermissionFlagsBits.Administrator : action.rights === 'mod' ? MOD_PERMISSIONS : 0n;
    if (action.rights === 'mod' && !requester.permissions.has(MOD_PERMISSIONS)) {
      const settings = await loadSettings(bot.prisma).catch(() => null);
      if (!canCreateAdminRole(guild, requester.id, settings?.instanceOwnerId)) return 'noPermission';
    }
    // Discord: eine Rolle darf nur Rechte bekommen, die der Bot selbst hat
    if (permissions && !me.permissions.has(permissions)) return 'botCannot';
    const created = await guild.roles
      .create({ name: action.name, permissions, ...(action.color !== null ? { colors: { primaryColor: action.color } } : {}), hoist: action.rights !== 'keine', reason })
      .catch(() => null);
    return created ? null : 'botCannot';
  }
  if (action.kind === 'kanal') {
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageChannels)) return 'botCannot';
    const created = await guild.channels.create({ name: action.name, type: action.voice ? ChannelType.GuildVoice : ChannelType.GuildText, reason }).catch(() => null);
    return created ? null : 'botCannot';
  }
  if (action.kind === 'loeschen') {
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased() || !('bulkDelete' in channel)) return 'botCannot';
    if (!channel.permissionsFor(guild.members.me!)?.has(PermissionFlagsBits.ManageMessages)) return 'botCannot';
    if (!channel.permissionsFor(requester)?.has(PermissionFlagsBits.ManageMessages)) return 'noPermission';
    // Bestätigungs-/Julia-Nachrichten der letzten Sekunden nicht mitzählen: 100 holen, filtern, die gewünschte Anzahl löschen
    const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (!recent) return 'botCannot';
    const twoWeeks = Date.now() - 13.9 * 86_400_000;
    const pick = [...recent.values()].filter((m) => m.createdTimestamp > twoWeeks && !m.pinned && (action.userId ? m.author.id === action.userId : m.author.id !== guild.members.me!.id)).slice(0, action.count);
    if (!pick.length) return { text: 'keine passenden Nachrichten (nur die letzten 14 Tage)' };
    const done = await channel.bulkDelete(pick, true).catch(() => null);
    return done ? null : 'botCannot';
  }
  // Mod-Aktionen über die Moderation: Fall-Nummer, Mod-Log, Privatnachricht, Eskalation (0.89.0)
  if (action.kind === 'warn' || action.kind === 'kick' || action.kind === 'ban' || action.kind === 'untimeout' || action.kind === 'timeout') {
    const user = await bot.client.users.fetch(action.userId).catch(() => null);
    if (!user || user.bot) return 'notFound';
    const member = await guild.members.fetch(action.userId).catch(() => null);
    if (!member && action.kind !== 'ban') return 'notFound';
    const settings = await loadSettings(bot.prisma).catch(() => null);
    if (royalRuler(parseRoyal(settings?.juliaRoyal), action.userId, settings?.instanceOwnerId ?? null)) return 'protected';
    if (member && !canModerate(guild, requester, member)) return 'protected';
    const type = action.kind === 'warn' ? 'WARN' : action.kind === 'kick' ? 'KICK' : action.kind === 'ban' ? 'BAN' : action.kind === 'untimeout' ? 'UNTIMEOUT' : 'TIMEOUT';
    const why = 'reason' in action && action.reason ? action.reason : '';
    try {
      await moderate(bot, {
        guild,
        type,
        targetUser: user,
        targetMember: member,
        moderator: requester,
        reason: `${why || 'ohne Angabe'} (über Julia)`.slice(0, 500),
        ...(action.kind === 'timeout' ? { durationMs: action.minutes * 60_000 } : {}),
        source: 'command',
      });
      return null;
    } catch (error) {
      if (error instanceof ModerationError) return { text: t(locale, error.key, error.vars as Record<string, string>) };
      bot.logger.warn({ err: error, guildId: guild.id }, 'Julia: Mod-Aktion fehlgeschlagen');
      return 'botCannot';
    }
  }
  const target = await guild.members.fetch(action.userId).catch(() => null);
  if (!target || target.user.bot) return 'notFound';
  if (action.kind === 'dm') {
    const text = t(locale, 'julia.act.dm', { server: guild.name, user: requester.displayName, text: action.text.replaceAll('\n', '\n> ') });
    const sent = await target.send({ content: text.slice(0, 2000), allowedMentions: { parse: [] } }).catch(() => null);
    return sent ? null : 'dmClosed';
  }
  return 'invalid';
}

/**
 * Aktionen ausführen – nach dem Bestätigungs-Klick oder (Einstellung „sofort ausführen“) direkt.
 * Alles wird hier noch einmal geprüft: Werkzeug an, Discord-Recht der Person, Rangfolge, Bot-Rechte.
 */
export async function executeActions(bot: BotContext, guild: Guild, requester: GuildMember, channelId: string, actions: JuliaAction[], locale: Locale, config: JuliaConfig, instanceOwnerId: string | null | undefined): Promise<string[]> {
  const tools = toolsFor(config.tools, juliaHas(requester, instanceOwnerId));
  const lines: string[] = [];
  for (const action of actions) {
    // Einstellungen hängen nicht an den Julia-Werkzeugen, sondern an Owner/Admin/Instanz-Admin (und freigegebene Mod-Bereiche)
    const fail =
      action.kind === 'einstellung'
        ? accessIncludes(settingsAccessFor(guild, requester, instanceOwnerId, config), action.moduleId)
          ? await run(bot, guild, requester, action, locale, channelId)
          : 'noPermission'
        : !config.tools.enabled
          ? 'disabled'
          : !tools.includes(action.kind)
            ? 'noPermission'
            : await run(bot, guild, requester, action, locale, channelId);
    const reason = fail === null ? '' : typeof fail === 'object' ? fail.text : t(locale, `julia.act.r.${fail}` as TranslationKey);
    lines.push(fail ? `${describeAction(action)}\n${t(locale, 'julia.act.failed', { reason })}` : describeAction(action));
    if (!fail) bot.logger.info({ guildId: guild.id, by: requester.id, action: action.kind }, 'Julia-Werkzeug ausgeführt');
  }
  return lines;
}

/** Knopf „Ja, ausführen“ / „Abbrechen“ */
export async function onActionButton(ctx: ComponentContext): Promise<void> {
  const { interaction, args, locale, bot } = ctx;
  if (!interaction.isButton()) return;
  const [answer, id = ''] = args;
  const entry = pending.get(id);
  if (!entry || entry.expires < Date.now() || entry.guildId !== interaction.guildId) {
    pending.delete(id);
    return void (await interaction.update({ content: t(locale, 'julia.act.expired'), components: [], allowedMentions: { parse: [] } }));
  }
  if (interaction.user.id !== entry.requesterId) return void (await interaction.reply({ content: t(locale, 'julia.act.notYours'), flags: MessageFlags.Ephemeral }));
  pending.delete(id);
  if (answer !== 'ok') return void (await interaction.update({ content: t(locale, 'julia.act.cancelled'), components: [], allowedMentions: { parse: [] } }));

  const guild = interaction.guild;
  const requester = await guild?.members.fetch(interaction.user.id).catch(() => null);
  if (!guild || !requester) return;
  await interaction.deferUpdate();
  const config = await bot.modules.config(guild.id, 'julia', parseJuliaConfig);
  const settings = await loadSettings(bot.prisma).catch(() => null);
  const lines = await executeActions(bot, guild, requester, entry.channelId, entry.actions, locale, config, settings?.instanceOwnerId);
  await interaction.editReply({ content: t(locale, 'julia.act.done', { user: `<@${requester.id}>`, list: lines.join('\n') }).slice(0, 2000), components: [], allowedMentions: { parse: [] } });
}
