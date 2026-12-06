'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/**
 * Zwei Modi wie zwei Apps (Wunsch Philip 06.12.2026): Discord-Bot und Chatbot (Twitch/Kick).
 * Gleicher Login und Server, aber eigenes Menü. Welcher Modus gilt, ergibt sich aus der Adresse.
 */
export type AppModeId = 'discord' | 'chatbot';

const CHATBOT_SEGMENT = 'streamer';

export function modeOf(pathname: string, base: string): AppModeId {
  const chatbotRoot = `${base}/${CHATBOT_SEGMENT}`;
  return pathname === chatbotRoot || pathname.startsWith(`${chatbotRoot}/`) ? 'chatbot' : 'discord';
}

const MODES: readonly { id: AppModeId; label: string; icon: string; path: string }[] = [
  { id: 'discord', label: 'Discord', icon: '🤖', path: '' },
  { id: 'chatbot', label: 'Chatbot', icon: '🎮', path: `/${CHATBOT_SEGMENT}` },
];

/** Umschalter oben in der Seitenleiste */
export function ModeSwitch({ base }: { base: string }) {
  const current = modeOf(usePathname(), base);
  return (
    <div role="group" aria-label="Modus wechseln" className="mt-3 grid grid-cols-2 gap-1 rounded-2xl border border-ink-700 bg-ink-900/80 p-1">
      {MODES.map((m) => {
        const active = m.id === current;
        return (
          <Link
            key={m.id}
            href={`${base}${m.path}`}
            aria-current={active ? 'page' : undefined}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-sm font-semibold transition ${
              active ? 'bg-coral-500 text-ink-950 shadow' : 'text-fog-300 hover:bg-ink-850 hover:text-fog-100'
            }`}
          >
            <span aria-hidden>{m.icon}</span>
            {m.label}
          </Link>
        );
      })}
    </div>
  );
}

/** Zeigt den Inhalt nur im passenden Modus (das jeweils andere Menü verschwindet ganz) */
export function ModeArea({ base, mode, children }: { base: string; mode: AppModeId; children: React.ReactNode }) {
  return modeOf(usePathname(), base) === mode ? <>{children}</> : null;
}
