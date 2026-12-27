"use client";
import { useTranslations } from "next-intl";
import { CalendarRange } from "lucide-react";

export const displayDate = (iso: string) => iso.split("-").reverse().join("/");
export function parseDate(value: string) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  return match ? match[3] + "-" + match[2] + "-" + match[1] : "";
}

export function DateField({
  id,
  label,
  value,
  onChange,
  min,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
}) {
  const t = useTranslations("transactions");
  return (
    <div className="grid gap-1">
      <label htmlFor={id}>{label}</label>
      <div className="flex items-center gap-2 rounded-lg border bg-background px-2" dir="ltr">
        <input
          type="text"
          id={id}
          inputMode="numeric"
          placeholder="DD/MM/YYYY"
          maxLength={10}
          className="min-w-0 flex-1 bg-transparent py-2 tabular-nums"
          value={value}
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
            onChange(formatted);
          }}
        />
        <div className="relative grid size-11 place-items-center rounded-lg focus-within:ring-2">
          <CalendarRange aria-hidden className="size-5" />
          <input
            type="date"
            aria-label={t("period") + " " + label}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            min={min}
            value={parseDate(value)}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker?.();
              } catch {
                /* Native picker fallback. */
              }
            }}
            onChange={(e) => onChange(displayDate(e.target.value))}
          />
        </div>
      </div>
    </div>
  );
}
