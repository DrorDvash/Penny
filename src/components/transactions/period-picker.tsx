"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarRange } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { validSpan, type Dates, type Period } from "@/lib/transaction-period";
import { displayDate, parseDate, DateField } from "@/components/ui/date-field";
export { displayDate };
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
              <DateField
                key={k}
                id={"period-" + k}
                label={t(k === "from" ? "periodFrom" : "periodTo")}
                value={draft[k]}
                onChange={(value) => setDraft({ ...draft, [k]: value })}
              />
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
