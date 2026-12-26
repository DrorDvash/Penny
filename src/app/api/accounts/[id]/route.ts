import { saveCardNickname } from "@/server/db/queries/transaction-cards";

import { handle } from "@/server/lib/api-error";
import { NextResponse } from "next/server";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { getAccount, updateAccountOwnership } from "@/server/db/queries/accounts";
import { finiteNumber, safePositiveInt } from "@/server/lib/api-input";

export const dynamic = "force-dynamic";

const ORIGINS = ["self", "joint", "gift", "inherited", "other"] as const;

/** Only the household metadata on an account; balances and identity come from the sync. */
export const PATCH = handle(
  "accounts/[id]",
  async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
    const id = safePositiveInt((await params).id);
    if (id == null) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
    const workspaceId = getWorkspaceIdFromRequest(request);
    if (Object.hasOwn(body, "nickname")) {
      const { nickname, previousNickname } = body;
      if (
        Object.keys(body).length !== 2 ||
        typeof nickname !== "string" ||
        typeof previousNickname !== "string" ||
        nickname.length > 40 ||
        /[\p{Cc}\p{Cf}]/u.test(nickname) ||
        nickname.replace(/[^\p{Nd}]/gu, "").length >= 12
      )
        return NextResponse.json({ error: "Invalid card nickname" }, { status: 400 });
      saveCardNickname(request, workspaceId, id, nickname.trim(), previousNickname);
      return NextResponse.json({ success: true });
    }
    const current = getAccount(workspaceId, id);
    if (!current) return NextResponse.json({ error: "not found" }, { status: 404 });
    const share =
      body.ownershipSharePct === undefined
        ? current.ownershipSharePct
        : finiteNumber(body.ownershipSharePct);
    if (share == null || share < 0 || share > 100) {
      return NextResponse.json({ error: "ownership share must be 0-100" }, { status: 400 });
    }
    const origin =
      body.origin === undefined
        ? current.origin
        : ORIGINS.includes(body.origin as (typeof ORIGINS)[number])
          ? (body.origin as (typeof ORIGINS)[number])
          : null;
    if (!origin) return NextResponse.json({ error: "invalid origin" }, { status: 400 });
    updateAccountOwnership(workspaceId, id, share, origin);
    return NextResponse.json(getAccount(workspaceId, id));
  },
);
