// Temporary Docker-only adjustment to the pinned ESM entry used by Penny's isolated worker.
// Remove when upstream supports a bounded lookback for quiet first days.
// Never change the caller's startDate, the page cursor, the coverage verdict or the import filter.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const original = "c50c008956cab2e03a3be1c751731def41d47697187ca79bb25d61ca9f1aa361";
const expected = "bec0d719bc3f94ba5518f570897fc4f123fd9fa94c33cf629e2930ccbc055a4c";
const hash = (text) => createHash("sha256").update(text).digest("hex");

export function prepare(source) {
  if (hash(source) === expected) return source;
  if (hash(source) !== original) throw Error("Re-review Hapoalim connector before upgrading");
  const before = "retrievalStartDate=${startOf2(ctx)}";
  const after = "retrievalStartDate=${hapoalimQueryStart(ctx)}";
  const helpers = `
function hapoalimProbing(ctx) {
  return process.env.PENNY_HAPOALIM_BOUNDARY === "1" && ctx.windowEnd?.has === true;
}
function hapoalimQueryStart(ctx) {
  if (!hapoalimProbing(ctx)) return startOf2(ctx);
  return bankMomentOfInstant(ctx.options.startDate).subtract(14, "days").format(HAPOALIM_DATE_FMT);
}
`;
  // A backfill starts a new walk with cursor=false. Require this first page to
  // include the previous walk's oldest day, just like later inclusive pages.
  // The query cursor uses eventDate while the mapper accepts several date aliases.
  // An ambiguous boundary must not admit a pre-window row or prove a missing day.
  const guard = `
  if (hapoalimProbing(args.ctx)) {
    const start = startOf2(args.ctx);
    const earliest = hapoalimQueryStart(args.ctx);
    const invalid = rows.some((row) => {
      const event = String(row.eventDate);
      const mapped = rowDay(row).replaceAll("-", "");
      return !DATE_TOKEN.test(event) || event < earliest || !mapped ||
        (event < start) !== (mapped < start);
    });
    args.ledger?.noteWhen("walkOrderViolated", invalid);
  }`;
  const patched = source
    .replace(
      "const wasCapped = pageWasCapped(resp, rows.length);\n  checkWalkOrder(args, rows, wasCapped);",
      "const wasCapped = pageWasCapped(resp, rows.length);" +
        guard +
        "\n  checkWalkOrder(args, rows, wasCapped);",
    )
    .replace(
      "function txnsQuery(acct, endDate, ctx) {",
      helpers + "function txnsQuery(acct, endDate, ctx) {",
    )
    .replace(before, after)
    .replace(
      "const asked = args.cursor;\n  const result = assessWalkOrder(",
      "const asked = args.cursor === false && hapoalimProbing(args.ctx) ? endOf2(args.ctx) : args.cursor;\n  const result = assessWalkOrder(",
    );
  if (hash(patched) !== expected) throw Error("Unexpected patched scraper " + hash(patched));
  return patched;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const entry = import.meta.resolve("@sergienko4/israeli-bank-scrapers");
  const file = fileURLToPath(entry);
  if (!file.startsWith("/app/node_modules/") || !file.endsWith("/lib/index.mjs"))
    throw Error("Run only inside the Docker build");
  writeFileSync(file, prepare(readFileSync(file, "utf8")));
}
