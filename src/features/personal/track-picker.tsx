"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { pick } from "@/i18n/format";
import { useI18n } from "@/i18n/i18n-provider";
import type { Catalog } from "@/lib/content/catalog";
import type { YearId } from "@/lib/content/schemas";
import { myTrack, type MyTrack } from "./stores";

const programs = ["licence", "ingenieur", "master"] as const;

/** Program → specialty → year, saved on the device. With no catalog yet it renders the same form, disabled, so nothing shifts once it loads. */
export function TrackPicker({ catalog, initial, onDone, onRemove }: { catalog: Catalog | null; initial: MyTrack | null; onDone: () => void; onRemove?: () => void }) {
  // Saving is the only action: the picker lives on the Settings page.
  const { locale, messages } = useI18n();
  const t = messages.myTrack;
  const initialTrack = initial ? catalog?.tracks.find((tr) => tr.id === initial.track) : undefined;
  const [program, setProgram] = useState<string>(initialTrack?.p ?? "licence");
  const [trackId, setTrackId] = useState(initial?.track ?? "");
  const [year, setYear] = useState<string>(initial?.year ?? "");

  const tracks = (catalog?.tracks ?? []).filter((tr) => tr.p === program && !tr.st);
  const track = tracks.find((tr) => tr.id === trackId);
  // Inherited years (e.g. the L1 common core shared by ACAD/ISIL) have a canonical
  // page on the source track, not on this one. Offering them here would save an
  // unsaved track/year pair (and a dead link from the sidebar).
  const years = (track?.y ?? []).filter((y) => !y.from);

  return (
    <form
      aria-busy={!catalog}
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!track || !years.some((y) => y.id === year)) return;
        myTrack.write({ faculty: track.f, track: track.id, year: year as YearId });
        onDone();
      }}
    >
      <div className="grid gap-3 md:grid-cols-3">
        <label className="flex flex-col gap-1.5 text-xs text-fg-muted">
          {t.program}
          <Select value={program} onChange={(e) => (setProgram(e.target.value), setTrackId(""), setYear(""))}>
            {programs.map((p) => (
              <option key={p} value={p}>{messages.programs[p]}</option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-fg-muted">
          {t.track}
          <Select value={trackId} required disabled={!catalog} onChange={(e) => (setTrackId(e.target.value), setYear(""))}>
            <option value="" disabled>{t.choose}</option>
            {tracks.map((tr) => (
              <option key={tr.id} value={tr.id}>{`${tr.c}: ${pick(tr.n, locale)}`}</option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-fg-muted">
          {t.year}
          <Select value={year} required disabled={!track} onChange={(e) => setYear(e.target.value)}>
            <option value="" disabled>{t.choose}</option>
            {years.map((y) => (
              <option key={y.id} value={y.id}>{y.id.toUpperCase()}</option>
            ))}
          </Select>
        </label>
      </div>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!catalog}>{t.save}</Button>
        {onRemove && (
          <Button variant="danger" onClick={onRemove}>
            <Trash2 aria-hidden />
            {t.remove}
          </Button>
        )}
      </div>
    </form>
  );
}
