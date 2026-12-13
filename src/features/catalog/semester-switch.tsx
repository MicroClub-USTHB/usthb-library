"use client";

import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useState, useSyncExternalStore } from "react";
import { isOddSemesterTime } from "@/features/personal/stores";
import { useI18n } from "@/i18n/i18n-provider";
import { currentSemester } from "./labels";

const noop = () => () => {};

/**
 * S3 | S4 switch over the semester module grids, current semester first (UX audit: modules visible without scrolling).
 * Every grid is server-rendered; the switch only hides the others (CSS, only once JavaScript runs: see
 * themeScript). Without JavaScript every semester shows.
 */
export function SemesterSwitch({ semesters, children }: { semesters: { id: string; label: string; panel: React.ReactNode }[]; children?: React.ReactNode }) {
  const { messages } = useI18n();
  const current = useSyncExternalStore(noop, () => currentSemester(semesters, isOddSemesterTime())?.id, () => semesters[0]?.id);
  const [choice, setChoice] = useState<string | null>(null);
  const shown = choice ?? current ?? semesters[0]?.id;

  return (
    <div className="flex flex-col gap-4">
      {semesters.length > 1 && (
        <ToggleGroup value={shown ? [shown] : []} onValueChange={(v) => v[0] && setChoice(v[0])} aria-label={messages.catalog.semesters} className="segmented w-fit">
          {semesters.map((s) => (
            <Toggle key={s.id} value={s.id} aria-label={s.label}>
              {s.id.toUpperCase()}
            </Toggle>
          ))}
        </ToggleGroup>
      )}
      {semesters.map((s) => (
        <div key={s.id} data-semester-panel data-inactive={s.id !== shown ? "" : undefined}>
          {s.panel}
        </div>
      ))}
      {children}
    </div>
  );
}
