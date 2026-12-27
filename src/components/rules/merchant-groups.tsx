"use client";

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

function GroupList() {
  const t = useTranslations("rules");
  const cat = useTranslations("categoriesSeeded");
  const cache = useQueryClient();
  const [data, setData] = useState<Preview>();
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(15);
  const [selected, select] = useState<Group>();
  const [category, setCategory] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [history, setHistory] = useState<{ token: string; label: string }[]>([]);
  const [notice, setNotice] = useState("");
  const last = history.at(-1);
  const matches =
    data?.groups.filter((g) =>
      [g.label, g.description].some((text) =>
        text.toLowerCase().includes(search.trim().toLowerCase()),
      ),
    ) ?? [];

  function choose(group?: Group) {
    select(group);
    setCategory("");
    setRemember(false);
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
          jsonBody("POST", { revision: selected.revision, category: Number(category), remember }),
        );
        setHistory((h) => [...h, { token: result.token, label: selected.description }]);
        setNotice(t("groupDone", { count: result.count }));
      } else if (action === "undo" && last) {
        await fetchJSON(url, jsonBody("POST", { token: last.token }));
        setHistory((h) => h.slice(0, -1));
        setNotice(t("groupUndone"));
      }
      if (action) void cache.invalidateQueries();
      choose();
      setData(await fetchJSON<Preview>(url, { cache: "no-store" }));
    } catch {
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
                  <bdi>{g.description}</bdi> · <bdi>{g.label}</bdi> · {t(g.kind)} ·{" "}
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
            {matches.slice(0, limit).map((g) => {
              const open = selected === g;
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
                        <bdi>{g.label}</bdi> · {t(g.kind)}
                      </span>
                    </span>
                    <span className="rounded-full bg-selection px-3 py-1 text-sm font-bold tabular-nums">
                      {g.count}
                    </span>
                  </button>
                  {open && (
                    <div className="grid min-w-0 gap-3 rounded-xl bg-muted p-3 text-sm">
                      <p>
                        {t("groupDates", { count: g.count })} ·{" "}
                        <bdi dir="ltr">
                          {g.first}
                          {g.last !== g.first ? " – " + g.last : ""}
                        </bdi>
                      </p>
                      <select
                        value={category}
                        aria-label={t("setCategory")}
                        disabled={busy}
                        onChange={(e) => setCategory(e.target.value)}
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
                      {g.canRemember && (
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            className="size-5 shrink-0"
                            checked={remember}
                            disabled={busy}
                            onChange={(e) => setRemember(e.target.checked)}
                          />
                          {t("groupRemember")}
                        </label>
                      )}
                      {target && (
                        <p>
                          {t("groupConfirm", {
                            count: g.count,
                            category: translateCategoryName(target.name, cat),
                          })}
                        </p>
                      )}
                      <Button disabled={busy || !target} onClick={() => refresh("apply")}>
                        {t("groupApply")}
                      </Button>
                    </div>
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
