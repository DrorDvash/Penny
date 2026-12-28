"use client";

import { selectionPlan, type Selection } from "@/lib/merchant-selection";
import { ChevronDown, SlidersHorizontal, Store } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SettingCard } from "@/components/settings/section-shell";
import { translateCategoryName } from "@/lib/i18n-data";
import { fetchJSON, jsonBody } from "@/lib/api/core";
import { useActiveWorkspaceId, useActiveProfileId } from "@/lib/workspace-store";
import type { merchantPreview } from "@/server/db/queries/merchant-groups";

import type { listCostRules } from "@/server/db/queries/cost-memory";
import { formatMoney } from "@/lib/money";
import { useLocale } from "next-intl";
type Preview = ReturnType<typeof merchantPreview> & {
  costRules?: ReturnType<typeof listCostRules>;
};
type Group = Preview["groups"][number];
const url = "/api/rules/merchants";

export function MerchantGroups() {
  const ws = useActiveWorkspaceId();
  const profile = useActiveProfileId();
  return <GroupList key={JSON.stringify([ws, profile])} />;
}

const defaults: Selection = {
  version: "",
  scope: "all",
  mode: "merchant",
  sources: [],
  text: "",
  past: true,
  automatic: false,
};
const modes = {
  merchant: "groupVariants",
  exact: "groupExact",
  contains: "groupContains",
} as const;
const selectStyle = "min-h-11 w-full min-w-0 rounded-xl border border-interactive bg-card px-3";
export type MerchantEntry = {
  preview: Preview;
  anchor: Group;
  categoryId: number;
  transactionId: number;
};
export async function merchantEntry(
  transactionId: number,
  categoryId: number,
): Promise<MerchantEntry | null> {
  try {
    const preview = await fetchJSON<Preview>(url + "?transactionId=" + transactionId, {
      cache: "no-store",
    });
    const anchor = [...preview.groups, ...preview.others].find((g) => g.picked);
    if (anchor && preview.categories.some((c) => c.id === categoryId && c.kind === anchor.kind))
      return { preview, anchor, categoryId, transactionId };
    return null;
  } catch (e) {
    if (e && typeof e === "object" && "status" in e && (e.status === 404 || e.status === 403))
      return null;
    throw e;
  }
}
export async function undoFromTransaction(token: string) {
  await fetchJSON(url, jsonBody("POST", { token }));
}
type Inline = {
  entry: MerchantEntry;
  close: () => void;
  saved: (token: string) => void;
  failed: () => void;
};
export function GroupList({ inline }: { inline?: Inline } = {}) {
  const t = useTranslations("rules");
  const costText = useTranslations("settings.categoryDetail");
  const locale = useLocale();
  const cat = useTranslations("categoriesSeeded");
  const cache = useQueryClient();
  const [data, setData] = useState<Preview | undefined>(inline?.entry.preview);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(15);
  const [selected, select] = useState<Group | undefined>(inline?.entry.anchor);
  const [category, setCategory] = useState(inline ? String(inline.entry.categoryId) : "");
  const [remember, setRemember] = useState(!inline?.entry.anchor.sensitive);
  const [choice, change] = useState<Selection>(
    inline
      ? {
          ...defaults,
          past: false,
          transactionId: inline.entry.transactionId,
          version: inline.entry.preview.version,
          sources: [inline.entry.anchor.sourceId],
        }
      : defaults,
  );
  const [showAll, toggleAll] = useState(false);
  const [duplicate, setDuplicate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [history, setHistory] = useState<{ token: string; label: string }[]>([]);
  const [notice, setNotice] = useState("");
  const last = history.at(-1);
  const all = data ? [...data.groups, ...data.others] : [];
  const grouped = new Map<string, Group[]>();
  for (const g of all) {
    const key = g.kind + g.identity;
    const list = grouped.get(key) ?? [];
    list.push(g);
    grouped.set(key, list);
  }
  const term = search.trim().toLowerCase();
  const matches = [...grouped.values()]
    .map((list) => {
      const group = list.find(
        (g) => g.description.toLowerCase().includes(term) || g.label.toLowerCase().includes(term),
      );
      return { group, list, total: list.reduce((n, g) => n + g.count, 0) };
    })
    .filter(({ group, total }) => group && (total || showAll))
    .sort((a, b) => b.total - a.total);
  const singleOnly = selected?.sensitive && !choice.matchMemo && !choice.matchAmount;
  const plan = selected && selectionPlan(all, selected, choice);
  const accounts = [...new Map(plan?.matches.map((g) => [g.sourceId, g.label])).entries()];
  const variants = selected ? (grouped.get(selected.kind + selected.identity) ?? []) : [];
  const target = data?.categories.find((c) => String(c.id) === category);
  const affected =
    plan?.matches.filter(
      (row) => row.picked || (plan.selected.includes(row) && plan.eligible(row) > 0),
    ) ?? [];
  const pastCount = selected && plan ? plan.selected.reduce((sum, g) => sum + g.count, 0) : 0;
  const scopeLabels = accounts.filter(([id]) => plan?.accounts?.has(id)).map(([, label]) => label);
  function edit(delta: Partial<Selection>) {
    change((c) => ({ ...c, ...delta }));
    setDuplicate(false);
  }
  function choose(group?: Group) {
    select(group);
    setCategory("");
    setRemember(!group?.sensitive);
    setDuplicate(false);
    change({ ...defaults, version: data?.version ?? "", sources: group ? [group.sourceId] : [] });
  }
  async function refresh(action?: "apply" | "undo" | "single", forget?: string, cost = false) {
    if (busy) return;
    setBusy(true);
    setError(false);
    setNotice("");
    try {
      if (forget) {
        await fetchJSON(url, jsonBody("POST", cost ? { forgetCost: forget } : { forget }));
        setNotice(t("groupForgot"));
      } else if ((action === "apply" || action === "single") && selected && category) {
        const result = await fetchJSON<{ token: string; count: number }>(
          url,
          jsonBody("POST", {
            revision: selected.revision,
            category: Number(category),
            remember: action === "single" ? false : remember,
            selection:
              action === "single"
                ? {
                    ...defaults,
                    past: false,
                    version: choice.version,
                    transactionId: choice.transactionId,
                  }
                : choice,
          }),
        );
        if (inline) {
          inline.saved(result.token);
          void cache.invalidateQueries();
          return;
        }
        setHistory((h) => [...h, { token: result.token, label: selected.description }]);
        setNotice(result.count ? t("groupDone", { count: result.count }) : t("groupSaved"));
      } else if (action === "undo" && last) {
        await fetchJSON(url, jsonBody("POST", { token: last.token }));
        setHistory((h) => h.slice(0, -1));
        setNotice(t("groupUndone"));
      }
      if (action) void cache.invalidateQueries();
      choose();
      setData(await fetchJSON<Preview>(url, { cache: "no-store" }));
    } catch (e) {
      if (e && typeof e === "object" && "code" in e && e.code === "saved_choice") {
        setDuplicate(true);
        return;
      }
      if (inline) {
        inline.failed();
        return;
      }
      setData(undefined);
      choose();
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const editor = data && selected && plan && (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (inline) inline.close();
          else choose();
        }
      }}
    >
      <DialogContent className="gap-3 sm:max-w-sm">
        <div className="flex min-w-0 items-center gap-3 pe-8">
          <span
            aria-hidden="true"
            className="grid size-10 shrink-0 place-items-center rounded-full bg-selection text-accent-c"
          >
            <Store className="size-5" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="break-words text-lg font-semibold leading-tight">
              <bdi>{selected.description}</bdi>
            </DialogTitle>
            <span className="text-sm text-muted-foreground">{t(selected.kind)}</span>
          </div>
        </div>
        <fieldset disabled={busy} className="grid min-w-0 gap-2">
          <select
            value={category}
            aria-label={t("setCategory")}
            disabled={busy}
            onChange={(e) => {
              setCategory(e.target.value);
              setDuplicate(false);
            }}
            className="min-h-11 w-full min-w-0 rounded-xl border border-interactive bg-card px-3"
          >
            <option value="">{t("setCategory")}</option>
            {data.categories
              .filter((c) => c.kind === selected.kind)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {translateCategoryName(c.name, cat)}
                </option>
              ))}
          </select>

          {inline && (
            <>
              {singleOnly && <p className="text-sm">{t("bankChoice")}</p>}
              {(["matchMemo", "matchAmount"] as const).map((field) => {
                const key = field === "matchMemo" ? "sameMemo" : "sameAmount";
                if (!selected[key]) return null;
                return (
                  <label key={field} className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0"
                      checked={choice[field] ?? false}
                      onChange={(e) => {
                        const next = { ...choice, [field]: e.target.checked };
                        if (selected.sensitive && !next.matchMemo && !next.matchAmount) {
                          setRemember(false);
                          next.past = false;
                          next.automatic = false;
                        }
                        edit(next);
                      }}
                    />
                    {t(key)}
                  </label>
                );
              })}
            </>
          )}
          {inline && !singleOnly && pastCount > 0 && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2">
              <input
                className="size-5 shrink-0"
                type="checkbox"
                checked={choice.past}
                onChange={(e) => edit({ past: e.target.checked })}
              />
              {t("groupAlso", { count: pastCount })}
            </label>
          )}
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              disabled={!!singleOnly}
              checked={remember}
              onChange={(e) => {
                setRemember(e.target.checked);
                setDuplicate(false);
              }}
            />
            {t("groupRemember")}
          </label>
          <details className="group/options min-w-0 border-t border-border">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 [&::-webkit-details-marker]:hidden">
              <SlidersHorizontal className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 break-words">
                {choice.scope === "all"
                  ? t("groupAll")
                  : scopeLabels.length
                    ? scopeLabels.map((label, i) => (
                        <span key={i}>
                          {i > 0 && " · "}
                          <bdi>{label}</bdi>
                        </span>
                      ))
                    : t("groupSelected")}
              </span>
              <span className="font-medium text-accent-c">{t("groupChange")}</span>
              <ChevronDown
                aria-hidden="true"
                className="size-4 shrink-0 group-open/options:rotate-180"
              />
            </summary>
            <div className="grid min-w-0 gap-3 pb-3 pt-1">
              <label className="grid min-w-0 gap-1">
                {t("groupScope")}
                <select
                  className={selectStyle}
                  value={choice.scope}
                  onChange={(e) => edit({ scope: e.target.value as Selection["scope"] })}
                >
                  <option value="all">{t("groupAll")}</option>
                  <option value="selected">{t("groupSelected")}</option>
                  <option value="current">
                    {t("groupCurrent")} · {selected.label}
                  </option>
                </select>
              </label>
              {choice.scope === "selected" && (
                <div className="grid gap-2">
                  {accounts.map(([id, label]) => (
                    <label key={id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-5 shrink-0"
                        disabled={!!inline && id === selected.sourceId}
                        checked={choice.sources.includes(id)}
                        onChange={(e) =>
                          edit({
                            sources: e.target.checked
                              ? [...choice.sources, id]
                              : choice.sources.filter((x) => x !== id),
                          })
                        }
                      />
                      <bdi>{label}</bdi>
                    </label>
                  ))}
                </div>
              )}
              <label className="grid min-w-0 gap-1">
                {t("groupMatch")}
                <select
                  className={selectStyle}
                  value={choice.mode}
                  onChange={(e) =>
                    edit({
                      mode: e.target.value as Selection["mode"],
                      sources: [selected.sourceId],
                    })
                  }
                >
                  {(["merchant", "exact", "contains"] as const).map((m) => (
                    <option key={m} value={m}>
                      {t(modes[m])}
                    </option>
                  ))}
                </select>
              </label>
              {choice.mode === "contains" && (
                <Input
                  maxLength={120}
                  aria-label={t("groupText")}
                  placeholder={t("groupText")}
                  value={choice.text}
                  onChange={(e) => edit({ text: e.target.value, sources: [selected.sourceId] })}
                />
              )}

              {!inline &&
                variants.length > 1 &&
                (choice.scope === "current" || choice.mode !== "merchant") && (
                  <label className="grid min-w-0 gap-1">
                    {t("groupAnchor")}
                    <select
                      className={selectStyle}
                      value={selected.revision}
                      onChange={(e) => {
                        const next = variants.find((r) => r.revision === e.target.value)!;
                        select(next);
                        edit({ sources: [next.sourceId], text: "" });
                      }}
                    >
                      {variants.map((r) => (
                        <option key={r.revision} value={r.revision}>
                          {r.label} · {r.description}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              {(["past", "automatic"] as const)
                .filter((k) => !inline || k !== "past")
                .map((k) => (
                  <label key={k} className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0"
                      checked={choice[k]}
                      onChange={(e) => edit({ [k]: e.target.checked })}
                    />
                    {t(k === "past" ? "groupPast" : "groupAuto")}
                  </label>
                ))}
            </div>
          </details>
          {plan.count > 0 && (
            <details className="group/preview min-w-0 border-t border-border">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-muted-foreground [&::-webkit-details-marker]:hidden">
                {t("groupPreview", { count: new Set(affected.map((g) => g.sourceId)).size })}
                <ChevronDown
                  aria-hidden="true"
                  className="size-4 shrink-0 group-open/preview:rotate-180"
                />
              </summary>
              <ul className="max-h-40 overflow-auto rounded-xl bg-muted px-3">
                {affected.map((row) => (
                  <li key={row.revision} className="flex items-center gap-3 py-2">
                    <div className="min-w-0 flex-1 break-words">
                      <bdi className="block font-medium">{row.label}</bdi>
                      <bdi className="block text-xs text-muted-foreground">{row.description}</bdi>
                    </div>
                    <bdi className="shrink-0 font-semibold tabular-nums" dir="ltr">
                      ×{" "}
                      {(plan.selected.includes(row) ? plan.eligible(row) : 0) +
                        (row.picked ? 1 : 0)}
                    </bdi>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div aria-live="polite" className="grid gap-1 break-words text-sm empty:hidden">
            {choice.mode !== "merchant" && (
              <p>
                {t(modes[choice.mode])} ·{" "}
                <bdi>{choice.mode === "exact" ? selected.description : choice.text}</bdi>
              </p>
            )}
            {choice.automatic && <p className="font-semibold">{t("groupReplace")}</p>}
            {!plan.valid ? (
              <p>{t("groupInvalid")}</p>
            ) : (
              plan.count === 0 && !remember && <p>{t("groupNothing")}</p>
            )}
            {plan.protectedCount > 0 && (
              <p>{t("groupProtected", { count: plan.protectedCount })}</p>
            )}
            {duplicate && <p role="alert">{t("groupConflict")}</p>}
          </div>
          <Button
            className="mt-1 w-full"
            aria-live="polite"
            disabled={
              busy ||
              (singleOnly && (choice.automatic || choice.past || remember)) ||
              !target ||
              !plan.valid ||
              (!plan.count && !remember) ||
              duplicate
            }
            onClick={() => refresh("apply")}
          >
            {plan.count || !remember ? t("groupApply", { count: plan.count }) : t("groupSave")}
          </Button>
          {inline && (remember || plan.count > 1 || !plan.valid) && (
            <Button variant="ghost" disabled={busy || !target} onClick={() => refresh("single")}>
              {t("groupOnly")}
            </Button>
          )}
        </fieldset>
      </DialogContent>
    </Dialog>
  );
  if (inline) return editor;
  return (
    <SettingCard title={t("groupTitle")} description={data ? undefined : t("groupHint")}>
      <div className="grid min-w-0 gap-3" aria-busy={busy}>
        <div className="flex flex-wrap items-center gap-2">
          {data && (
            <Input
              type="search"
              className="min-w-0 flex-1 basis-44"
              aria-label={t("groupSearch")}
              placeholder={t("groupSearch")}
              value={search}
              disabled={busy}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(15);
                choose();
              }}
            />
          )}
          <Button disabled={busy} variant="outline" onClick={() => refresh()}>
            {t(data ? "groupRefresh" : "groupOpen")}
          </Button>
        </div>
        {data && (
          <label className="flex items-center gap-2 text-sm">
            <input
              className="size-5"
              type="checkbox"
              checked={showAll}
              disabled={busy}
              onChange={(e) => {
                toggleAll(e.target.checked);
                choose();
              }}
            />
            {t("groupShowAll")}
          </label>
        )}
        {error && <p role="alert">{t("groupError")}</p>}
        <div role="status" className="text-sm empty:hidden">
          {notice}
        </div>
        {last && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted p-3 text-sm">
            <bdi className="break-all">{last.label}</bdi>
            <Button variant="secondary" disabled={busy} onClick={() => refresh("undo")}>
              {t("groupUndo")}
            </Button>
          </div>
        )}
        {!!data?.costRules?.length && (
          <details className="min-w-0 rounded-xl border border-border p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {costText("costLearned")} ({data.costRules.length})
            </summary>
            {data.costRules.map((rule) => {
              const [currency, minor] = rule.amount?.split(":") ?? [];
              return (
                <div
                  key={rule.revision}
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2"
                >
                  <div>
                    <bdi>{rule.description}</bdi> · {costText(`costType_${rule.cost}`)} ·{" "}
                    <bdi>{rule.label ?? t("groupAll")}</bdi>
                    {minor && (
                      <bdi data-money>
                        {" "}
                        ·{" "}
                        {formatMoney(Math.abs(Number(minor)) / 100, {
                          currency,
                          locale,
                          digits: 2,
                        })}
                      </bdi>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => refresh(undefined, rule.revision, true)}
                  >
                    {t("groupForget")}
                  </Button>
                </div>
              );
            })}
          </details>
        )}
        {data && data.learned.length > 0 && (
          <details className="min-w-0 rounded-xl border border-border p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {t("groupLearned")} ({data.learned.length})
            </summary>
            {data.learned.map((g) => (
              <div
                key={g.revision}
                className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2"
              >
                <div className="min-w-0 break-all">
                  <bdi>{g.description || t("unmatchedRule")}</bdi>{" "}
                  {g.description && <bdi> · {g.label ?? t("groupAll")}</bdi>}
                  {g.matchMemo && " · " + t("sameMemo")}
                  {g.matchAmount && " · " + t("sameAmount")} · {t(modes[g.mode])} · {t(g.kind)} ·{" "}
                  {translateCategoryName(
                    data.categories.find((c) => c.id === g.category)?.name ?? "",
                    cat,
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => refresh(undefined, g.revision)}
                >
                  {t("groupForget")}
                </Button>
              </div>
            ))}
          </details>
        )}
        {data && !busy && !matches.length && <p>{t("groupEmpty")}</p>}
        {data && (
          <ul className="min-w-0 divide-y divide-border">
            {matches.slice(0, limit).map(({ group: g, list, total }) => {
              if (!g) return null;
              return (
                <li key={g.revision} className="min-w-0 py-2">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-xl p-2 text-start hover:bg-hover"
                    aria-haspopup="dialog"
                    disabled={busy}
                    onClick={() => choose(g)}
                  >
                    <span className="min-w-0">
                      <bdi className="block break-words font-medium">{g.description}</bdi>
                      <span className="text-xs text-muted-foreground">
                        {t(g.kind)} · {t("groupDates", { count: total })}
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full bg-selection px-3 py-1 text-sm font-bold tabular-nums">
                      {t("groupAccounts", { count: new Set(list.map((r) => r.sourceId)).size })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {editor}
        {matches.length > limit && (
          <Button variant="outline" onClick={() => setLimit(limit + 15)}>
            {t("groupMore")}
          </Button>
        )}
      </div>
    </SettingCard>
  );
}
