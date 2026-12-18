import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  InteractionContextType,
  SlashCommandBuilder,
  type Guild,
  type GuildMember,
  type Message,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import { guardedRound } from '../../core/self-heal.js';
import { loadSettings } from '@moin/db';
import { boostPercent, fillLevelText, levelFromXp, parseLevelConfig, trackRewardRoles, trackRewards, t, LEVEL_TRACK_ICONS, LEVEL_TRACK_LABELS, type LevelConfig, type LevelTrack, type Locale, type TranslationKey } from '@moin/shared';
import type { BotContext, BotModule, CommandContext, SlashCommand } from '../../core/types.js';
import { fetchImage } from '../willkommen/card.js';
import { renderRankCard } from './card.js';
import { applyBoost, rollTextXp, textXpAllowed, voiceXpAllowed } from './logic.js';
import { SELF_SERVICE_FORBIDDEN, safeRoleIds } from '../../core/role-safety.js';

/**
 * Level & XP: Nachrichten (mit Abklingzeit) und Minuten im Sprachkanal geben XP. Beim Aufstieg
 * gibt es eine Meldung und ggf. Belohnungsrollen (geben und – bei „ersetzen“ – entziehen).
 */

function levelConfig(bot: BotContext, guildId: string): Promise<LevelConfig> {
  return bot.modules.config(guildId, 'level', parseLevelConfig);
}

/** Kanal + Kategorie (+ Elternkanal bei Threads) für die Ignorier-Liste */
function channelChain(channel: { id: string; parentId: string | null; parent?: { parentId: string | null } | null } | null): string[] {
  if (!channel) return [];
  return [channel.id, channel.parentId, channel.parent?.parentId].filter((id): id is string => !!id);
}

async function applyRewards(member: GuildMember, config: LevelConfig, level: number, locale: Locale, track: LevelTrack = 'total'): Promise<void> {
  if (!trackRewards(config, track).length) return;
  const { give, take } = trackRewardRoles(config, track, level);
  const usable = (id: string) => member.guild.roles.cache.get(id)?.editable ?? false;
  const add = safeRoleIds(member.guild, give.filter((id) => usable(id) && !member.roles.cache.has(id)), SELF_SERVICE_FORBIDDEN, undefined, 'Level-Belohnung');
  const remove = take.filter((id) => usable(id) && member.roles.cache.has(id));
  const reason = t(locale, 'level.reason.reward');
  if (add.length) await member.roles.add(add, reason).catch(() => undefined);
  if (remove.length) await member.roles.remove(remove, reason).catch(() => undefined);
}

async function announce(bot: BotContext, member: GuildMember, config: LevelConfig, level: number, source: Message | null, track: LevelTrack = 'total'): Promise<void> {
  const template = track === 'total' ? config.levelUpText : config.trackLevelUp ? config.trackLevelUpText : '';
  if (config.levelUpMode === 'off' || !template.trim()) return;
  const text = fillLevelText(template, { user: `<@${member.id}>`, name: member.displayName, level, server: member.guild.name, track });
  const payload = { content: text, allowedMentions: { users: [member.id] } };
  if (config.levelUpMode === 'dm') {
    await member.send({ content: text.replaceAll(`<@${member.id}>`, member.displayName) }).catch(() => undefined);
    return;
  }
  const channel =
    config.levelUpMode === 'channel' && config.levelUpChannelId ? member.guild.channels.cache.get(config.levelUpChannelId) : source?.channel.isSendable() ? source.channel : null;
  if (channel?.isSendable()) await channel.send(payload).catch(() => undefined);
}

