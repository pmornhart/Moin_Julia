'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { STREAM_PLATFORM_LABELS, STREAM_PLATFORMS, STREAM_ROLE_LABELS, type StreamerConfig, type StreamerStatus, type StreamPlatformId, type StreamRoleId } from '@moin/shared';
import { disconnectStreamAccount, saveStreamerSettings, sendStreamTest } from '@/app/g/[guildId]/streamer/actions';
import type { ActionResult } from '@/app/g/[guildId]/actions';
import { ActionButton } from './ActionButton';
import { SectionCard, ToggleRow } from './FormParts';
import { KeepForm } from './KeepForm';

export interface StreamAccountView {
  platform: StreamPlatformId;
  role: StreamRoleId;
  login: string;
  displayName: string;
}

const ICONS: Record<StreamPlatformId, string> = { twitch: '🟣', kick: '🟢' };

const STATE_TEXT: Record<string, { text: string; cls: string }> = {
  connected: { text: 'im Chat', cls: 'bg-sea-400/15 text-sea-400' },
  connecting: { text: 'verbindet …', cls: 'bg-sun-400/15 text-sun-400' },
  'missing-bot': { text: 'Bot-Account fehlt', cls: 'bg-sun-400/15 text-sun-400' },
  'missing-channel': { text: 'Kanal fehlt', cls: 'bg-sun-400/15 text-sun-400' },
  error: { text: 'Fehler', cls: 'bg-danger-500/15 text-danger-500' },
  off: { text: 'aus', cls: 'bg-ink-700 text-fog-500' },
};

const ROLE_HELP: Record<StreamRoleId, string> = {
  bot: 'Der Account, mit dem Julia schreibt – z. B. „MoinJulia“. Lege ihn bei Twitch/Kick an und melde dich beim Verbinden mit ihm an (privates Fenster hilft).',
  broadcaster: 'Dein Streamer-Kanal. Damit darf der Bot in deinem Chat schreiben und sieht Follows, Subs und Co.',
};

