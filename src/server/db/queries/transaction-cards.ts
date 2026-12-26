import "server-only";
import type { TransactionCard } from "@/lib/types";
import { ApiError } from "@/server/lib/api-error";
import { viewerHiddenRows } from "@/server/lib/account-privacy";
import { getDb } from "@/server/db";
import { accessEnabled, currentUser, membership } from "@/server/lib/user-access";
import { memberIdForUser } from "./account-shares";
import { setWorkspaceSetting } from "./settings";

// Keep display names out of account labels and aliases used by import matching.
const prefix = "transaction_card_name:";

export function visibleCards(request: Request, workspaceId: number, hidden: string[]) {
  const enabled = accessEnabled();
  const user = enabled ? currentUser(request) : null;
  const unrestricted = !enabled || user?.isAdmin === true;
  const member = user && !unrestricted ? memberIdForUser(user.id, workspaceId) : null;
  const canEditCards = unrestricted || (!!user && membership(user, workspaceId) === "editor");
  const rows = getDb()
    .prepare(
      `
    SELECT a.id, a.provider, a.currency, a.number, coalesce(n.value, '') AS nickname
    FROM accounts a
    LEFT JOIN workspace_settings n ON n.workspace_id=a.workspace_id AND n.key=? || a.id
    LEFT JOIN account_shares s ON s.workspace_id=a.workspace_id AND s.account_id=a.id
    WHERE a.workspace_id=? AND a.kind='card'
      AND (? OR coalesce(s.visibility, 'shared')='shared' OR s.owner_member_id=?)
      AND EXISTS (SELECT 1 FROM transactions t
        WHERE t.workspace_id=a.workspace_id AND t.account_id=a.id AND t.deleted_at IS NULL)
    ORDER BY a.provider, a.id`,
    )
    .all(prefix, workspaceId, Number(unrestricted), member) as (Omit<TransactionCard, "last4"> & {
    number: string;
  })[];
  const cards = rows
    .filter((row) => !hidden.includes(row.number))
    .map(({ number, ...card }) => ({
      ...card,
      last4: number.trim().match(/[0-9]{4}$/)?.[0] ?? null,
    }));
  return { cards, canEditCards };
}

// Lock before reading the share and old name so a concurrent edit cannot silently win.
export function saveCardNickname(
  request: Request,
  workspaceId: number,
  id: number,
  nickname: string,
  previousNickname: string,
) {
  getDb()
    .transaction(() => {
      const { cards, canEditCards } = visibleCards(
        request,
        workspaceId,
        viewerHiddenRows(request, workspaceId),
      );
      if (!canEditCards) throw new ApiError("Forbidden", 403, "forbidden");
      const card = cards.find((c) => c.id === id);
      if (!card) throw new ApiError("Card not found", 404, "not_found");
      if (card.nickname !== previousNickname) throw new ApiError("Card changed", 409, "conflict");
      setWorkspaceSetting(workspaceId, prefix + id, nickname);
    })
    .immediate();
}
