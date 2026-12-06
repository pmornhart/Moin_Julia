import { afterEach, describe, expect, it, vi } from 'vitest';
import { TwitchEventSocket } from './twitch-ws.js';

/** Nachgebautes WebSocket: merkt sich alle Verbindungen, Tests schicken Nachrichten hinein */
class FakeSocket {
  static all: FakeSocket[] = [];
  closed = false;
  private listeners: Record<string, ((e: { data?: string }) => void)[]> = {};
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  addEventListener(type: string, fn: (e: { data?: string }) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    for (const fn of this.listeners.close ?? []) fn({});
  }
  emit(type: string, payload: unknown) {
    for (const fn of this.listeners.message ?? []) fn({ data: JSON.stringify({ metadata: { message_type: type }, payload }) });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  FakeSocket.all = [];
});

const handlers = () => ({ onWelcome: vi.fn(async () => undefined), onNotification: vi.fn(), onRevoked: vi.fn(), onStatus: vi.fn() });

describe('Twitch EventSub-WebSocket', () => {
  it('legt nach dem Willkommen die Abos an und reicht Nachrichten weiter', async () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const h = handlers();
    const s = new TwitchEventSocket(h);
    s.start();
    const ws = FakeSocket.all[0]!;
    expect(ws.url).toContain('keepalive_timeout_seconds=30');
    ws.emit('session_welcome', { session: { id: 'S1', keepalive_timeout_seconds: 30 } });
    await Promise.resolve();
    expect(h.onWelcome).toHaveBeenCalledWith('S1');
    ws.emit('notification', { subscription: { type: 'channel.chat.message' }, event: { message_id: 'm' } });
    expect(h.onNotification).toHaveBeenCalledWith('channel.chat.message', { message_id: 'm' });
    s.stop();
  });

  it('folgt „session_reconnect“ ohne neue Abos und schließt die alte Verbindung', async () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const h = handlers();
    const s = new TwitchEventSocket(h);
    s.start();
    const first = FakeSocket.all[0]!;
    first.emit('session_welcome', { session: { id: 'S1' } });
    first.emit('session_reconnect', { session: { reconnect_url: 'wss://neu' } });
    const second = FakeSocket.all[1]!;
    expect(second.url).toBe('wss://neu');
    second.emit('session_welcome', { session: { id: 'S1' } });
    expect(first.closed).toBe(true);
    expect(h.onWelcome).toHaveBeenCalledTimes(1);
    s.stop();
  });

  it('verbindet neu, wenn kein Keepalive mehr kommt', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    const h = handlers();
    const s = new TwitchEventSocket(h);
    s.start();
    FakeSocket.all[0]!.emit('session_welcome', { session: { id: 'S1', keepalive_timeout_seconds: 10 } });
    await vi.advanceTimersByTimeAsync(21_000);
    expect(FakeSocket.all[0]!.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(FakeSocket.all).toHaveLength(2);
    s.stop();
  });

  it('meldet Fehler beim Abo und gibt auf', async () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const h = handlers();
    h.onWelcome.mockRejectedValueOnce(new Error('kein channel:bot'));
    const s = new TwitchEventSocket(h);
    s.start();
    FakeSocket.all[0]!.emit('session_welcome', { session: { id: 'S1' } });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.onStatus).toHaveBeenLastCalledWith('error', 'kein channel:bot');
    expect(FakeSocket.all[0]!.closed).toBe(true);
  });
});
