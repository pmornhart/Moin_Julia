import { SectionNav } from '@/components/SectionNav';

/** Wird bei jedem Seitenwechsel neu eingehängt → jede Seite gleitet sanft herein; lange Seiten bekommen eine Sprungleiste. */
export default function GuildTemplate({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SectionNav />
      <div className="enter">{children}</div>
    </>
  );
}
