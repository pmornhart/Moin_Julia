'use client';

import { useActionState } from 'react';
import { SPOTIFY_PLACEHOLDERS, STREAM_PERMISSION_LABELS, STREAM_PERMISSIONS, STREAM_PLATFORM_LABELS, type SongRequestLogEntry, type StreamMoinBeats, type StreamPermission, type StreamSpotify } from '@moin/shared';
import { clearSpotifyApp, disconnectSpotify, saveMoinBeats, saveSpotifyApp, saveStreamSpotify, testMoinBeats } from '@/app/g/[guildId]/streamer/actions';
import type { ActionResult } from '@/app/g/[guildId]/actions';
import { ActionButton } from './ActionButton';
import { NumberField, SectionCard, ToggleRow } from './FormParts';
import { KeepForm } from './KeepForm';

const MAX_COST = 1_000_000;
const MAX_COOLDOWN = 3600;
const MAX_MINUTES = 60;
const MAX_PER_USER = 20;

export interface SpotifyAppView {
  /** Woher die App kommt (null = keine) */
  source: 'server' | 'instance' | null;
  clientId: string | null;
  hasSecret: boolean;
}

function Notice({ state }: { state: ActionResult | null }) {
  return state?.message ? <p className={`text-sm ${state.ok ? 'text-sea-400' : 'text-danger-500'}`}>{state.message}</p> : null;
}

function PermissionSelect({ name, value }: { name: string; value: StreamPermission }) {
  return (
    <select name={name} defaultValue={value} className="input">
      {STREAM_PERMISSIONS.map((p) => (
        <option key={p} value={p}>
          {STREAM_PERMISSION_LABELS[p]}
        </option>
      ))}
    </select>
  );
}

function AppCard({ guildId, canEdit, app, callbackUrl }: { guildId: string; canEdit: boolean; app: SpotifyAppView; callbackUrl: string }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveSpotifyApp(guildId, form), null);
  return (
    <SectionCard
      title="1. Spotify-App"
      description={app.source === 'instance' ? 'Die Instanz hat schon eine Spotify-App – du kannst direkt verbinden oder eine eigene eintragen.' : 'Einmalig: eine eigene App bei Spotify anlegen, damit Julia dein Konto benutzen darf.'}
    >
      <ol className="grid list-decimal gap-1 pl-5 text-sm text-fog-300">
        <li>
          <a className="underline" href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">
            developer.spotify.com/dashboard
          </a>{' '}
          öffnen → <b>Create app</b>.
        </li>
        <li>
          Bei <b>Redirect URIs</b> genau das eintragen: <code className="break-all rounded bg-ink-800 px-1">{callbackUrl}</code>
        </li>
        <li>
          Bei <b>Which API/SDKs</b> „Web API“ ankreuzen, speichern. Unter <b>User Management</b> dein Spotify-Konto eintragen.
        </li>
        <li>Client-ID und Client-Secret aus den Einstellungen der App hier eintragen.</li>
      </ol>
      <KeepForm action={action} className="grid gap-3">
        {/* key: nach Speichern/Entfernen die Felder mit dem neuen Stand neu aufbauen (die Meldung bleibt) */}
        <fieldset key={`${app.source}-${app.clientId}`} disabled={!canEdit || pending} className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            <span className="text-fog-300">Client-ID</span>
            <input name="clientId" defaultValue={app.clientId ?? ''} maxLength={32} autoComplete="off" className="input font-mono" />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-fog-300">Client-Secret</span>
            <input name="secret" type="password" placeholder={app.hasSecret ? '•••• gespeichert (leer lassen = behalten)' : ''} maxLength={32} autoComplete="off" className="input font-mono" />
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn-primary" disabled={!canEdit || pending}>
            {pending ? 'Speichere …' : 'App speichern'}
          </button>
          {app.source === 'server' && <ActionButton label="Eigene App entfernen" confirm="Eigene Spotify-App entfernen?" disabled={!canEdit} run={() => clearSpotifyApp(guildId)} />}
          <Notice state={state} />
        </div>
      </KeepForm>
    </SectionCard>
  );
}