/** XP gutschreiben; bei Aufstieg Rollen + Meldung */
export async function awardXp(bot: BotContext, member: GuildMember, amount: number, kind: 'text' | 'voice', source: Message | null = null): Promise<{ level: number; leveledUp: boolean }> {
  const now = new Date();
  const row = await bot.prisma.memberXp.upsert({
    where: { guildId_userId: { guildId: member.guild.id, userId: member.id } },
    create: {
      guildId: member.guild.id,
      userId: member.id,
      userTag: member.user.username,
      avatar: member.user.avatar,
      xp: amount,
      textXp: kind === 'text' ? amount : 0,
      voiceXp: kind === 'voice' ? amount : 0,
      messages: kind === 'text' ? 1 : 0,
      voiceMinutes: kind === 'voice' ? 1 : 0,
      lastXpAt: kind === 'text' ? now : null,
    },
    update: {
      xp: { increment: amount },
      ...(kind === 'text' ? { textXp: { increment: amount } } : { voiceXp: { increment: amount } }),
      userTag: member.user.username,
      avatar: member.user.avatar,
      ...(kind === 'text' ? { messages: { increment: 1 }, lastXpAt: now } : { voiceMinutes: { increment: 1 } }),
    },
  });
  // Chat- bzw. Voice-Level (0.81.0): eigener Aufstieg mit eigenen Rollen
  await trackLevelChange(bot, member, row, kind, source);
  const { level } = levelFromXp(row.xp);
  if (level === row.level) return { level, leveledUp: false };
  // Nur wer den Level-Wechsel tatsächlich schreibt, meldet ihn – laufen Text- und Sprach-XP gleichzeitig,
  // käme die Level-up-Nachricht sonst doppelt
  const changed = await bot.prisma.memberXp.updateMany({ where: { id: row.id, level: row.level }, data: { level } });
  if (!changed.count) return { level, leveledUp: false };
  const config = await levelConfig(bot, member.guild.id);
  const locale = await bot.modules.locale(member.guild.id);
  await applyRewards(member, config, level, locale);
  if (level > row.level) await announce(bot, member, config, level, source);
  return { level, leveledUp: level > row.level };
}

async function trackLevelChange(
  bot: BotContext,
  member: GuildMember,
  row: { id: string; textXp?: number; voiceXp?: number; textLevel?: number; voiceLevel?: number },
  kind: 'text' | 'voice',
  source: Message | null,
): Promise<void> {
  const xp = (kind === 'text' ? row.textXp : row.voiceXp) ?? 0;
  const before = (kind === 'text' ? row.textLevel : row.voiceLevel) ?? 0;
  const { level } = levelFromXp(xp);
  if (level === before) return;
  const field = kind === 'text' ? 'textLevel' : 'voiceLevel';
  const changed = await bot.prisma.memberXp.updateMany({ where: { id: row.id, [field]: before }, data: { [field]: level } });
  if (!changed.count) return;
  const config = await levelConfig(bot, member.guild.id);
  await applyRewards(member, config, level, await bot.modules.locale(member.guild.id), kind);
  if (level > before) await announce(bot, member, config, level, source, kind);
}

// Abklingzeit im Speicher (spart einen DB-Zugriff pro Nachricht)
const lastText = new Map<string, number>();

async function onMessage(bot: BotContext, message: Message): Promise<void> {
  if (!message.inGuild() || message.author.bot || message.webhookId || message.system) return;
  const member = message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
  if (!member) return;
  const config = await levelConfig(bot, message.guildId);
  const key = `${message.guildId}:${member.id}`;
  const now = new Date();
  const last = lastText.get(key);
  const channel = message.channel as unknown as { id: string; parentId: string | null; parent?: { parentId: string | null } | null };
  const allowed = textXpAllowed(config, { channelIds: channelChain(channel), roleIds: [...member.roles.cache.keys()], lastXpAt: last ? new Date(last) : null, now });
  if (!allowed) return;
  lastText.set(key, now.getTime());
  if (lastText.size > 50_000) {
    // Nur Alte aufräumen (länger als 1 Stunde her) – nicht allen gleichzeitig die Sperrzeit schenken
    for (const [k, at] of lastText) if (now.getTime() - at > 3_600_000) lastText.delete(k);
    if (lastText.size > 50_000) lastText.clear();
  }
  const xp = rollTextXp(config, boostPercent(config, [...member.roles.cache.keys()]));
  if (xp > 0) await awardXp(bot, member, xp, 'text', message);
}

