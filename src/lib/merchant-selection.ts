// Shared by the review form and the server, which recomputes against the current grants.
export type MatchMode = "merchant" | "exact" | "contains";
export type Selection = {
  transactionId?: number;
  version: string;
  scope: "all" | "selected" | "current";
  sources: string[];
  mode: MatchMode;
  text: string;
  past: boolean;
  automatic: boolean;
};

export function literal(s: string) {
  return s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function priority(local: boolean, mode: MatchMode, text = "") {
  return (
    (local ? 1000 : 0) + (mode === "exact" ? 500 : mode === "merchant" ? 400 : literal(text).length)
  );
}

type Candidate = {
  picked?: boolean;
  description: string;
  kind: string;
  sourceId: string;
  identity: string;
  rank: number;
  count: number;
  automatic: number;
};

export function selectionPlan<T extends Candidate>(groups: T[], anchor: T, opts: Selection) {
  const text = literal(opts.text);
  const valid =
    opts.mode !== "contains" ||
    (text.length <= 120 &&
      /[\p{L}\p{N}]/u.test(text) &&
      literal(anchor.description).includes(text));
  const accounts =
    opts.scope === "all"
      ? null
      : new Set(opts.scope === "current" ? [anchor.sourceId] : opts.sources);
  const matches = groups.filter(
    (g) =>
      g.kind === anchor.kind &&
      (opts.mode === "exact"
        ? g.description === anchor.description
        : opts.mode === "merchant"
          ? g.identity === anchor.identity
          : valid && literal(g.description).includes(text)),
  );
  const target = priority(accounts !== null, opts.mode, text);
  const inScope = matches.filter((g) => !accounts || accounts.has(g.sourceId));
  const selected = inScope.filter((g) => g.rank <= target);
  const eligible = (g: T) => (opts.past ? g.count : 0) + (opts.automatic ? g.automatic : 0);
  const historical = selected.reduce((n, g) => n + eligible(g), 0);
  const count = historical + (anchor.picked ? 1 : 0);
  return {
    valid:
      valid &&
      (!anchor.picked || inScope.includes(anchor)) &&
      (!accounts ||
        (accounts.size > 0 && [...accounts].every((a) => inScope.some((g) => g.sourceId === a)))),
    matches,
    selected,
    accounts,
    eligible,
    count,
    protectedCount: inScope.reduce((n, g) => n + eligible(g), 0) - historical,
  };
}
