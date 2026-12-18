import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  type AudioPlayer,
  type AudioResource,
  type VoiceConnection,
} from '@discordjs/voice';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { IncomingMessage } from 'node:http';
import type { Guild, VoiceBasedChannel } from 'discord.js';
import { MUSIC_EFFECTS, musicLastQueueKey, musicStateKey, type LoopMode, type MusicEffect, type MusicState } from '@moin/shared';
import type { BotContext } from '../../core/types.js';
import { recordHeal } from '../../core/self-heal.js';
import { MusicQueue, type Track } from './queue.js';
import { openStream, spawnFfmpeg } from './source.js';
import { ytRelated, ytSearch, ytStream } from './youtube.js';
import { ensureVoiceAccess } from '../../core/voice-access.js';

/**
 * Ein Player pro Server: Sprachverbindung, Warteschlange, Lautstärke, Effekte, Wiederholen,
 * Autoplay und 24/7. Der Zustand landet zusätzlich in Redis, damit das Dashboard „Jetzt läuft“ anzeigen kann.
 */
export class GuildMusic {
  readonly queue = new MusicQueue();
  volume: number;
  effect: MusicEffect | null = null;
  channelId: string | null = null;
  paused = false;
  startedAt = 0;
  private pausedAt = 0;
  /** Einstellungen (setzt das Modul beim Erstellen und bei Änderungen) */
  autoplay = false;
  stay247 = false;
  leaveAfterMs: number;
  /** Allein im Kanal: so schnell gehen (eigene, kürzere Wartezeit) */
  aloneAfterMs = 30_000;
  private aloneTimer: NodeJS.Timeout | null = null;
  /** Darf YouTube/SoundCloud genutzt werden? (Instanz-Einstellung, wird bei jedem Titel neu gefragt) */
  youtubeAllowed: () => Promise<boolean> = async () => false;
  /** Vote-Skip: Stimmen für den aktuellen Titel */
  readonly skipVotes = new Set<string>();
  private connection: VoiceConnection | null = null;
  private player: AudioPlayer;
  private ffmpeg: ChildProcessWithoutNullStreams | null = null;
  /** Aktueller Datenstrom (wird beim Wechsel geschlossen) */
  private source: IncomingMessage | null = null;
  private ytProc: ChildProcessWithoutNullStreams | null = null;
  /** Laufende Wiedergabe – ihre Lautstärke lässt sich ohne Neustart ändern */
  private resource: AudioResource | null = null;
  /** Wie lange der letzte Start bis zum ersten Ton brauchte (für nahtlose Effekt-Wechsel) */
  private lastStartupMs = 1500;
  /** Lautstärkeausgleich (Einstellung „normalize“) */
  normalize = true;
  /** Wie oft der aktuelle Titel nach einem Abbruch schon wieder angesetzt wurde */
  private resumes = 0;
  /** Selbstheilung: Neuverbindungen in Folge, und ob der Wächter den Player beim letzten Blick stillstehen sah */
  private reconnects = 0;
  /** Gerade beim Neu-Verbinden (Selbstheilung) – das Verlassen dabei ist gewollt */
  reconnecting = false;
  private stallSeen = false;
  private idleTimer: NodeJS.Timeout | null = null;
  /** Während eines Titelwechsels meldet der Player kurz „Idle“ – das darf nicht weiterspringen */
  private switching = false;
  private onChange: () => void = () => undefined;

