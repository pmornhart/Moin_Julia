/**
 * Twitch EventSub über WebSocket (braucht keine öffentliche Adresse): verbinden, nach „session_welcome“
 * die Abos anlegen, Keepalive überwachen, „session_reconnect“ folgen und bei Abbruch neu verbinden.
 */

const EVENTSUB_URL = process.env.TWITCH_EVENTSUB_URL ?? 'wss://eventsub.wss.twitch.tv/ws';

interface Envelope {
  metadata: { message_type: string; subscription_type?: string };
  payload: { session?: { id: string; keepalive_timeout_seconds?: number | null; reconnect_url?: string | null }; subscription?: { type: string; status?: string }; event?: unknown };
}

export interface TwitchSocketHandlers {
  /** Neue Sitzung – jetzt die Abos anlegen (bei „reconnect“ bleiben sie erhalten → nicht aufgerufen) */
  onWelcome(sessionId: string): Promise<void>;
  onNotification(type: string, event: unknown): void;
  onRevoked(type: string, status: string): void;
  onStatus(state: 'connecting' | 'connected' | 'error', error?: string): void;
}

export class TwitchEventSocket {
  private ws: WebSocket | null = null;
  private keepaliveTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private keepaliveMs = 30_000;
  private stopped = false;
  private attempt = 0;

  constructor(private readonly handlers: TwitchSocketHandlers) {}

  start(): void {
    this.stopped = false;
    this.open(`${EVENTSUB_URL}?keepalive_timeout_seconds=30`, false);
  }

  stop(): void {
    this.stopped = true;
    if (this.keepaliveTimer) clearTimeout(this.keepaliveTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const old = this.ws;
    this.ws = null;
    old?.close();
  }

  private open(url: string, isReconnect: boolean): void {
    if (this.stopped) return;
    if (!isReconnect) this.handlers.onStatus('connecting');
    const ws = new WebSocket(url);
    const previous = this.ws;
    ws.addEventListener('message', (e) => this.onMessage(ws, previous, String(e.data), isReconnect));
    ws.addEventListener('close', () => {
      if (this.ws !== ws || this.stopped) return;
      this.scheduleRetry('Verbindung zu Twitch getrennt');
    });
    ws.addEventListener('error', () => {
      // „close“ folgt und kümmert sich um den neuen Versuch
    });
    if (!isReconnect) this.ws = ws;
  }

  private onMessage(ws: WebSocket, previous: WebSocket | null, raw: string, isReconnect: boolean): void {
    let msg: Envelope;
    try {
      msg = JSON.parse(raw) as Envelope;
    } catch {
      return;
    }
    // Nach dem Verarbeiten (das Willkommen kann die Keepalive-Zeit ändern)
    queueMicrotask(() => {
      if (!this.stopped && this.ws === ws) this.armKeepalive();
    });
    switch (msg.metadata.message_type) {
      case 'session_welcome': {
        const session = msg.payload.session;
        if (!session) return;
        if (session.keepalive_timeout_seconds) this.keepaliveMs = session.keepalive_timeout_seconds * 1000;
        if (isReconnect) {
          // Neue Verbindung steht → alte schließen, Abos bleiben
          this.ws = ws;
          previous?.close();
          this.handlers.onStatus('connected');
          return;
        }
        this.attempt = 0;
        this.handlers
          .onWelcome(session.id)
          .then(() => this.handlers.onStatus('connected'))
          .catch((error: unknown) => {
            this.handlers.onStatus('error', error instanceof Error ? error.message : String(error));
            this.stop();
          });
        return;
      }
      case 'session_reconnect': {
        const url = msg.payload.session?.reconnect_url;
        if (url) this.open(url, true);
        return;
      }
      case 'notification':
        if (msg.payload.subscription && msg.payload.event) this.handlers.onNotification(msg.payload.subscription.type, msg.payload.event);
        return;
      case 'revocation':
        if (msg.payload.subscription) this.handlers.onRevoked(msg.payload.subscription.type, msg.payload.subscription.status ?? 'revoked');
        return;
      default:
    }
  }

  /** Kommt länger nichts (auch kein Keepalive), ist die Verbindung tot → neu verbinden */
  private armKeepalive(): void {
    if (this.keepaliveTimer) clearTimeout(this.keepaliveTimer);
    this.keepaliveTimer = setTimeout(() => this.scheduleRetry('Twitch antwortet nicht mehr'), this.keepaliveMs + 10_000);
  }

  private scheduleRetry(reason: string): void {
    if (this.stopped) return;
    // Erst lösen, dann schließen – sonst plant das „close“-Ereignis einen zweiten Versuch
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.handlers.onStatus('connecting', reason);
    const delay = Math.min(60_000, 2_000 * 2 ** this.attempt++);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.open(`${EVENTSUB_URL}?keepalive_timeout_seconds=30`, false), delay);
  }
}
