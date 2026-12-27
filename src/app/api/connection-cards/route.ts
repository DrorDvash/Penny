import { z } from "zod";
import { NextResponse } from "next/server";
import { ApiError, handle } from "@/server/lib/api-error";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { accessEnabled, currentUser } from "@/server/lib/user-access";
import { changeCardMode, connectionCards } from "@/server/db/queries/connection-cards";
import { getDb } from "@/server/db";
import { readBody } from "@/server/lib/import/request";

function scope(request: Request) {
  const ws = getWorkspaceIdFromRequest(request);
  if (accessEnabled() && !currentUser(request)?.isAdmin)
    throw new ApiError("Forbidden", 403, "forbidden");
  return ws;
}
export const GET = handle("connection-cards", async (request: Request) =>
  NextResponse.json(connectionCards(scope(request)), {
    headers: { "Cache-Control": "private, no-store" },
  }),
);
const body = z
  .object({
    id: z.number().int().positive().safe(),
    credentialId: z.number().int().positive().safe(),
    mode: z.enum(["active", "excluded", "paused"]),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const PATCH = handle("connection-cards", async (request: Request) => {
  const parsed = body.safeParse(await readBody(request));
  if (!parsed.success) throw new ApiError("Invalid choice", 400, "bad_input");
  return getDb()
    .transaction(() => {
      changeCardMode(scope(request), parsed.data);
      return NextResponse.json({ ok: true });
    })
    .immediate();
});
