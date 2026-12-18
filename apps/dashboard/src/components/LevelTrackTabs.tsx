import Link from 'next/link';
import { LEVEL_TRACKS, LEVEL_TRACK_ICONS, LEVEL_TRACK_LABELS, type LevelTrack } from '@moin/shared';

/** Umschalter Gesamt / Chat / Voice für die Bestenliste (0.81.0) */
export function LevelTrackTabs({ active, href }: { active: LevelTrack; href: (track: LevelTrack) => string }) {
  return (
    <nav className="mb-4 flex flex-wrap gap-2" aria-label="Level-Art">
      {LEVEL_TRACKS.map((t) => (
        <Link key={t} href={href(t)} aria-current={t === active ? 'page' : undefined} className={t === active ? 'btn-primary px-3 py-1.5 text-sm' : 'btn-ghost px-3 py-1.5 text-sm'}>
          {LEVEL_TRACK_ICONS[t]} {LEVEL_TRACK_LABELS[t]}
        </Link>
      ))}
    </nav>
  );
}

export function parseTrack(raw: unknown): LevelTrack {
  return raw === 'text' || raw === 'voice' ? raw : 'total';
}

export const TRACK_FIELD = { total: 'xp', text: 'textXp', voice: 'voiceXp' } as const;
