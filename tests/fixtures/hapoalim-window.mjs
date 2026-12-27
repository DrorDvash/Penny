// Offline composition test. Run with the worker's ts-resolve loader.
// Substitute only the page transport in an in-memory copy of the pinned package.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { registerHooks } from "node:module";
import { prepare } from "../../scripts/scrapers/hapoalim-window.mjs";
import { toScrapeResult } from "../../src/server/scrapers/result.ts";

mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-01T00:00:00Z") });
const entry = import.meta.resolve("@sergienko4/israeli-bank-scrapers");
const source = readFileSync(new URL(entry), "utf8");
assert.throws(() => prepare(source + " "), /Re-review/);
const patched = prepare(source);
assert.equal(prepare(patched) === patched, true);
const hooks = registerHooks({
  load(url, ctx, next) {
    if (url !== entry) return next(url, ctx);
    const transport = "return (cursor) => runPageFetch(a, cursor);";
    assert.equal(patched.split(transport).length, 2);
    return {
      shortCircuit: true,
      format: "module",
      source:
        patched.replace(
          transport,
          "return async (cursor) => extractAudited(a, a.fixture(a.shape.transactions.urlTag(a.acct, cursor, a.ctx)), cursor);",
        ) + "\nexport {fetchAccountTxns, makeEvidenceLedger, none, HAPOALIM_SHAPE};",
    };
  },
});
const { fetchAccountTxns, makeEvidenceLedger, none, HAPOALIM_SHAPE } = await import(entry);
hooks.deregister();

function row(eventDate, id = eventDate) {
  return { eventDate, amount: -12, description: "fixture", referenceNumber: id };
}
async function walk(
  rows,
  { probe = true, cap = 150, start = "2026-05-10T09:00:00Z", change = (items) => items } = {},
) {
  process.env.PENNY_HAPOALIM_BOUNDARY = probe ? "1" : "0";
  const asks = [];
  const startDate = new Date(start);
  const result = await fetchAccountTxns({
    shape: HAPOALIM_SHAPE,
    acct: { composite: "fixture" },
    ledger: makeEvidenceLedger(),
    ctx: { companyId: "hapoalim", options: { startDate }, windowEnd: none() },
    fixture(url) {
      const params = new URL(url).searchParams;
      const from = params.get("retrievalStartDate"),
        until = params.get("retrievalEndDate");
      asks.push([from, until]);
      assert.ok(asks.length <= 8);
      const page = rows.filter((t) => t.eventDate >= from && t.eventDate <= until).slice(0, cap);
      return { transactions: change(page, asks.length), numItemsPerPage: cap };
    },
  });
  assert.equal(startDate.getTime(), Date.parse(start));
  assert.ok(result.value);
  const account = { accountNumber: "fixture", ...result.value };
  const mapped = toScrapeResult({ success: true, accounts: [account] });
  return { asks, account, mapped };
}
const sample = [row("20260514"), row("20260511"), row("20260508")];
function accept(result, ids) {
  assert.equal(result.mapped.success, true);
  assert.deepEqual(
    result.mapped.accounts[0].transactions.map((t) => t.identifier).sort(),
    ids.sort(),
  );
}
function reject(result, caveat) {
  assert.equal(result.mapped.success, false);
  assert.deepEqual(result.mapped.accounts, []);
  if (caveat) assert.ok(result.account.observedCaveats.includes(caveat), caveat);
}
const old = await walk(sample, { probe: false });
reject(old);
assert.equal(old.account.windowCoverage.reason, "boundDidNotMove");
assert.deepEqual(
  old.asks.map((q) => q[0]),
  ["20260510", "20260510"],
);
const quiet = await walk(sample);
assert.deepEqual(quiet.asks[1], ["20260426", "20260511"]);
assert.equal(quiet.asks.length, 2);
accept(quiet, ["20260511", "20260514"]);
console.log(
  "Quiet start reproduced. Same two requests, only the second expands. Two in-range rows, no older row.",
);
const exact = await walk([...sample.slice(0, 2), row("20260510")]);
accept(exact, ["20260510", "20260511", "20260514"]);
assert.equal(exact.asks.length, 1);
const empty = await walk([]);
assert.equal(empty.asks.length, 1);
accept(empty, []);
const limit = await walk([sample[0], row("20260426")]);
accept(limit, ["20260514"]);
const gap = await walk([sample[0], row("20260425")]);
reject(gap);
assert.equal(gap.asks.length, 2);
assert.equal(
  toScrapeResult({ success: true, accounts: [quiet.account, gap.account] }).success,
  false,
);
console.log(
  "Exact boundary, empty window, 14-day limit, absent evidence and all-account rejection passed.",
);
const spring = await walk([row("20260405"), row("20260320")], { start: "2026-04-02T21:30:00Z" });
assert.deepEqual(
  spring.asks.map((q) => q[0]),
  ["20260403", "20260320"],
);
accept(spring, ["20260405"]);
const fall = await walk([row("20261031"), row("20261015")], { start: "2026-10-28T22:15:00Z" });
assert.deepEqual(
  fall.asks.map((q) => q[0]),
  ["20261029", "20261015"],
);
accept(fall, ["20261031"]);
console.log("Both Jerusalem DST transitions use calendar days.");
const multi = await walk(
  [
    row("20260515"),
    row("20260514"),
    row("20260513"),
    row("20260511", "A"),
    row("20260511", "B"),
    row("20260508"),
  ],
  { cap: 3 },
);
accept(multi, ["20260515", "20260514", "20260513", "A", "B"]);
assert.ok(multi.asks.length >= 3);
const twins = await walk([sample[0], sample[1], sample[1], sample[2]]);
accept(twins, ["20260514", "20260511", "20260511"]);
console.log(
  "Overlapping pages preserve genuine identical purchases including repeated boundary rows.",
);
reject(await walk(sample, { change: (p, n) => (n === 2 ? p.slice(1) : p) }), "walkOrderViolated");
reject(
  await walk(sample, { change: (p, n) => (n === 2 ? [...p, row("20260512")] : p) }),
  "walkOrderViolated",
);
reject(
  await walk(sample, {
    change: (p, n) =>
      n === 2 ? [...p, { eventDate: "20260509", date: "20260514", amount: -2 }] : p,
  }),
  "walkOrderViolated",
);
reject(
  await walk(sample, {
    change: (p, n) =>
      n === 2 ? [...p, { eventDate: "20260509", date: "invalid", amount: -3 }] : p,
  }),
  "mappingRejectedRows",
);
reject(
  await walk([row("20260510", "A"), row("20260510", "B"), row("20260510", "C")], { cap: 2 }),
  "paginationStoppedEarly",
);
console.log(
  "Missing overlap, out-of-order page, conflicting date aliases, mapping loss and a saturated day fail closed.",
);

// The documented cap cuts a busy boundary day. Only the unseen copies may be added.
const busy = Array.from({ length: 151 }, (_, i) =>
  row(i < 145 ? "20260514" : "20260511", String(i + 1)),
);
const paged = await walk([...busy, sample[2]]);
accept(
  paged,
  busy.map((t) => t.referenceNumber),
);
assert.deepEqual(paged.asks, [
  ["20260510", "20261201"],
  ["20260510", "20260511"],
  ["20260426", "20260511"],
]);
console.log("150-row cap split a day across pages. Imported 151 in-range rows exactly once.");
mock.timers.reset();
