import type { AutoChannelKey } from '@moin/shared';
import type { ChannelOption } from '@/lib/discord';
import { CreateChannelButton } from './CreateChannelButton';

const TYPE_PREFIX: Record<number, string> = { 0: '#', 4: '📁', 5: '📢', 2: '🔊', 13: '🎙️', 15: '🗂️' };

/** Kanal-Auswahl, gruppiert nach Discord-Kategorien. */
export function ChannelSelect({
  id,
  name,
  channels,
  defaultValue,
  emptyLabel,
  types = [0, 5],
  className = '',
  label,
  create,
}: {
  id: string;
  name: string;
  channels: ChannelOption[];
  defaultValue: string | null;
  emptyLabel: string;
  types?: number[];
  className?: string;
  /** Name für Screenreader, wenn kein sichtbares <label> drumherum steht */
  label?: string;
  /** „✨ Erstellen“-Knopf daneben: legt den Kanal nach dieser Vorlage an (0.83.0) */
  create?: { guildId: string; preset: AutoChannelKey; autoStart?: boolean };
}) {
  const visible = channels.filter((c) => types.includes(c.type));
  const groups = new Map<string, ChannelOption[]>();
  for (const channel of visible) {
    const key = channel.group ?? 'Ohne Kategorie';
    groups.set(key, [...(groups.get(key) ?? []), channel]);
  }
  const known = defaultValue === null || visible.some((c) => c.id === defaultValue);

  const select = (
    <select id={id} name={name} defaultValue={defaultValue ?? ''} aria-label={label} className={`input ${className}`}>
      <option value="">{emptyLabel}</option>
      {!known && <option value={defaultValue}>Unbekannter Kanal ({defaultValue})</option>}
      {[...groups].map(([group, list]) => (
        <optgroup key={group} label={group}>
          {list.map((c) => (
            <option key={c.id} value={c.id}>
              {TYPE_PREFIX[c.type] ?? '#'} {c.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
  if (!create) return select;
  return (
    <span className="flex flex-wrap items-center gap-2">
      {select}
      <CreateChannelButton guildId={create.guildId} preset={create.preset} selectId={id} label={label ?? emptyLabel} autoStart={create.autoStart} />
    </span>
  );
}