  constructor(
    private readonly bot: BotContext,
    readonly guild: Guild,
    defaultVolume: number,
    leaveAfterMs: number,
    private readonly notify: (kind: 'error' | 'left' | 'autoplay', track?: Track) => void,
  ) {
    this.volume = defaultVolume;
    this.leaveAfterMs = leaveAfterMs;
    // maxMissedFrames: Standard 5 (= 100 ms ohne Daten → Player stoppt, Titel gilt als zu Ende). Radio/langsame
    // Server brauchen länger zum Anlaufen oder haben kurze Aussetzer → bis 5 s mit Stille überbrücken (Issue #9)
    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause, maxMissedFrames: MAX_MISSED_FRAMES } });
    this.player.on(AudioPlayerStatus.Idle, () => {
      if (this.switching) return;
      // Mitten im Lied abgebrochen (Netz/YouTube)? → an derselben Stelle wieder ansetzen statt weiterzuspringen
      const cur = this.queue.current;
      const at = this.position();
      if (cur && shouldResume(cur, at, this.resumes)) {
        this.resumes++;
        this.bot.logger.debug({ guildId: this.guild.id, track: cur.url, at }, 'Musik: Abbruch – setze wieder an');
        void this.start(cur, at, false, true);
        return;
      }
      void this.playNext(false);
    });
    this.player.on('error', (error) => {
      this.bot.logger.warn({ err: error, guildId: guild.id, track: this.queue.current?.url }, 'Musik: Wiedergabe-Fehler');
      if (this.queue.current) this.notify('error', this.queue.current);
    });
  }

  setListener(fn: () => void): void {
    this.onChange = fn;
  }

  /** In den Sprachkanal gehen (oder bleiben, wenn schon drin) */
  async join(channel: VoiceBasedChannel): Promise<void> {
    if (this.connection && this.channelId === channel.id && this.connection.state.status !== VoiceConnectionStatus.Destroyed) return;
    // Julia-Gespräch o. Ä. hat die Verbindung – nicht einfach wegnehmen
    const other = getVoiceConnection(this.guild.id);
    if (other && other !== this.connection && other.state.status !== VoiceConnectionStatus.Destroyed) throw new Error('Der Bot ist gerade in einem anderen Sprachkanal beschäftigt (z. B. Julia-Gespräch) – erst dort beenden.');
    this.connection?.destroy();
    await ensureVoiceAccess(channel, 'Musik: Zugang zum Sprachkanal');
    const connection = joinVoiceChannel({ channelId: channel.id, guildId: this.guild.id, adapterCreator: this.guild.voiceAdapterCreator, selfDeaf: true, selfMute: false });
    this.connection = connection;
    this.channelId = channel.id;
    // Netzwerkfehler der Sprachverbindung (UDP, IP-Discovery …) dürfen den Bot nicht abstürzen lassen
    connection.on('error', (error) => this.bot.logger.warn({ err: error, guildId: this.guild.id }, 'Musik: Fehler der Sprachverbindung'));
    connection.on(VoiceConnectionStatus.Disconnected, () => {
      // Kurz warten, ob Discord die Verbindung selbst wieder aufbaut (Kanalwechsel/Netz), sonst aufräumen
      if (this.connection !== connection) return;
      Promise.race([entersState(connection, VoiceConnectionStatus.Signalling, 5000), entersState(connection, VoiceConnectionStatus.Connecting, 5000)]).catch(() => void this.reconnect(connection));
    });
    // Schon jetzt verbinden – sonst bliebe der Player nach einem verspäteten „Ready“ stumm
    connection.subscribe(this.player);
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch (error) {
      // Kein „Zombie“: Verbindung aufräumen, damit der nächste Versuch neu beitritt
      if (this.connection === connection) {
        connection.destroy();
        this.connection = null;
        this.channelId = null;
      }
      throw error;
    }
  }

  /** Titel anstellen; startet sofort, wenn gerade nichts läuft */
  async enqueue(track: Track, max: number): Promise<number | 'full'> {
    const position = this.queue.add(track, max);
    if (position === 'full') return position;
    if (!this.queue.current) await this.playNext(true);
    this.changed();
    return position;
  }

  /** Mehrere Titel (Playlist); Ergebnis: Anzahl angestellt */
  async enqueueMany(tracks: Track[], max: number): Promise<number> {
    const added = this.queue.addMany(tracks, max);
    if (added && !this.queue.current) await this.playNext(true);
    this.changed();
    return added;
  }

  private async playNext(skip: boolean): Promise<void> {
    const before = this.queue.current;
    let track = skip ? this.queue.skip() : this.queue.next();
    if (!track && this.autoplay && before) track = await this.autoplayNext(before);
    if (!track) {
      this.switching = true;
      this.killFfmpeg();
      this.player.stop(true);
      this.switching = false;
      this.startedAt = 0;
      this.scheduleLeave();
      this.changed();
      return;
    }
    this.cancelLeave();
    await this.start(track, 0);
  }

  /** Autoplay: passende YouTube-Titel (Mix zum letzten Titel), die zuletzt nicht liefen */
  private async autoplayNext(last: Track): Promise<Track | null> {
    if (last.kind !== 'youtube' || !(await this.youtubeAllowed())) return null;
    const recent = new Set([...this.queue.history.map((t) => t.url), last.url]);
    const related = await ytRelated(last.url, 8).catch(() => []);
    const fresh = related.filter((r) => !recent.has(r.url)).slice(0, 3);
    if (!fresh.length) return null;
    this.queue.addMany(
      fresh.map((r) => ({ title: r.title, url: r.url, kind: 'youtube' as const, requestedBy: this.bot.client.user?.id ?? '', durationMs: r.durationMs, author: r.author, thumbnail: r.thumbnail, auto: true })),
      50,
    );
    const next = this.queue.skip();
    if (next) this.notify('autoplay', next);
    return next;
  }

  /**
   * Titel (ab Stelle) starten. `seamless`: die bisherige Wiedergabe läuft weiter, bis der neue Ton da ist –
   * keine Stille beim Effekt-Wechsel oder Spulen.
   */
  private async start(track: Track, seekMs: number, seamless = false, resuming = false): Promise<void> {
    this.switching = true;
    let failed = false;
    if (seekMs === 0 && !seamless) this.skipVotes.clear();
    if (!resuming) {
      this.resumes = 0;
      this.reconnects = 0;
    }
    const old = seamless ? this.detach() : null;
    try {
      if (!seamless) this.killFfmpeg();
      const filter = this.effect ? MUSIC_EFFECTS[this.effect].filter : undefined;
      let ffmpeg: ChildProcessWithoutNullStreams | null = null;
      if (track.kind === 'youtube') {
        if (!(await this.youtubeAllowed())) throw new Error('YouTube ist auf dieser Instanz aus.');
        // Titel aus Spotify/Apple: jetzt den passenden YouTube-Treffer suchen
        if (!track.url && track.query && !(await resolveLazy(track))) throw new Error(`Auf YouTube nicht gefunden: ${track.query}`);
        if (this.queue.current !== track) return;
        const yt = ytStream(track.url);
        this.ytProc = yt;
        ffmpeg = this.spawn(seekMs, filter);
        yt.on('error', (error) => this.bot.logger.warn({ err: error }, 'Musik: yt-dlp nicht startbar (installiert?)'));
        yt.stderr.on('data', (chunk: Buffer) => this.bot.logger.debug({ msg: chunk.toString().slice(0, 300) }, 'yt-dlp'));
        yt.stdout.on('error', () => undefined);
        yt.stdout.pipe(ffmpeg.stdin);
      } else {
        const opened = await openStream(track.url, { allowPrivate: !!track.allowPrivate }).catch((error: unknown) => error as Error);
        if (this.queue.current !== track) {
          // inzwischen übersprungen/gestoppt
          if (!(opened instanceof Error) && opened.kind === 'pipe') opened.res.destroy();
          return;
        }
        if (opened instanceof Error) throw opened;
        ffmpeg = this.spawn(seekMs, filter, opened.kind === 'pipe' ? 'pipe:0' : opened.url);
        if (opened.kind === 'pipe') this.feed(track, ffmpeg, opened.res, 0);
        else ffmpeg.stdin.end();
      }
      if (!ffmpeg) return;
      const began = Date.now();
      // Immer auf den ersten Ton warten – sonst „endet“ ein langsam anlaufendes Radio sofort (Issue #9)
      await firstSound(ffmpeg, 15_000);
      if (seamless) this.lastStartupMs = Math.min(8000, Math.max(200, Date.now() - began));
      if (this.ffmpeg !== ffmpeg) return; // inzwischen anderer Titel/Befehl
      this.play(ffmpeg);
      this.startedAt = Date.now() - seekMs;
      this.paused = false;
      // Nächsten Spotify/Apple-Titel schon jetzt suchen – dann gibt es beim Wechsel keine Lücke
      const upcoming = this.queue.upcoming[0];
      if (upcoming && upcoming.kind === 'youtube' && !upcoming.url && upcoming.query) void resolveLazy(upcoming);
    } catch (error) {
      this.bot.logger.warn({ err: error, guildId: this.guild.id, track: track.url }, 'Musik: Titel nicht abspielbar');
      this.notify('error', track);
      failed = true;
    } finally {
      if (old) this.kill(old);
      this.switching = false;
    }
    if (failed) {
      // Nicht abspielbaren Titel ganz entfernen (sonst Endlosschleife bei „Schlange wiederholen“)
      if (this.queue.current === track) this.queue.current = null;
      await this.playNext(true);
      return;
    }
    this.changed();
  }

  /** ffmpeg starten (abgespielt wird erst mit play()) */
  private spawn(seekMs: number, filter: string | undefined, input = 'pipe:0'): ChildProcessWithoutNullStreams {
    const ffmpeg = spawnFfmpeg(input, seekMs, [this.normalize && NORMALIZE_FILTER, filter].filter(Boolean).join(',') || undefined);
    this.ffmpeg = ffmpeg;
    ffmpeg.on('error', (error) => this.bot.logger.warn({ err: error }, 'Musik: ffmpeg nicht startbar (installiert?)'));
    ffmpeg.stdin.on('error', () => undefined); // ffmpeg beendet → Schreiben ins Leere ist egal
    ffmpeg.stderr.on('data', (chunk: Buffer) => this.bot.logger.debug({ msg: chunk.toString().slice(0, 300) }, 'ffmpeg'));
    return ffmpeg;
  }

  /** Rohes PCM an Discord – mit Lautstärkeregler, der live greift */
  private play(ffmpeg: ChildProcessWithoutNullStreams): void {
    const resource = createAudioResource(ffmpeg.stdout, { inputType: StreamType.Raw, inlineVolume: true });
    resource.volume?.setVolume(this.volume / 100);
    this.resource = resource;
    this.player.play(resource);
  }

  /** Daten an ffmpeg weiterreichen; bricht ein Radio-Stream ab, bis zu 3-mal neu verbinden */
  private feed(track: Track, ffmpeg: ChildProcessWithoutNullStreams, res: IncomingMessage, attempt: number): void {
    const radio = track.kind === 'radio';
    const since = Date.now();
    this.source = res;
    res.pipe(ffmpeg.stdin, { end: !radio });
    if (!radio) {
      // Datei bricht ab → ffmpeg sauber beenden, dann geht es mit dem nächsten Titel weiter
      res.once('error', (error) => {
        this.bot.logger.debug({ err: error }, 'Musik: Quelle abgebrochen');
        if (this.ffmpeg === ffmpeg) ffmpeg.stdin.end();
      });
      return;
    }
    let done = false;
    const reconnect = () => {
      if (done) return;
      done = true;
      const stillPlaying = () => this.ffmpeg === ffmpeg && this.queue.current === track;
      if (!stillPlaying()) return;
      const next = Date.now() - since > 30_000 ? 0 : attempt + 1; // lief lange gut → Zähler zurücksetzen
      if (next > 3) {
        ffmpeg.stdin.end();
        return;
      }
      setTimeout(() => {
        if (!stillPlaying()) return;
        openStream(track.url, { allowPrivate: !!track.allowPrivate }).then(
          (opened) => {
            if (opened.kind === 'pipe' && stillPlaying()) this.feed(track, ffmpeg, opened.res, next);
            else {
              if (opened.kind === 'pipe') opened.res.destroy();
              ffmpeg.stdin.end();
            }
          },
          () => (stillPlaying() ? ffmpeg.stdin.end() : undefined),
        );
      }, 2000).unref();
    };
    res.once('end', reconnect);
    res.once('error', reconnect);
  }

  /** Aktuelle Stelle im Titel (ms) – Pausen zählen nicht mit */
  position(): number {
    if (!this.startedAt) return 0;
    return (this.paused ? this.pausedAt : Date.now()) - this.startedAt;
  }

  /** Lässt sich im Titel springen? (Radio nicht) */
  get seekable(): boolean {
    return !!this.queue.current && this.queue.current.kind !== 'radio';
  }

  skip(): void {
    void this.playNext(true);
  }

  /** Vorheriger Titel; false = es gibt keinen */
  async back(): Promise<boolean> {
    const track = this.queue.back();
    if (!track) return false;
    this.cancelLeave();
    await this.start(track, 0);
    return true;
  }

  /** Zu Platz n springen */
  async jump(position: number): Promise<boolean> {
    const track = this.queue.jump(position);
    if (!track) return false;
    await this.start(track, 0);
    return true;
  }

  async seek(ms: number): Promise<boolean> {
    const track = this.queue.current;
    if (!track || !this.seekable) return false;
    const max = track.durationMs ? Math.max(0, track.durationMs - 1000) : Infinity;
    // nahtlos: bis die neue Stelle geladen ist, läuft die alte weiter
    await this.start(track, Math.max(0, Math.min(ms, max)), !this.paused);
    return true;
  }

  shuffle(): void {
    this.queue.shuffle();
    this.changed();
  }

  remove(position: number): Track | null {
    const removed = this.queue.remove(position);
    this.changed();
    return removed;
  }

  move(from: number, to: number): Track | null {
    const moved = this.queue.move(from, to);
    this.changed();
    return moved;
  }

  clearUpcoming(): number {
    const n = this.queue.clearUpcoming();
    this.changed();
    return n;
  }

  togglePause(): boolean {
    if (this.paused) {
      this.player.unpause();
      this.startedAt += Date.now() - this.pausedAt;
      this.paused = false;
    } else {
      this.player.pause();
      this.pausedAt = Date.now();
      this.paused = true;
    }
    this.changed();
    return this.paused;
  }

  /**
   * Effekt-Wechsel: ffmpeg neu starten, nahtlos. Die neue Wiedergabe startet um die erwartete Ladezeit
   * weiter vorn – so geht es beim Umschalten an der richtigen Stelle weiter (Radio: live).
   */
  private async restartAtPosition(): Promise<void> {
    const track = this.queue.current;
    if (track && !this.paused) await this.start(track, this.seekable ? this.position() + this.lastStartupMs : 0, true);
  }

  /** Lautstärke: sofort im laufenden Ton, ohne Neustart und ohne Lücke */
  async setVolume(volume: number): Promise<void> {
    this.volume = Math.max(1, Math.min(100, Math.round(volume)));
    this.resource?.volume?.setVolume(this.volume / 100);
    this.changed();
  }

  /** Lautstärkeausgleich an/aus – nahtlos wie ein Effekt-Wechsel */
  async setNormalize(on: boolean): Promise<void> {
    if (this.normalize === on) return;
    this.normalize = on;
    await this.restartAtPosition();
    this.changed();
  }

  async setEffect(effect: MusicEffect | null): Promise<void> {
    this.effect = effect;
    await this.restartAtPosition();
    this.changed();
  }

  setLoop(mode: LoopMode): void {
    this.queue.loop = mode;
    this.changed();
  }

  /** Alles stoppen und den Kanal verlassen; die Warteschlange wird für „wiederherstellen“ gemerkt */
  /**
   * Selbstheilung: Sprachverbindung verloren → statt alles abzuräumen neu verbinden und an derselben Stelle
   * weiterspielen (höchstens 2-mal in Folge, sonst wie früher aufräumen).
   */
  private async reconnect(old: VoiceConnection): Promise<void> {
    const cur = this.queue.current;
    const at = this.position();
    const channel = this.channelId ? this.guild.channels.cache.get(this.channelId) : undefined;
    if (!cur || !channel?.isVoiceBased() || this.reconnects >= 2) return this.destroy();
    this.reconnects++;
    this.reconnecting = true;
    try {
      old.destroy();
    } catch {
      // schon zerstört
    }
    this.connection = null;
    try {
      await this.join(channel);
      await this.start(cur, this.seekable ? at : 0, false, true);
      await recordHeal(this.bot, { area: `Musik (${this.guild.name})`, problem: 'Sprachverbindung verloren', action: 'neu verbunden, der Titel läuft an derselben Stelle weiter' });
    } catch {
      this.reconnecting = false;
      this.destroy();
    } finally {
      this.reconnecting = false;
    }
  }

  /**
   * Wächter (alle 30 s vom Modul aufgerufen): Steht der Player zweimal hintereinander still, obwohl ein Titel
   * aktiv und nichts pausiert ist, geht es mit dem nächsten Titel weiter. Ergebnis: Beschreibung der Heilung.
   */
  async checkStall(status: AudioPlayerStatus = this.player.state.status): Promise<string | null> {
    const stalled = !!this.queue.current && !this.paused && !this.switching && status === AudioPlayerStatus.Idle;
    if (!stalled) {
      this.stallSeen = false;
      return null;
    }
    if (!this.stallSeen) {
      this.stallSeen = true;
      return null;
    }
    this.stallSeen = false;
    await this.playNext(false);
    return 'Player stand still, obwohl ein Titel aktiv war → weiter mit dem nächsten Titel';
  }

  destroy(): void {
    this.rememberQueue();
    this.cancelLeave();
    this.cancelAlone();
    this.queue.clear();
    this.switching = true;
    this.player.stop(true);
    this.killFfmpeg();
    this.switching = false;
    this.connection?.destroy();
    this.connection = null;
    this.channelId = null;
    this.paused = false;
    this.changed();
  }

  /** Aktuellen Titel + Warteschlange für 7 Tage in Redis merken (übersteht auch einen Neustart) */
  rememberQueue(): void {
    const tracks = [this.queue.current, ...this.queue.upcoming].filter((t): t is Track => !!t && !t.auto);
    if (!tracks.length) return;
    void this.bot.redis.set(musicLastQueueKey(this.guild.id), JSON.stringify(tracks.slice(0, 200)), 'EX', 7 * 86_400).catch(() => undefined);
  }

  /** Menschen im Sprachkanal des Bots (Bots zählen nicht) */
  humansInChannel(): number {
    const channel = this.channelId ? this.guild.channels.cache.get(this.channelId) : undefined;
    return channel?.isVoiceBased() ? channel.members.filter((m) => !m.user.bot).size : 0;
  }

  /**
   * Allein im Kanal? Dann nach der eigenen Wartezeit gehen (außer 24/7) – auch wenn noch Musik läuft.
   * Kommt jemand zurück, bleibt der Bot. Wird auch regelmäßig aufgerufen (verpasste Ereignisse).
   */
  checkAlone(): void {
    if (!this.connection) return;
    if (this.humansInChannel() === 0) this.scheduleAloneLeave();
    else {
      this.cancelAlone();
      if (this.queue.current) this.cancelLeave();
    }
  }

  private scheduleAloneLeave(): void {
    if (this.stay247 || this.aloneTimer || !this.connection) return;
    this.aloneTimer = setTimeout(() => {
      this.aloneTimer = null;
      // Noch einmal nachsehen: vielleicht ist inzwischen jemand gekommen
      if (!this.connection || this.stay247 || this.humansInChannel() > 0) return;
      this.notify('left');
      this.destroy();
    }, this.aloneAfterMs);
    this.aloneTimer.unref();
  }

  cancelAlone(): void {
    if (this.aloneTimer) clearTimeout(this.aloneTimer);
    this.aloneTimer = null;
  }

  /** Zuhörer im Kanal (ohne Bots) – für Vote-Skip */
  listeners(): string[] {
    const channel = this.channelId ? this.guild.channels.cache.get(this.channelId) : undefined;
    return channel?.isVoiceBased() ? [...channel.members.filter((m) => !m.user.bot).keys()] : [];
  }

  private scheduleLeave(): void {
    if (this.stay247 || this.idleTimer || !this.connection) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.connection || this.stay247) return;
      this.notify('left');
      this.destroy();
    }, this.leaveAfterMs);
    this.idleTimer.unref();
  }

  cancelLeave(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private killFfmpeg(): void {
    this.kill(this.detach());
  }

  /** Laufende Prozesse/Quelle übernehmen (zum späteren Beenden) und die Felder freigeben */
  private detach(): { source: IncomingMessage | null; ytProc: ChildProcessWithoutNullStreams | null; ffmpeg: ChildProcessWithoutNullStreams | null } {
    const handles = { source: this.source, ytProc: this.ytProc, ffmpeg: this.ffmpeg };
    this.source = null;
    this.ytProc = null;
    this.ffmpeg = null;
    return handles;
  }

  private kill(h: ReturnType<GuildMusic['detach']>): void {
    h.source?.destroy();
    if (h.ytProc && h.ytProc.exitCode === null) h.ytProc.kill('SIGKILL');
    if (h.ffmpeg && h.ffmpeg.exitCode === null) h.ffmpeg.kill('SIGKILL');
  }

  state(): MusicState {
    const q = this.queue;
    return {
      channelId: this.channelId,
      playing: !!q.current && !this.paused,
      paused: this.paused,
      volume: this.volume,
      loop: q.loop,
      current: q.current
        ? { title: q.current.title, url: q.current.url, kind: q.current.kind, requestedBy: q.current.requestedBy, startedAt: Date.now() - this.position(), durationMs: q.current.durationMs, thumbnail: q.current.thumbnail, author: q.current.author }
        : null,
      queue: q.upcoming.slice(0, 25).map((t) => ({ title: t.title, url: t.url, kind: t.kind, requestedBy: t.requestedBy, durationMs: t.durationMs })),
      effect: this.effect,
      autoplay: this.autoplay,
      updatedAt: Date.now(),
    };
  }

  changed(): void {
    this.saveState();
    this.onChange();
  }

  /** Stand für das Dashboard speichern – auch als Lebenszeichen alle 30 s (sonst gilt er als veraltet) */
  saveState(): void {
    void this.bot.redis.set(musicStateKey(this.guild.id), JSON.stringify(this.state()), 'EX', 6 * 3600).catch(() => undefined);
  }
}

