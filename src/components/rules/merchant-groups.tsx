"use client";

import { selectionPlan, type Selection } from "@/lib/merchant-selection";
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

type Preview = ReturnType<typeof merchantPreview>;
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
function GroupList() {
  const t = useTranslations("rules");
  const cat = useTranslations("categoriesSeeded");
  const cache = useQueryClient();
  const [data, setData] = useState<Preview>();
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(15);
  const [selected, select] = useState<Group>();
  const [category, setCategory] = useState("");
  const [remember, setRemember] = useState(true);
  const [choice, change] = useState(defaults);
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
  const plan = selected && selectionPlan(all, selected, choice);
  const accounts = [...new Map(plan?.matches.map((g) => [g.sourceId, g.label])).entries()];
  function edit(delta: Partial<Selection>) {
    change((c) => ({ ...c, ...delta }));
    setDuplicate(false);
  }
  function choose(group?: Group) {
    select(group);
    setCategory("");
    setRemember(true);
    setDuplicate(false);
    change({ ...defaults, version: data?.version ?? "", sources: group ? [group.sourceId] : [] });
  }
  async function refresh(action?: "apply" | "undo", forget?: string) {
    if (busy) return;
    setBusy(true);
    setError(false);
    setNotice("");
    try {
      if (forget) {
        await fetchJSON(url, jsonBody("POST", { forget }));
        setNotice(t("groupForgot"));
      } else if (action === "apply" && selected && category) {
        const result = await fetchJSON<{ token: string; count: number }>(
          url,
          jsonBody("POST", {
            revision: selected.revision,
            category: Number(category),
            remember,
            selection: choice,
          }),
        );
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
      setData(undefined);
      choose();
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingCard title={t("groupTitle")} description={t("groupHint")}>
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
        <div role="status" className="text-sm">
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
                  <bdi>{g.description}</bdi> · <bdi>{g.label ?? t("groupAll")}</bdi> ·{" "}
                  {t(modes[g.mode])} · {t(g.kind)} ·{" "}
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
              const open = selected && list.includes(selected);
              const target = data.categories.find((c) => String(c.id) === category);
              return (
                <li key={g.revision} className="min-w-0 py-2">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-xl p-2 text-start hover:bg-hover"
                    aria-expanded={open}
                    disabled={busy}
                    onClick={() => choose(open ? undefined : g)}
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
                  {open && plan && (
                    <fieldset
                      disabled={busy}
                      className="grid min-w-0 gap-3 rounded-xl bg-muted p-3 text-sm"
                    >
                      <label className="grid min-w-0 gap-1">
                        {t("groupAnchor")}
                        <select
                          className={selectStyle}
                          value={selected.revision}
                          onChange={(e) => {
                            const next = list.find((r) => r.revision === e.target.value)!;
                            select(next);
                            edit({ sources: [next.sourceId], text: "" });
                          }}
                        >
                          {list.map((r) => (
                            <option key={r.revision} value={r.revision}>
                              {r.label} · {r.description}
                            </option>
                          ))}
                        </select>
                      </label>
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
                          onChange={(e) =>
                            edit({ text: e.target.value, sources: [selected.sourceId] })
                          }
                        />
                      )}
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
                          .filter((c) => c.kind === g.kind)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {translateCategoryName(c.name, cat)}
                            </option>
                          ))}
                      </select>
                      {(["past", "automatic", "remember"] as const).map((k) => (
                        <label key={k} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            className="size-5 shrink-0"
                            checked={k === "remember" ? remember : choice[k]}
                            onChange={(e) => {
                              if (k === "remember") {
                                setRemember(e.target.checked);
                                setDuplicate(false);
                              } else edit({ [k]: e.target.checked });
                            }}
                          />
                          {t(
                            k === "past"
                              ? "groupPast"
                              : k === "automatic"
                                ? "groupAuto"
                                : "groupRemember",
                          )}
                        </label>
                      ))}
                      <div aria-live="polite" className="grid min-w-0 gap-1 rounded-xl bg-card p-3">
                        <strong>{t("groupPreview", { count: plan.count })}</strong>
                        {!plan.valid && <p>{t("groupInvalid")}</p>}
                        {plan.protectedCount > 0 && (
                          <p>{t("groupProtected", { count: plan.protectedCount })}</p>
                        )}
                        <ul className="max-h-40 overflow-auto">
                          {plan.selected
                            .filter((r) => plan.eligible(r) > 0)
                            .map((r) => (
                              <li key={r.revision} className="break-words py-1">
                                <bdi>{r.label}</bdi> · <bdi>{r.description}</bdi> ×{" "}
                                {plan.eligible(r)}
                              </li>
                            ))}
                        </ul>
                        {target && plan.count > 0 && (
                          <p>
                            {t("groupConfirm", {
                              count: plan.count,
                              category: translateCategoryName(target.name, cat),
                            })}
                          </p>
                        )}
                        {plan.count === 0 && remember && <p>{t("groupFuture")}</p>}
                        {duplicate && <p role="alert">{t("groupConflict")}</p>}
                      </div>
                      <Button
                        disabled={
                          busy || !target || !plan.valid || (!plan.count && !remember) || duplicate
                        }
                        onClick={() => refresh("apply")}
                      >
                        {t(plan.count ? "groupApply" : "groupSave")}
                      </Button>
                    </fieldset>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {matches.length > limit && (
          <Button variant="outline" onClick={() => setLimit(limit + 15)}>
            {t("groupMore")}
          </Button>
        )}
      </div>
    </SettingCard>
  );
}