/** Streamer-Modus: Verbindungen (Bot-Account + Kanal je Plattform), Präfix und Test */
export function StreamerPanel({
  guildId,
  canEdit,
  config,
  accounts,
  status,
  apps,
  callbackUrl,
  webhookUrl,
}: {
  guildId: string;
  canEdit: boolean;
  config: StreamerConfig;
  accounts: StreamAccountView[];
  status: StreamerStatus;
  apps: Record<StreamPlatformId, boolean>;
  callbackUrl: string;
  webhookUrl: string;
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveStreamerSettings(guildId, form), null);
  const find = (p: StreamPlatformId, r: StreamRoleId) => accounts.find((a) => a.platform === p && a.role === r);

  return (
    <div className="grid max-w-4xl gap-6">
      {STREAM_PLATFORMS.map((p) => {
        const st = status[p];
        const badge = STATE_TEXT[st?.state ?? 'off'] ?? STATE_TEXT.off!;
        return (
          <SectionCard
            key={p}
            title={`${ICONS[p]} ${STREAM_PLATFORM_LABELS[p]}`}
            description={
              <span className="flex flex-wrap items-center gap-2">
                <span className={`chip ${badge.cls}`}>{badge.text}</span>
                {st?.error && <span className="text-danger-500">{st.error}</span>}
                {st?.lastMessageAt && <span className="text-fog-500">letzte Chat-Nachricht {new Date(st.lastMessageAt).toLocaleString('de-DE')}</span>}
              </span>
            }
          >
            {!apps[p] ? (
              <p className="text-sm text-fog-300">
                Zuerst die {STREAM_PLATFORM_LABELS[p]}-App eintragen:{' '}
                <Link href={`/g/${guildId}/alerts/verbindungen`} className="text-coral-400 underline">
                  Social Media → Verbindungen
                </Link>
                .
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {(['bot', 'broadcaster'] as const).map((r) => {
                  const acc = find(p, r);
                  return (
                    <div key={r} className="grid gap-2 rounded-xl border border-ink-700 p-4 text-sm">
                      <p className="font-semibold">{STREAM_ROLE_LABELS[r]}</p>
                      <p className="text-fog-500">{ROLE_HELP[r]}</p>
                      {acc ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="chip bg-sea-400/15 text-sea-400">✓ {acc.displayName}</span>
                          <ActionButton label="Trennen" confirm={`${acc.displayName} trennen?`} disabled={!canEdit} run={() => disconnectStreamAccount(guildId, p, r)} />
                        </div>
                      ) : canEdit ? (
                        <a className="btn-primary w-fit" href={`/api/streamer/connect?guild=${guildId}&platform=${p}&role=${r}`}>
                          Mit {STREAM_PLATFORM_LABELS[p]} verbinden
                        </a>
                      ) : (
                        <span className="text-fog-500">nicht verbunden</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {find(p, 'bot') && find(p, 'broadcaster') && (
              <ActionButton label="Test-Nachricht senden" disabled={!canEdit} run={() => sendStreamTest(guildId, p)} />
            )}
          </SectionCard>
        );
      })}

      <section className="rounded-2xl border border-ink-700 px-5 py-4 text-sm text-fog-500">
        <p className="font-semibold text-fog-300">Einmalig in den Apps eintragen</p>
        <ul className="mt-1 grid list-disc gap-1 pl-5">
          <li>
            <b>Twitch</b> (Entwicklerkonsole → deine App → Verwalten): weitere OAuth-Redirect-URL <code className="break-all">{callbackUrl}</code>
          </li>
          <li>
            <b>Kick</b> (Einstellungen → Developer → deine App): Redirect URL <code className="break-all">{callbackUrl}</code>, dazu „Webhooks“ an mit der URL <code className="break-all">{webhookUrl}</code>. Die Adresse muss
            aus dem Internet erreichbar sein (HTTPS).
          </li>
        </ul>
      </section>

      <KeepForm action={action} className="grid gap-6">
        <fieldset disabled={!canEdit || pending} className="grid gap-6">
          <SectionCard title="Chat-Einstellungen" description="Gilt für Twitch und Kick.">
            <label className="grid max-w-xs gap-1.5 text-sm">
              <span className="font-semibold">Präfix für Befehle</span>
              <input name="prefix" defaultValue={config.prefix} maxLength={3} className="input" />
              <span className="text-xs text-fog-500">z. B. „!“ → !ping</span>
            </label>
            <ToggleRow name="platforms.twitch" label="Auf Twitch aktiv" description="Julia geht in deinen Twitch-Chat." defaultChecked={config.platforms.twitch} />
            <ToggleRow name="platforms.kick" label="Auf Kick aktiv" description="Julia geht in deinen Kick-Chat." defaultChecked={config.platforms.kick} />
            <ToggleRow name="builtins.ping" label="!ping" description="Antwortet mit „🏓 Pong!“ – zum Testen, ob Julia im Chat ist." defaultChecked={config.builtins.ping} />
            <ToggleRow name="builtins.commandList" label="!befehle / !commands" description="Zeigt alle eigenen Befehle, die die Person benutzen darf." defaultChecked={config.builtins.commandList} />
            <ToggleRow name="builtins.quotes" label="Zitate" description="!quote [Nummer] für alle, !addquote und !delquote für Mods." defaultChecked={config.builtins.quotes} />
            <ToggleRow name="builtins.chatEditing" label="Befehle im Chat bearbeiten" description="Mods können mit !addcom, !editcom und !delcom eigene Befehle direkt im Chat anlegen." defaultChecked={config.builtins.chatEditing} />
            <ToggleRow name="builtins.permit" label="!permit" description="Mods erlauben jemandem kurz einen Link (für den Linkfilter unter Moderation)." defaultChecked={config.builtins.permit} />
          </SectionCard>
        </fieldset>
        <div className="flex items-center gap-4">
          <button type="submit" className="btn-primary" disabled={!canEdit || pending}>
            {pending ? 'Speichere …' : 'Speichern'}
          </button>
          {state?.message && <p className={`text-sm ${state.ok ? 'text-sea-400' : 'text-danger-500'}`}>{state.message}</p>}
        </div>
      </KeepForm>
    </div>
  );
}
