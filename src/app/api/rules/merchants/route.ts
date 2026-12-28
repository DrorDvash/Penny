import { costPreview, listCostRules, forgetCostRule } from "@/server/db/queries/cost-memory";
import { z } from "zod";
import { NextResponse } from "next/server";
import { ApiError, handle } from "@/server/lib/api-error";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { accessEnabled, currentUser } from "@/server/lib/user-access";
import {
  applyMerchantGroup,
  forgetGroup,
  merchantPreview,
  undoMerchantGroup,
} from "@/server/db/queries/merchant-groups";
import { getDb } from "@/server/db";
import { readBody } from "@/server/lib/import/request";

const command = z.union([
  z
    .object({
      revision: z.string().regex(/^[a-f0-9]{64}$/),
      category: z.number().int().positive().safe(),
      remember: z.boolean(),
      selection: z
        .object({
          matchMemo: z.boolean().optional(),
          matchAmount: z.boolean().optional(),
          transactionId: z.number().int().positive().safe().optional(),
          version: z.string().regex(/^[a-f0-9]{64}$/),
          mode: z.enum(["merchant", "exact", "contains"]),
          scope: z.enum(["all", "selected", "current"]),
          sources: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(500),
          text: z.string().max(120),
          past: z.boolean(),
          automatic: z.boolean(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z.object({ forgetCost: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ forget: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ token: z.string().regex(/^merchant-[a-f0-9-]{36}$/) }).strict(),
]);

function scope(request: Request) {
  const ws = getWorkspaceIdFromRequest(request);
  const actor = accessEnabled() ? currentUser(request) : null;
  if (accessEnabled() && !actor?.isAdmin) throw new ApiError("Forbidden", 403, "forbidden");
  return { ws, actor: actor?.id ?? 0 };
}

export const GET = handle("rules/merchants", async (request: Request) => {
  const { ws } = scope(request);
  const selected = new URL(request.url).searchParams.get("costFor");
  if (selected !== null) {
    if (!/^[1-9]\d*$/.test(selected) || !Number.isSafeInteger(Number(selected)))
      throw new ApiError("Invalid transaction", 400, "bad_input");
    return NextResponse.json(costPreview(ws, Number(selected)) ?? {}, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const raw = new URL(request.url).searchParams.get("transactionId");
  if (raw !== null && (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))))
    throw new ApiError("Invalid transaction", 400, "bad_input");
  return NextResponse.json(
    {
      ...merchantPreview(ws, raw === null ? undefined : Number(raw)),
      ...(raw === null ? { costRules: listCostRules(ws) } : {}),
    },
    {
      headers: { "Cache-Control": "private, no-store" },
    },
  );
});
export const POST = handle("rules/merchants", async (request: Request) => {
  const parsed = command.safeParse(await readBody(request));
  if (!parsed.success) throw new ApiError("Invalid selection", 400, "bad_json");
  const body = parsed.data;
  return getDb()
    .transaction(() => {
      const { ws, actor } = scope(request);
      return NextResponse.json(
        "forgetCost" in body
          ? forgetCostRule(ws, body.forgetCost)
          : "forget" in body
            ? forgetGroup(ws, body.forget)
            : "token" in body
              ? undoMerchantGroup(ws, actor, body.token)
              : applyMerchantGroup(
                  ws,
                  actor,
                  body.revision,
                  body.category,
                  body.remember,
                  body.selection,
                ),
      );
    })
    .immediate();
});
