"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarRange } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { validSpan, type Dates, type Period } from "@/lib/transaction-period";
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
            if (v === "custom") setDraft(dates);
            else change(v as Period);
          }}
        >
          {period === "custom" && (
            <option value="edit" disabled>
              {dates.from} – {dates.to}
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
      {draft && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) setDraft(undefined);
          }}
        >
          <DialogContent>
            <DialogTitle>{t("customPeriod")}</DialogTitle>
            {(["from", "to"] as const).map((k) => (
              <label className="grid gap-1" key={k}>
                {t(k === "from" ? "periodFrom" : "periodTo")}
                <input
                  type="date"
                  className="min-w-0 rounded-lg border bg-background p-2"
                  value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                />
              </label>
            ))}
            {!validSpan(draft) && <p role="alert">{t("badPeriod")}</p>}
            <Button
              disabled={!validSpan(draft)}
              onClick={() => {
                change("custom", draft);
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