function AccountCard({ guildId, canEdit, hasApp, account }: { guildId: string; canEdit: boolean; hasApp: boolean; account: { name: string; premium: boolean } | null }) {
  return (
    <SectionCard title="2. Dein Spotify-Konto" description="Das Konto, auf dem die Musik im Stream läuft.">
      {account ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            ✅ Verbunden: <b>{account.name}</b> {account.premium ? '(Premium)' : '(ohne Premium)'}
          </span>
          <ActionButton label="Trennen" confirm="Spotify-Konto trennen?" disabled={!canEdit} run={() => disconnectSpotify(guildId)} />
        </div>
      ) : (
        <a className={`btn-primary w-fit ${!hasApp || !canEdit ? 'pointer-events-none opacity-50' : ''}`} href={`/api/streamer/spotify/connect?guild=${guildId}`} aria-disabled={!hasApp || !canEdit}>
          🎵 Mit Spotify verbinden
        </a>
      )}
      {account && !account.premium && <p className="text-sm text-sun-400">Ohne Premium gehen nur !song und die Ansage. Song-Wünsche und Steuerung verlangt Spotify Premium.</p>}
    </SectionCard>
  );
}

function RequestLog({ log }: { log: SongRequestLogEntry[] }) {
  return (
    <SectionCard title="Letzte Song-Wünsche" description="Die letzten 50 der vergangenen 7 Tage.">
      {log.length === 0 ? (
        <p className="text-sm text-fog-500">Noch keine.</p>
      ) : (
        <ul className="grid gap-2 text-sm">
          {log.map((e) => (
            <li key={`${e.at}-${e.user}-${e.url}`} className="flex flex-wrap gap-x-2 rounded-xl border border-ink-700 px-3 py-2">
              <span>{e.result === 'added' ? '✅' : '🚫'}</span>
              <a href={e.url} target="_blank" rel="noreferrer" className="font-semibold underline">
                {e.track}
              </a>
              <span className="text-fog-500">
                · {e.user} · {STREAM_PLATFORM_LABELS[e.platform]} · {new Date(e.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}
                {e.reason && ` · ${e.reason}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** S7: Spotify im Chat – !song, Song-Wünsche, Steuerung, Ansage (Vorbild BotRix) */
function MoinBeatsCard({ guildId, canEdit, moinbeats, hasToken }: { guildId: string; canEdit: boolean; moinbeats: StreamMoinBeats; hasToken: boolean }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveMoinBeats(guildId, form), null);
  return (
    <SectionCard
      title="🎧 MoinBeats (eigene Musik-Webseite)"
      description="Statt Spotify: Julia gibt die Musik-Befehle (!sr, !song, !queue, !skip …) an deine MoinBeats-Seite weiter. MoinBeats spielt YouTube, SoundCloud, Spotify und mehr und antwortet hier im Chat."
    >
      <ol className="grid list-decimal gap-1 pl-5 text-sm text-fog-300">
        <li>
          In MoinBeats unter <b>Chat &amp; Befehle → Moin_Julia</b> die Anbindung einschalten.
        </li>
        <li>Adresse und Schlüssel von dort hier eintragen, speichern, „Verbindung testen“.</li>
      </ol>
      <KeepForm action={action} className="grid gap-3">
        <fieldset key={`${moinbeats.enabled}-${moinbeats.url}-${hasToken}`} disabled={!canEdit || pending} className="grid gap-3">
          <ToggleRow name="moinbeats.enabled" label="MoinBeats an" description="Befehle, die MoinBeats kennt, beantwortet MoinBeats – alles andere bleibt bei Julia." defaultChecked={moinbeats.enabled} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">Adresse</span>
              <input id="moinbeats-url" name="url" defaultValue={moinbeats.url} placeholder="http://192.168.1.50:3100" maxLength={300} autoComplete="off" className="input font-mono" />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">Schlüssel</span>
              <input id="moinbeats-token" name="token" type="password" placeholder={hasToken ? '•••• gespeichert (leer lassen = behalten)' : 'mb_…'} maxLength={200} autoComplete="off" className="input font-mono" />
            </label>
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn-primary" disabled={!canEdit || pending}>
            {pending ? 'Speichere …' : 'MoinBeats speichern'}
          </button>
          <ActionButton label="Verbindung testen" disabled={!canEdit || !moinbeats.url || !hasToken} run={() => testMoinBeats(guildId)} />
          <Notice state={state} />
        </div>
      </KeepForm>
    </SectionCard>
  );
}

export function StreamSpotifyEditor({
  guildId,
  canEdit,
  spotify: s,
  prefix,
  pointsName,
  app,
  account,
  callbackUrl,
  log,
  moinbeats,
  hasMoinBeatsToken,
}: {
  guildId: string;
  canEdit: boolean;
  spotify: StreamSpotify;
  prefix: string;
  pointsName: string | null;
  app: SpotifyAppView;
  account: { name: string; premium: boolean } | null;
  callbackUrl: string;
  log: SongRequestLogEntry[];
  moinbeats: StreamMoinBeats;
  hasMoinBeatsToken: boolean;
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveStreamSpotify(guildId, form), null);
  return (
    <div className="grid max-w-4xl gap-6">
      <MoinBeatsCard guildId={guildId} canEdit={canEdit} moinbeats={moinbeats} hasToken={hasMoinBeatsToken} />
      <AppCard guildId={guildId} canEdit={canEdit} app={app} callbackUrl={callbackUrl} />
      <AccountCard guildId={guildId} canEdit={canEdit} hasApp={!!app.source} account={account} />
      <KeepForm action={action} className="grid gap-6">
        <fieldset disabled={!canEdit || pending} className="grid gap-4">
          <SectionCard title="3. Im Chat" description={`Platzhalter: ${SPOTIFY_PLACEHOLDERS.map((p) => p.token).join(' ')} – dazu alle aus den Befehlen.`}>
            <ToggleRow name="enabled" label="Spotify an" description="Julia beantwortet die Spotify-Befehle im Twitch- und Kick-Chat." defaultChecked={s.enabled} />
          </SectionCard>
          <SectionCard title={`${prefix}song`}>
            <ToggleRow name="song.enabled" label="Was läuft gerade?" defaultChecked={s.song.enabled}>
              <label className="grid gap-1 text-sm">
                <span className="text-fog-300">Antwort</span>
                <input name="song.message" defaultValue={s.song.message} maxLength={300} required className="input" />
              </label>
            </ToggleRow>
          </SectionCard>
          <SectionCard title={`Song-Wünsche: ${prefix}sr`} description={`${prefix}sr Titel Künstler oder ein Spotify-Link. ${prefix}queue zeigt die nächsten drei. Braucht Spotify Premium.`}>
            <ToggleRow name="requests.enabled" label="Wünsche an" defaultChecked={s.requests.enabled}>
              <div className="grid gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm">
                    <span className="text-fog-300">Wer darf wünschen</span>
                    <PermissionSelect name="requests.permission" value={s.requests.permission} />
                  </label>
                  {pointsName ? (
                    <NumberField name="requests.cost" label={`Kostet (${pointsName})`} defaultValue={s.requests.cost} min={0} max={MAX_COST} />
                  ) : (
                    <input type="hidden" name="requests.cost" value={s.requests.cost} />
                  )}
                  <NumberField name="requests.cooldownSec" label="Pause pro Person" defaultValue={s.requests.cooldownSec} min={0} max={MAX_COOLDOWN} suffix="Sek." />
                  <NumberField name="requests.maxMinutes" label="Höchstens so lang" defaultValue={s.requests.maxMinutes} min={1} max={MAX_MINUTES} suffix="Min." />
                  <NumberField name="requests.maxPerUser" label="Offene Wünsche pro Person" defaultValue={s.requests.maxPerUser} min={1} max={MAX_PER_USER} />
                </div>
                <ToggleRow name="requests.blockExplicit" label="Keine „Explicit“-Songs" defaultChecked={s.requests.blockExplicit} />
                <label className="grid gap-1 text-sm">
                  <span className="text-fog-300">Gesperrt (eine Zeile je Eintrag: Spotify-Link oder Wort in Titel/Künstler)</span>
                  <textarea name="requests.blocked" defaultValue={s.requests.blocked.join('\n')} rows={3} className="input font-mono" />
                </label>
                <p className="text-sm text-fog-500">Mods und du: ohne Pause, ohne Grenze und ohne Kosten.</p>
              </div>
            </ToggleRow>
          </SectionCard>
          <SectionCard title="Steuerung" description={`${prefix}skip, ${prefix}pause, ${prefix}play, ${prefix}volume 0–100. Braucht Spotify Premium.`}>
            <ToggleRow name="control.enabled" label="Steuern im Chat" defaultChecked={s.control.enabled}>
              <label className="grid gap-1 text-sm">
                <span className="text-fog-300">Wer darf steuern</span>
                <PermissionSelect name="control.permission" value={s.control.permission} />
              </label>
            </ToggleRow>
          </SectionCard>
          <SectionCard title="Ansage">
            <ToggleRow name="announce.enabled" label="Neuen Song ansagen" description="Julia schreibt bei jedem neuen Song in den Chat – nur wenn du live bist (prüft alle 30 Sek.)." defaultChecked={s.announce.enabled}>
              <label className="grid gap-1 text-sm">
                <span className="text-fog-300">Nachricht</span>
                <input name="announce.message" defaultValue={s.announce.message} maxLength={300} required className="input" />
              </label>
            </ToggleRow>
          </SectionCard>
        </fieldset>
        <div className="flex items-center gap-4">
          <button type="submit" className="btn-primary" disabled={!canEdit || pending}>
            {pending ? 'Speichere …' : 'Speichern'}
          </button>
          <Notice state={state} />
        </div>
      </KeepForm>
      <RequestLog log={log} />
    </div>
  );
}
