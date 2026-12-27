import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getDb } from "@/server/db";
import { ApiError } from "@/server/lib/api-error";
import { readHousehold, setWorkspaceSetting } from "./settings";
import { resolveAccount } from "./accounts";

import { prefix } from "./card-exclusion";
type Mode = "active" | "excluded" | "paused";
type Policy = { mode: Mode; hidden: boolean };
function policy(value: string | null): Policy {
  if (!value) return { mode: "active", hidden: false };
  const p = JSON.parse(value);
  if (!["active", "paused", "excluded"].includes(p.mode) || typeof p.hidden !== "boolean")
    throw new ApiError("Invalid card policy", 409, "conflict");
  return p;
}
type Row = {
  id: number;
  credentialId: number;
  provider: string;
  last4: string | null;
  currency: string;
  nickname: string;
  owner: string | null;
  value: string | null;
  total: number;
  affected: number;
  stamp: number | null;
};

export function connectionCards(ws: number) {
  const members = readHousehold(ws).members;
  const rows = getDb()
    .prepare(
      `
 SELECT a.id,b.id AS credentialId,a.provider,a.currency,
 CASE WHEN substr(trim(a.number),-4) GLOB '[0-9][0-9][0-9][0-9]' THEN substr(trim(a.number),-4) END AS last4,
 coalesce(n.value,'') AS nickname,s.owner_member_id AS owner,w.value,
 count(t.id) AS total,count(CASE WHEN t.is_excluded IN (0,2) THEN 1 END) AS affected,max(t.id) AS stamp
 FROM accounts a
 JOIN bank_credentials b ON b.workspace_id=a.workspace_id AND b.provider=a.provider AND b.credential_visibility='shared'
 LEFT JOIN account_shares s ON s.workspace_id=a.workspace_id AND s.account_id=a.id
 LEFT JOIN workspace_settings w ON w.workspace_id=a.workspace_id AND w.key=? || b.id || ':' || a.id
 LEFT JOIN workspace_settings n ON n.workspace_id=a.workspace_id AND n.key='transaction_card_name:' || a.id
 LEFT JOIN transactions t ON t.workspace_id=a.workspace_id AND t.account_id=a.id AND t.credential_id=b.id
   AND t.provider=a.provider AND t.deleted_at IS NULL
 WHERE a.workspace_id=? AND a.kind='card' AND coalesce(s.visibility,'shared')='shared'
 GROUP BY b.id,a.id HAVING count(t.id)>0 OR w.value IS NOT NULL
 ORDER BY b.id,a.id`,
    )
    .all(prefix, ws) as Row[];
  return rows.map((row) => {
    const { value, owner, stamp, ...rest } = row;
    const { mode, hidden } = policy(value);
    return {
      ...rest,
      mode,
      hidden,
      ownerName: members.find((m) => m.id === owner)?.name ?? null,
      revision: createHash("sha256")
        .update(JSON.stringify([ws, rest, owner, stamp, value]))
        .digest("hex"),
    };
  });
}

// SQLite reporting views already require is_excluded=0. Reserve 2 for a reversible
// card exclusion. Existing merchant, manual and reconciliation exclusions stay 1.
function applyVisibility(ws: number, credential: number, id: number, hidden: boolean) {
  getDb()
    .prepare(
      `UPDATE transactions SET is_excluded=?,updated_at=datetime('now')
 WHERE workspace_id=? AND credential_id=? AND account_id=? AND is_excluded=?`,
    )
    .run(hidden ? 2 : 0, ws, credential, id, hidden ? 0 : 2);
}
export function changeCardMode(
  ws: number,
  body: { id: number; credentialId: number; revision: string; mode: Mode },
) {
  const { id, credentialId, mode } = body;
  const card = connectionCards(ws).find((c) => c.id === id && c.credentialId === credentialId);
  if (!card || card.revision !== body.revision)
    throw new ApiError("Refresh cards", 409, "conflict");
  const hidden = mode === "paused" ? card.hidden : mode === "excluded";
  setWorkspaceSetting(
    ws,
    prefix + credentialId + ":" + id,
    JSON.stringify({ mode, hidden, nonce: randomUUID() }),
  );
  applyVisibility(ws, credentialId, id, hidden);
}

// Resolve against the same account identity as the writer, never against display digits.
export function importCardPolicy(ws: number, provider: string, credential: number) {
  const rows = getDb()
    .prepare(
      `SELECT a.id,w.value FROM accounts a JOIN workspace_settings w
 ON w.workspace_id=a.workspace_id AND w.key=? || a.id
 WHERE a.workspace_id=? AND a.provider=? AND a.kind='card'`,
    )
    .all(prefix + credential + ":", ws, provider) as { id: number; value: string }[];
  const policies = new Map(rows.map((r) => [r.id, policy(r.value)]));
  const allowed = new Map<string, boolean>();
  return {
    include(number: string) {
      if (!policies.size) return true;
      if (!allowed.has(number)) {
        const match = resolveAccount(ws, {
          provider,
          number,
          label: number,
          kind: "card",
          create: false,
        });
        if (match?.ambiguous && match.candidates.some((c) => policies.has(c.id)))
          throw new ApiError("Ambiguous card", 409, "conflict");
        allowed.set(number, !match || policies.get(match.account.id)?.mode !== "paused");
      }
      return allowed.get(number)!;
    },
    apply() {
      for (const [id, p] of policies) if (p.hidden) applyVisibility(ws, credential, id, true);
    },
  };
}
