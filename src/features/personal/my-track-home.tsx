"use client";

import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useEffect, useState } from "react";
import { ModuleTile } from "@/components/catalog/module-tile";
import { Trash2 } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { currentSemester } from "@/features/catalog/labels";
import { routes } from "@/features/catalog/routes";
import { useCatalog } from "@/features/catalog/use-catalog";
import { format, pick, plural } from "@/i18n/format";
import { useI18n } from "@/i18n/i18n-provider";
import { useStoredValue } from "@/lib/storage";
import { FavoriteButton } from "./favorite-button";
import { isOddSemesterTime, myTrack } from "./stores";

/** Home block: the student's modules for the current semester. Nothing until a track is saved (Settings or a year page). */
export function MyTrackHome() {
  const { locale, messages } = useI18n();
  const t = messages.myTrack;
  const saved = useStoredValue(myTrack);
  const { catalog, failed } = useCatalog(saved !== null);
  const [semesterChoice, setSemesterChoice] = useState<string | null>(null);

  // Keep <html data-my-track> in step when the track is set or cleared during the visit (see myTrackScript).
  useEffect(() => {
    document.documentElement.toggleAttribute("data-my-track", saved !== null);
  }, [saved]);

  const card = "flex flex-col gap-4 row-surface rounded-2xl p-5";
  if (!saved) return null;
  if (failed) return <section className={card}><p className="text-sm text-danger">{t.error}</p></section>;
  // Reserve the final height while the catalog loads (no layout shift): picker card, or the modules grid.
  if (!catalog) {
    return (
      <section aria-busy="true" className={`${card} min-h-[34rem] md:min-h-[26rem]`}>
        <p className="text-sm text-fg-muted">{t.loading}</p>
      </section>
    );
  }

  const track = saved ? catalog.tracks.find((tr) => tr.id === saved.track) : undefined;
  const year = track?.y.find((y) => y.id === saved?.year);

  if (!track || !year) return null;

  const label = `${year.id.toUpperCase()} ${track.c}`;
  const defaultSemester = currentSemester(year.s, isOddSemesterTime())?.id;
  const semester = year.s.find((s) => s.id === (semesterChoice ?? defaultSemester)) ?? year.s[0];
  const counts = new Map<string, number>();
  for (const r of catalog.resources) if (r.t.startsWith("module:")) counts.set(r.t.slice(7), (counts.get(r.t.slice(7)) ?? 0) + 1);

  return (
    <section aria-labelledby="my-track-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 id="my-track-title" className="section-title">{format(t.yours, { track: label })}</h2>
          <p className="text-sm text-fg-muted">
            {`${plural(locale, messages.catalog.modules, semester?.m.length ?? 0)} · ${plural(locale, messages.catalog.drives, (semester?.m ?? []).reduce((sum, id) => sum + (counts.get(id) ?? 0), 0))}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {year.s.length > 1 && (
            <ToggleGroup
              aria-label={t.year}
              value={semester ? [semester.id] : []}
              onValueChange={(v) => v[0] && setSemesterChoice(v[0])}
              className="segmented"
            >
              {year.s.map((s) => (
                <Toggle key={s.id} value={s.id}>
                  {s.id.toUpperCase()}
                </Toggle>
              ))}
            </ToggleGroup>
          )}
          <ButtonLink size="sm" variant="ghost" href={`/${locale}/settings/`}>{t.change}</ButtonLink>
          <Button size="sm" variant="ghost" aria-label={t.remove} title={t.remove} onClick={() => myTrack.write(null)} className="px-3">
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-5 md:grid-cols-3 xl:grid-cols-4">
        {semester?.m.map((id) => {
          const mod = catalog.modules[id];
          if (!mod) return null;
          const count = counts.get(id) ?? 0;
          return (
            <li key={id}>
              <ModuleTile
                href={routes.module(locale, mod.f, id)}
                id={id}
                code={mod.c}
                name={pick(mod.n, locale)}
                meta={`${label} · ${semester.id.toUpperCase()}`}
                count={count} countLabel={plural(locale, messages.resource.count, count)}
                empty={count === 0}
                action={<FavoriteButton kind="modules" id={id} label={mod.c} />}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
