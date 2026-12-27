"use client";
import { useState } from "react";
import { cardDisplayName } from "@/lib/card-display";
import { useTranslations } from "next-intl";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { fetchJSON, jsonBody } from "@/lib/api/core";
import { useActiveProfileId, useActiveWorkspaceId } from "@/lib/workspace-store";
import type { Integration } from "@/lib/types";
import type { connectionCards } from "@/server/db/queries/connection-cards";
import { RenameCard } from "@/components/transactions/card-filter";
import { Button } from "@/components/ui/button";

type Card = ReturnType<typeof connectionCards>[number];
const url = "/api/connection-cards";
const modes = ["active", "excluded", "paused"] as const;
type Source = Pick<Integration, "label" | "id" | "provider">;

export function ConnectionCards({ connections }: { connections: Source[] }) {
  const [open, setOpen] = useState(false);
  const t = useTranslations("transactions");
  const c = useTranslations("common");
  const ws = useActiveWorkspaceId(),
    profile = useActiveProfileId();
  const list = useQuery({
    queryKey: ["connection-cards", ws, profile],
    queryFn: () => fetchJSON<Card[]>(url, { cache: "no-store" }),
    enabled: open,
    retry: false,
  });
  return (
    <details className="rounded-2xl border p-4" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">{t("manageCards")}</summary>
      {open && (
        <div className="mt-3 space-y-4" key={JSON.stringify([ws, profile])}>
          {list.isError ? (
            <p role="alert">{t("cardsUnavailable")}</p>
          ) : list.isPending ? (
            <p>{c("loading")}</p>
          ) : !list.data.length ? (
            <p>{t("cardsEmpty")}</p>
          ) : (
            connections.map((source) => {
              const cards = list.data.filter(
                (card) => card.credentialId === source.id && card.provider === source.provider,
              );
              if (!cards.length) return null;
              return (
                <section key={source.id}>
                  <h4 className="font-semibold">
                    <bdi>{source.label || source.provider}</bdi>
                  </h4>
                  {cards.map((card) => (
                    <CardRow key={card.revision} card={card} />
                  ))}
                </section>
              );
            })
          )}
        </div>
      )}
    </details>
  );
}
function CardRow({ card }: { card: Card }) {
  const t = useTranslations("transactions"),
    c = useTranslations("common");
  const [mode, set] = useState(card.mode);
  const client = useQueryClient();
  const { id, credentialId, revision } = card;
  const save = useMutation({
    mutationFn: () => fetchJSON(url, jsonBody("PATCH", { id, credentialId, mode, revision })),
    onSuccess: () => {
      toast.success(c("saved"));
      void client.invalidateQueries();
    },
    onError: () => {
      toast.error(t("cardRefresh"));
      set(card.mode);
      void client.invalidateQueries({ queryKey: ["connection-cards"] });
    },
  });
  const label = [card.last4 ?? "#" + id, cardDisplayName(card) || card.ownerName]
    .filter(Boolean)
    .join(" · ");
  const impact = mode === "paused" || card.hidden === (mode === "excluded") ? 0 : card.affected;
  return (
    <div className="space-y-2 border-b py-3 last:border-0">
      <div className="flex flex-wrap items-center gap-2">
        <bdi className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{label}</bdi>
        <RenameCard card={card} label={label} />
        <select
          className="min-h-11 max-w-full rounded-xl border bg-card px-2"
          aria-label={label}
          disabled={save.isPending}
          value={mode}
          onChange={(e) => set(e.target.value as Card["mode"])}
        >
          {modes.map((m) => (
            <option key={m} value={m}>
              {t(`${m}Card`)}
            </option>
          ))}
        </select>
      </div>
      {mode !== card.mode && (
        <div className="space-y-2 rounded-xl bg-muted p-3 text-sm">
          <p>{t(`${mode}Hint`)}</p>
          <p>{t("cardImpact", { count: impact })}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={save.isPending} onClick={() => save.mutate()}>
              {t("confirmCard")}
            </Button>
            <Button variant="outline" disabled={save.isPending} onClick={() => set(card.mode)}>
              {c("cancel")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