/** Jede Minute: XP für alle, die in einem Sprachkanal sind */
export async function voiceRound(bot: BotContext): Promise<number> {
  let awarded = 0;
  for (const guild of bot.client.guilds.cache.values()) {
    if (!(await bot.modules.isEnabled(guild.id, 'level'))) continue;
    const config = await levelConfig(bot, guild.id);
    if (!config.voiceXp || config.voiceXpPerMinute <= 0) continue;
    for (const channel of guild.channels.cache.values()) {
      if (channel.type !== ChannelType.GuildVoice && channel.type !== ChannelType.GuildStageVoice) continue;
      const members = [...channel.members.values()];
      const humans = members.filter((m) => !m.user.bot).length;
      for (const member of members) {
        const ok = voiceXpAllowed(config, {
          channelIds: channelChain(channel),
          roleIds: [...member.roles.cache.keys()],
          isBot: member.user.bot,
          deaf: !!member.voice.deaf,
          afkChannel: guild.afkChannelId === channel.id,
          humansInChannel: humans,
        });
        if (!ok) continue;
        await awardXp(bot, member, applyBoost(config.voiceXpPerMinute, boostPercent(config, [...member.roles.cache.keys()])), 'voice');
        awarded++;
      }
    }
  }
  return awarded;
}

async function place(bot: BotContext, guildId: string, xp: number): Promise<number> {
  return (await bot.prisma.memberXp.count({ where: { guildId, xp: { gt: xp } } })) + 1;
}

async function leaderboardUrl(bot: BotContext, guild: Guild, config: LevelConfig): Promise<string | null> {
  const s = await loadSettings(bot.prisma).catch(() => null);
  const base = s?.dashboardUrl?.replace(/\/+$/, '');
  if (!base || !/^https?:\/\//.test(base)) return null;
  return config.publicLeaderboard ? `${base}/rangliste/${guild.id}` : `${base}/g/${guild.id}/level`;
}

function d(key: TranslationKey) {
  return { de: t('de', key), loc: { 'en-US': t('en', key), 'en-GB': t('en', key) } };
}

const rankCommand: SlashCommand = {
  data: (() => {
    const desc = d('level.cmd.rank');
    const user = d('level.cmd.user');
    return new SlashCommandBuilder()
      .setName('rang')
      .setNameLocalizations({ 'en-US': 'rank', 'en-GB': 'rank' })
      .setDescription(desc.de)
      .setDescriptionLocalizations(desc.loc)
      .setContexts(InteractionContextType.Guild)
      .addUserOption((o) => o.setName('mitglied').setNameLocalizations({ 'en-US': 'member', 'en-GB': 'member' }).setDescription(user.de).setDescriptionLocalizations(user.loc))
      .toJSON();
  })(),
  async execute({ interaction, locale, bot }: CommandContext) {
    if (!interaction.inCachedGuild()) return;
    const user = interaction.options.getUser('mitglied') ?? interaction.user;
    const row = await bot.prisma.memberXp.findUnique({ where: { guildId_userId: { guildId: interaction.guildId, userId: user.id } } });
    if (!row || row.xp <= 0) return void (await interaction.reply({ content: t(locale, 'level.rank.none', { user: `**${user.displayName}**` }), allowedMentions: { parse: [] } }));
    await interaction.deferReply();
    const config = await levelConfig(bot, interaction.guildId);
    const progress = levelFromXp(row.xp);
    const rank = await place(bot, interaction.guildId, row.xp);
    const member = interaction.guild.members.cache.get(user.id);
    const png = await renderRankCard({
      style: config.cardStyle,
      name: member?.displayName ?? user.displayName,
      avatar: await fetchImage(user.displayAvatarURL({ extension: 'png', size: 256 })),
      level: progress.level,
      place: rank,
      current: progress.current,
      needed: progress.needed,
      totalXp: row.xp,
      labels: {
        level: t(locale, 'level.rank.headline', { level: String(progress.level) }),
        place: t(locale, 'level.rank.place', { place: String(rank) }),
        xp: t(locale, 'level.rank.xp', { current: progress.current.toLocaleString('de-DE'), needed: progress.needed.toLocaleString('de-DE') }),
      },
    });
    const tracks = t(locale, 'level.rank.tracks', { text: String(levelFromXp(row.textXp ?? 0).level), voice: String(levelFromXp(row.voiceXp ?? 0).level) });
    await interaction.editReply({ content: tracks, files: [new AttachmentBuilder(png, { name: 'rang.png' })] });
  },
};

const leaderboardCommand: SlashCommand = {
  data: (() => {
    const desc = d('level.cmd.leaderboard');
    return new SlashCommandBuilder()
      .setName('bestenliste')
      .setNameLocalizations({ 'en-US': 'leaderboard', 'en-GB': 'leaderboard' })
      .setDescription(desc.de)
      .setDescriptionLocalizations(desc.loc)
      .setContexts(InteractionContextType.Guild)
      .addStringOption((o) =>
        o
          .setName('art')
          .setNameLocalizations({ 'en-US': 'type', 'en-GB': 'type' })
          .setDescription(t('de', 'level.cmd.track'))
          .setDescriptionLocalizations({ 'en-US': t('en', 'level.cmd.track'), 'en-GB': t('en', 'level.cmd.track') })
          .addChoices(
            { name: '⭐ Gesamt', value: 'total' },
            { name: '💬 Chat', value: 'text' },
            { name: '🎙️ Voice', value: 'voice' },
          ),
      )
      .toJSON();
  })(),
  async execute({ interaction, locale, bot }: CommandContext) {
    if (!interaction.inCachedGuild()) return;
    const config = await levelConfig(bot, interaction.guildId);
    const track = (interaction.options.getString('art') ?? 'total') as LevelTrack;
    const field = track === 'text' ? 'textXp' : track === 'voice' ? 'voiceXp' : 'xp';
    const top = await bot.prisma.memberXp.findMany({ where: { guildId: interaction.guildId, [field]: { gt: 0 } }, orderBy: { [field]: 'desc' }, take: 10 });
    const xpOf = (r: (typeof top)[number]) => (track === 'text' ? r.textXp : track === 'voice' ? r.voiceXp : r.xp) ?? 0;
    const lines = top.map((r, i) => t(locale, 'level.board.line', { place: String(i + 1), user: `<@${r.userId}>`, level: String(levelFromXp(xpOf(r)).level), xp: xpOf(r).toLocaleString('de-DE') }));
    const title = t(locale, 'level.board.title', { server: interaction.guild.name });
    const embed = new EmbedBuilder()
      .setColor(0xffc857)
      .setTitle(track === 'total' ? title : `${LEVEL_TRACK_ICONS[track]} ${LEVEL_TRACK_LABELS[track]} · ${title}`)
      .setDescription(lines.join('\n') || t(locale, 'level.board.empty'));
    const url = await leaderboardUrl(bot, interaction.guild, config);
    const components = url
      ? [new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(t(locale, 'level.board.more')).setURL(url))]
      : [];
    await interaction.reply({ embeds: [embed], components, allowedMentions: { parse: [] } });
  },
};