/** Warten, bis ffmpeg den ersten Ton liefert (oder aufgibt) – höchstens `maxMs` (0 = gar nicht warten) */
function firstSound(ffmpeg: ChildProcessWithoutNullStreams, maxMs: number): Promise<void> {
  if (maxMs <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    // Listener immer wieder entfernen: ein hängender 'readable'-Listener würde später das Abspielen blockieren
    const done = () => {
      clearTimeout(timer);
      ffmpeg.stdout.off('readable', done);
      ffmpeg.off('exit', done);
      resolve();
    };
    const timer = setTimeout(done, maxMs);
    ffmpeg.stdout.on('readable', done);
    ffmpeg.on('exit', done);
  });
}

/** So viele 20-ms-Pakete ohne Ton überbrückt der Player mit Stille, bevor er aufgibt (250 = 5 s) */
export const MAX_MISSED_FRAMES = 250;

/** Sanfter Lautstärkeausgleich (leise und laute Lieder gleich laut, ohne Pumpen) */
export const NORMALIZE_FILTER = 'dynaudnorm=f=250:g=15:p=0.9';

/**
 * Abgebrochen statt zu Ende? Nur bei Titeln mit bekannter Länge, nicht ganz am Anfang/Ende,
 * höchstens 2 Versuche pro Titel (sonst hängt ein kaputter Titel endlos).
 */
export function shouldResume(track: Pick<Track, 'kind' | 'durationMs'>, positionMs: number, resumes: number): boolean {
  if (track.kind === 'radio' || !track.durationMs || resumes >= 2) return false;
  return positionMs > 3_000 && positionMs < track.durationMs - 15_000;
}

const resolving = new Map<Track, Promise<boolean>>();
/** Titel aus Spotify/Apple: YouTube-Treffer suchen und eintragen (gleichzeitige Aufrufe teilen sich die Suche) */
export function resolveLazy(track: Track, search: typeof ytSearch = ytSearch): Promise<boolean> {
  if (track.url) return Promise.resolve(true);
  if (!track.query) return Promise.resolve(false);
  let pending = resolving.get(track);
  if (!pending) {
    pending = search(track.query, 1)
      .then(([hit]) => {
        if (!hit) return false;
        track.url = hit.url;
        track.durationMs = track.durationMs ?? hit.durationMs;
        track.thumbnail = hit.thumbnail;
        if (!track.author) track.author = hit.author;
        return true;
      })
      .catch(() => false)
      .finally(() => resolving.delete(track));
    resolving.set(track, pending);
  }
  return pending;
}
