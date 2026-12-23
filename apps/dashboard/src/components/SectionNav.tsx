'use client';

import { useEffect, useState } from 'react';

type Item = { id: string; title: string };

const slug = (t: string, i: number) =>
  `bereich-${t
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || i}`;

/**
 * Sprungleiste für lange Einstellungs-Seiten (0.88.0, „Dashboard aufräumen“, Wunsch Philip):
 * sammelt die Bereiche der Seite, springt per Klick hin, zeigt den aktuellen Bereich und klappt alles auf/zu.
 * Erst ab 4 sichtbaren Bereichen, sonst bleibt die Seite wie sie ist.
 */
export function SectionNav() {
  const [items, setItems] = useState<Item[]>([]);
  const [current, setCurrent] = useState('');
  const [allOpen, setAllOpen] = useState(true);

  useEffect(() => {
    const collect = () => {
      const sections = [...document.querySelectorAll<HTMLDetailsElement>('details[data-section]')].filter((el) => el.offsetParent !== null);
      const next = sections.map((el, i) => {
        if (!el.id) el.id = slug(el.dataset.section ?? '', i);
        return { id: el.id, title: el.dataset.section ?? '' };
      });
      setItems((prev) => (prev.length === next.length && prev.every((p, i) => p.id === next[i]!.id) ? prev : next));
    };
    collect();
    const mo = new MutationObserver(collect);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    if (items.length < 4) return;
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setCurrent(top.target.id);
      },
      { rootMargin: '-90px 0px -60% 0px' },
    );
    for (const it of items) {
      const el = document.getElementById(it.id);
      if (el) io.observe(el);
    }
    // Ganz oben ist noch kein Bereich „aktuell“
    const onScroll = () => window.scrollY < 120 && setCurrent('');
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, [items]);

  if (items.length < 4) return null;

  const jump = (id: string) => {
    const el = document.getElementById(id) as HTMLDetailsElement | null;
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setCurrent(id);
  };
  const toggleAll = () => {
    const open = !allOpen;
    for (const el of document.querySelectorAll<HTMLDetailsElement>('details[data-section]')) el.open = open;
    setAllOpen(open);
  };

  return (
    <nav aria-label="Bereiche dieser Seite" className="sticky top-0 z-20 -mx-1 mb-5 flex items-center gap-2 border-b border-ink-800 bg-ink-950/85 px-1 py-2.5 backdrop-blur">
      <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-fog-500">Springe zu</span>
      <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            onClick={() => jump(it.id)}
            aria-current={current === it.id ? 'true' : undefined}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs transition ${current === it.id ? 'border-coral-500/60 bg-coral-500/15 text-coral-400' : 'border-ink-700 text-fog-500 hover:border-ink-600 hover:text-fog-100'}`}
          >
            {it.title}
          </button>
        ))}
      </div>
      <button type="button" onClick={toggleAll} className="shrink-0 rounded-lg border border-ink-700 px-2.5 py-1 text-xs text-fog-500 hover:border-ink-600 hover:text-fog-100">
        {allOpen ? '▴ Alle zuklappen' : '▾ Alle aufklappen'}
      </button>
    </nav>
  );
}