/** Rollen aller Mitglieder mit XP an die aktuellen Belohnungen anpassen (nach Änderung im Dashboard) */
async function syncRoles(bot: BotContext, guild: Guild): Promise<void> {
  const config = await levelConfig(bot, guild.id);
  const locale = await bot.modules.locale(guild.id);
  const rows = await bot.prisma.memberXp.findMany({ where: { guildId: guild.id }, orderBy: { xp: 'desc' }, take: 2000 });
  for (const [index, row] of rows.entries()) {
    // Gebremst: alle 20 Mitglieder kurz Luft holen (Discord-Limits, andere Module sollen weiterlaufen)
    if (index && index % 20 === 0) await new Promise((resolve) => setTimeout(resolve, 1_000));
    const member = guild.members.cache.get(row.userId) ?? (await guild.members.fetch(row.userId).catch(() => null));
    if (!member) continue;
    await applyRewards(member, config, levelFromXp(row.xp).level, locale);
    await applyRewards(member, config, levelFromXp(row.textXp ?? 0).level, locale, 'text');
    await applyRewards(member, config, levelFromXp(row.voiceXp ?? 0).level, locale, 'voice');
  }
}

export const levelModule: BotModule = {
  id: 'level',
  commands: [rankCommand, leaderboardCommand],
  setup({ bot, on }) {
    on(
      'messageCreate',
      (m) => m.guildId,
      (m) => void onMessage(bot, m).catch((error: unknown) => bot.logger.warn({ err: error }, 'Level: XP für Nachricht fehlgeschlagen')),
    );
  },
  onReady(bot) {
    // Eine Runde nach der anderen (sonst doppelte XP) – hängt eine Runde länger als 5 Minuten, wird sie abgelöst
    const round = guardedRound(bot, 'Level: Voice-XP', 5 * 60_000, () => voiceRound(bot));
    setInterval(() => void round(), 60_000).unref();
  },
  async onAction(bot, guildId, action) {
    const guild = bot.client.guilds.cache.get(guildId);
    if (guild && action === 'sync-roles') await syncRoles(bot, guild);
  },
};
