import { accessEnabled, currentUser } from "@/server/lib/user-access";
import { rememberCost } from "@/server/db/queries/cost-memory";
import { viewerHiddenRows } from "@/server/lib/account-privacy";
import { handle } from "@/server/lib/api-error";
import { positiveIdString } from "@/server/lib/api-input";
import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { getAppSettings } from "@/server/db/queries/settings";
import { withIdempotency } from "@/server/lib/http/idempotency";
import { writeAudit } from "@/server/audit/audit";
import { z } from "zod";
import { readValidatedJson } from "@/server/lib/http/schemas";
import { EditError } from "@/server/db/queries/transaction-edits";
import {
  createManualTransaction,
  deleteManualTransaction,
  updateTransactionFields,
} from "@/server/db/queries/manual-transactions";

// A JSON number only: a numeric string used to be coerced by moneySchema, but the manual-entry
// contract requires rejecting it. Every other field is validated by createManualTransaction.
const manualBodySchema = z.object({ amount: z.number().optional() }).passthrough();
const memberIds = (ws: number) => getAppSettings(ws).household.members.map((m) => m.id);
const idParam = (request: Request) => {
  const id = positiveIdString(new URL(request.url).searchParams.get("id"));
  if (id == null) throw new EditError("id is required");
  return id;
};
function run(fn: () => unknown) {
  try {
    return NextResponse.json(fn());
  } catch (error) {
    if (error instanceof EditError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/** Adds a manual expense or income. */
export const POST = handle("transactions/manual", async (request: Request) => {
  const ws = getWorkspaceIdFromRequest(request);
  return withIdempotency(request, ws, async () => {
    const body = await readValidatedJson(request, manualBodySchema);
    return run(() => {
      const id = createManualTransaction(getDb(), ws, body, memberIds(ws));
      writeAudit({
        workspaceId: ws,
        actor: "local",
        action: "transaction.create",
        entityType: "transactions",
        entityId: id,
        after: body,
      });
      return { id };
    });
  });
});

/** Edits ?id=: all fields of a manual row; display fields only for a bank row. */
export const PATCH = handle("transactions/manual", async (request: Request) => {
  const ws = getWorkspaceIdFromRequest(request);
  return withIdempotency(request, ws, async () => {
    const body = await readValidatedJson(request, manualBodySchema);
    return run(() => {
      const id = idParam(request);
      const db = getDb();
      db.transaction(() => {
        if (body.costRule !== undefined) {
          if (accessEnabled() && !currentUser(request)?.isAdmin)
            throw new EditError("Forbidden", 403);
          if (body.description !== undefined || !body.costTypeOverride)
            throw new EditError("Choose an expense type without renaming the merchant");
        }
        updateTransactionFields(db, ws, id, body, memberIds(ws), viewerHiddenRows(request, ws));
        if (body.costRule !== undefined)
          rememberCost(
            ws,
            id,
            body.costTypeOverride as import("@/lib/types").CostType,
            body.costRule,
          );
      }).immediate();
      writeAudit({
        workspaceId: ws,
        actor: "local",
        action: "transaction.update",
        entityType: "transactions",
        entityId: id,
        after: body,
      });
      return { success: true };
    });
  });
});

/** Deletes manual ?id=; returns the row so the client can offer undo (re-POST it). */
export const DELETE = handle("transactions/manual", async (request: Request) => {
  const ws = getWorkspaceIdFromRequest(request);
  return withIdempotency(request, ws, async () =>
    run(() => {
      const deleted = deleteManualTransaction(getDb(), ws, idParam(request));
      writeAudit({
        workspaceId: ws,
        actor: "local",
        action: "transaction.delete",
        entityType: "transactions",
        entityId: idParam(request),
        before: deleted,
      });
      return { deleted };
    }),
  );
});
