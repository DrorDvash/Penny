"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarRange } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { validSpan, type Dates, type Period } from "@/lib/transaction-period";
export const displayDate = (iso: string) => iso.split("-").reverse().join("/");
function parseDate(value: string) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  return match ? match[3] + "-" + match[2] + "-" + match[1] : "";
}
export function PeriodPicker({
  period,
  dates,
  change,
}: {
  period: Period;
  dates: Dates;
  change: (period: Period, dates?: Dates) => void;
}) {
  const t = useTranslations("transactions");
  const [draft, setDraft] = useState<Dates>();
  const iso = draft && { from: parseDate(draft.from), to: parseDate(draft.to) };
  return (
    <>
      <label className="inline-flex min-h-11 items-center gap-1 rounded-full border border-interactive px-3 text-sm">
        <CalendarRange aria-hidden className="size-4" />
        <select
          className="h-10 max-w-48 bg-background"
          value={period === "custom" ? "edit" : period}
          aria-label={t("period")}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "custom")
              setDraft({ from: displayDate(dates.from), to: displayDate(dates.to) });
            else change(v as Period);
          }}
        >
          {period === "custom" && (
            <option value="edit" disabled>
              {displayDate(dates.from)} – {displayDate(dates.to)}
            </option>
          )}
          <option value="1">{t("oneMonth")}</option>
          {["3", "6", "12"].map((n) => (
            <option key={n} value={n}>
              {t("monthsRange", { n })}
            </option>
          ))}
          <option value="all">{t("fullHistory")}</option>
          <option value="custom">{t("customPeriod")}</option>
        </select>
      </label>
      {draft && iso && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) setDraft(undefined);
          }}
        >
          <DialogContent>
            <DialogTitle>{t("customPeriod")}</DialogTitle>
            {(["from", "to"] as const).map((k) => (
              <div className="grid gap-1" key={k}>
                <label htmlFor={"period-" + k}>{t(k === "from" ? "periodFrom" : "periodTo")}</label>
                <div
                  className="flex items-center gap-2 rounded-lg border bg-background px-2"
                  dir="ltr"
                >
                  <input
                    type="text"
                    id={"period-" + k}
                    inputMode="numeric"
                    placeholder="DD/MM/YYYY"
                    maxLength={10}
                    className="min-w-0 flex-1 bg-transparent py-2 tabular-nums"
                    value={draft[k]}
                    onChange={(e) => {
                      const value = e.target.value;
                      // Leave existing separators in place while editing a single segment.
                      // Rebuilding the whole date here moves the caret into the year.
                      const formatted = value.includes("/")
                        ? value.replace(/[^0-9/]/g, "")
                        : value
                            .replace(/[^0-9]/g, "")
                            .slice(0, 8)
                            .replace(/^(\d{2})(\d{2})(\d{4})$/, "$1/$2/$3");
                      setDraft({ ...draft, [k]: formatted });
                    }}
                  />
                  <div className="relative grid size-11 place-items-center rounded-lg focus-within:ring-2">
                    <CalendarRange aria-hidden className="size-5" />
                    <input
                      type="date"
                      aria-label={t("period") + " " + t(k === "from" ? "periodFrom" : "periodTo")}
                      className="absolute inset-0 size-full cursor-pointer opacity-0"
                      value={iso?.[k] ?? ""}
                      onClick={(e) => {
                        try {
                          e.currentTarget.showPicker?.();
                        } catch {
                          /* Native picker fallback. */
                        }
                      }}
                      onChange={(e) => setDraft({ ...draft, [k]: displayDate(e.target.value) })}
                    />
                  </div>
                </div>
              </div>
            ))}
            {!validSpan(iso) && <p role="alert">{t("badPeriod")}</p>}
            <Button
              disabled={!validSpan(iso)}
              onClick={() => {
                change("custom", iso);
                setDraft(undefined);
              }}
            >
              {t("showPeriod")}
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
