# Penny · Household changes | שינויים לניהול משק הבית

<div dir="rtl">

### מה השתנה?

- **תנועות** — חיפוש לפי סכום, טווחי תאריכים, סינון לפי מטבע, כרטיס ותגית, וסיכום של התוצאות או של השורות שנבחרו. סכומים במטבעות שונים מוצגים בנפרד.
- **כרטיסים וחיבורים** — כינוי וארבע ספרות אחרונות, כמה חיבורים לאותו מנפיק, התקדמות נפרדת לכל חיבור ואפשרות לציין שהבנק המשלם לא מחובר.
- **סיווג מקומי** — זוכרים סיווג לבית עסק, עם אפשרות להגביל לחשבון או לסכום. בהתאמת העברות אפשר להיעזר גם בהערה. החלה על העבר מצריכה בחירה מפורשת.
- **הוצאות קבועות ומשתנות** — סוג ההוצאה נפרד מהקטגוריה. אפשר לזכור חשבון חשמל כהוצאה קבועה גם כשהמחיר משתנה, או להתאים רק חיוב בסכום מסוים. אפשר להסתיר ולהחזיר סדרת חיובים שזוהתה בטעות.
- **תזרים** — אומדן להוצאות משתנות בחודש הנוכחי, תיקוני עיגול וחלוקת הוצאה והכרה בסימני מטבע בדוחות.
- **שימוש יומיומי** — קישור לכל הכלים, שיפור הניווט בעברית, טיפול בהצעת ההתקנה החוזרת במובייל ותיקון טעינת מרכז המס.

זהו ענף עבודה עצמאי. הקישורים בהמשך מאפשרים לבדוק כל שינוי בקוד מול נקודת הבסיס ולמצוא את הבדיקות המתאימות.

</div>

## Code review map

This is a fork integration snapshot for the SQLite runtime (`PENNY_V3=0`). The upstream release notes are separate. The comparison ends at the application commit, excluding this document.

- [Full application diff](https://github.com/DrorDvash/Penny/compare/55ed025eec6b838d31eaa0145501dfb44392e3ad...5ad936c80f58b5bef2e1add7ab3c79fb32900f1d) · 55 non-merge commits and 8 merges.
- [Changes since the previous branch snapshot](https://github.com/DrorDvash/Penny/compare/850d28d57a092a3112b252e22bf41c3c2727bdbd...5ad936c80f58b5bef2e1add7ab3c79fb32900f1d) · 19 application commits.
- For a local review, run `git diff 55ed025..5ad936c` and `git log --no-merges --reverse --oneline 55ed025..5ad936c`. Commit links below point to the integration history. Upstream PRs may use different hashes.

### Where to start

| Question | Code | Synthetic checks |
| --- | --- | --- |
| Can a bill stay fixed as its price changes? | [Expense rules](src/server/db/queries/cost-memory.ts) | [Merchant, source, amount, replay](tests/cost-memory.test.ts) |
| What does the current month estimate include? | [Flexible spending](src/lib/flexible-spending.ts) | [Estimate](tests/flexible-spending.test.ts) |
| Can a false positive be restored? | [Recurring review](src/lib/recurring-review.ts) | [Decisions](tests/recurring-actions.test.ts) |
| How do filters affect the totals? | [Transaction totals](src/lib/transaction-totals.ts) | [Amounts and currencies](tests/transaction-totals.test.ts) |
| Which ledger does Tax Center use? | [SQLite client tests](tests/tax-client-sqlite.test.ts) | [Tab behavior](tests/components/tax-center-view.test.tsx) |

An expense type does not schedule a payment. The rule applies to eligible new posted expenses from the day it was created. An explicit transaction choice wins. Source-specific rules take priority, then an exact billed amount and currency within the same scope. A rule depends on its original expense remaining eligible and shared.

The branch includes SQLite migrations [135](src/server/db/migrations/135_household_rounding.sql) and [136](src/server/db/migrations/136_expense_cost_override.sql). Use a disposable profile with synthetic data to review changes. An older application may not support a migrated database.

## 26 December · browser, accounts and navigation

| Integration commits | User-visible change |
| --- | --- |
| [`c4497d0`](https://github.com/DrorDvash/Penny/commit/c4497d040d81ac8cfc071cfe0b3c0bf0f5d848db) | Isolated scraper workers honor the configured Chromium launch policy. [#1159](https://github.com/Sergey-Bar/Penny/pull/1159) |
| [`2eae780`](https://github.com/DrorDvash/Penny/commit/2eae7800d6cb7567cf155d00ab07246c5bc7be02), [`536d5ce`](https://github.com/DrorDvash/Penny/commit/536d5ce95a0f0124e5d02dbe4f2954c4d95b33da) | Show one readable card label, nickname and last four digits. Filter by card. [#1160](https://github.com/Sergey-Bar/Penny/pull/1160) |
| [`57399cf`](https://github.com/DrorDvash/Penny/commit/57399cf68d85dc6d4c10dc4b5f39f9a0441668d2) | Explain the child allowance recipient and link to user access. [#1161](https://github.com/Sergey-Bar/Penny/pull/1161) |
| [`2e68baa`](https://github.com/DrorDvash/Penny/commit/2e68baaafc4b007b664441b8286dea48e570e9a6), [`3966907`](https://github.com/DrorDvash/Penny/commit/396690702e5e2ce5f2d0d6a6e8075e7188234fc9) | Link All tools from the desktop sidebar. Make Money Center and user access searchable. |
| [`a1cc3cc`](https://github.com/DrorDvash/Penny/commit/a1cc3cc9c78268216579780e0f9dbedce0b81876) | Distinguish owner and child filters. |
| [`d8408ab`](https://github.com/DrorDvash/Penny/commit/d8408ab17f1ac50dc9c24ae0ccc14797c21b341a) | Add another saved login for the same provider or edit the intended one. [#1162](https://github.com/Sergey-Bar/Penny/pull/1162) |

## 27 December · through [`850d28d`](https://github.com/DrorDvash/Penny/commit/850d28d57a092a3112b252e22bf41c3c2727bdbd)

| Integration commits | User-visible change |
| --- | --- |
| [`ff9cfb6`](https://github.com/DrorDvash/Penny/commit/ff9cfb6d8191979bfce058cb445c6a5510bd84d4), [`5550dde`](https://github.com/DrorDvash/Penny/commit/5550ddeb1619f980380b4431ea52dd5281f9c975), [`e184b44`](https://github.com/DrorDvash/Penny/commit/e184b4487b0dcb08633016dad264f88347361d99), [`2536733`](https://github.com/DrorDvash/Penny/commit/25367339395e04f1e4224020f1c828f78f7fc43d) | Hapoalim manual verification, login diagnostics and checks for a start day without activity. |
| [`ea09dd3`](https://github.com/DrorDvash/Penny/commit/ea09dd3e3664d31fa05d4d8d8470680afb6f8e27), [`da3618a`](https://github.com/DrorDvash/Penny/commit/da3618a8763c4c4de2c3bba835f9a9cf91515a8b) | Optional encrypted device recognition per login and revocation. |
| [`50e1d60`](https://github.com/DrorDvash/Penny/commit/50e1d6083426d47e2bb1fb836ea0bde83fd95046), [`9b55b3b`](https://github.com/DrorDvash/Penny/commit/9b55b3b913c3b25af99bac977723a0519a7b9dd0) | Separate sync progress per saved login and space Hebrew and English labels. See #1162. |
| [`3d1408a`](https://github.com/DrorDvash/Penny/commit/3d1408a45b25658966050b6346285ca4c8aa75aa) | Recover when two edits rename a card concurrently. See #1160. |
| [`1853ffd`](https://github.com/DrorDvash/Penny/commit/1853ffd3cea206904e5a7183c99a03551bae440b), [`3bde8b1`](https://github.com/DrorDvash/Penny/commit/3bde8b1948943857bd3516bf4c2145de338799cd), [`5dd65b9`](https://github.com/DrorDvash/Penny/commit/5dd65b91b355ceab9c8fca2bff9399ecdd77b479) | Classify across currencies, explain local matches and preserve review flags. |
| [`3f20662`](https://github.com/DrorDvash/Penny/commit/3f20662e2651b09e8f5679ca275212f66ab4f2e1), [`a762db8`](https://github.com/DrorDvash/Penny/commit/a762db8aa65b94dd478e23661b395d631d16b8eb), [`7e3d909`](https://github.com/DrorDvash/Penny/commit/7e3d909322269bb846d7abbce07bcc5281cb1b27), [`d86c397`](https://github.com/DrorDvash/Penny/commit/d86c3978a86c7abd00643f663fe4cfe998a215f6), [`adf366e`](https://github.com/DrorDvash/Penny/commit/adf366e8e66560f3c5135886ca2a67ce393d0afc) | Merchant matching, group review, account scope, protected splits, preview and undo. |
| [`7f4e648`](https://github.com/DrorDvash/Penny/commit/7f4e648b97bc4b7556d5505742a9375aac5e2f6c), [`94e1559`](https://github.com/DrorDvash/Penny/commit/94e1559f1f888a2b33f1e9505b602eb8b4364abc) | Allow an external paying bank and adjust connected forecasts. |
| [`ad005bc`](https://github.com/DrorDvash/Penny/commit/ad005bc93edbd4df723fc12967285228d5586217), [`c1de0c0`](https://github.com/DrorDvash/Penny/commit/c1de0c0449469231ee09fcddca4a03dc49ddc52e) | Filter by original currency and date range. Open transactions from currencies. |
| [`28d90f0`](https://github.com/DrorDvash/Penny/commit/28d90f04b2cb60a84aa859377137f47a55dfc26c), [`64155c8`](https://github.com/DrorDvash/Penny/commit/64155c871095f2ef98b6d450fa0b6da381f7db05) | Remember future purchases from one transaction. Historical changes require a selection. |
| [`380c91d`](https://github.com/DrorDvash/Penny/commit/380c91db0c773b6d69f9d154375895852ad6100a) | Manage cards per login, pause imports and exclude cards reversibly. |
| [`0fdf7a4`](https://github.com/DrorDvash/Penny/commit/0fdf7a4ec02cc488636756d6ef2c97fc76919d89), [`9a6c232`](https://github.com/DrorDvash/Penny/commit/9a6c23262f11e086b2f31a6b65e1e0440a36b820), [`c7b2b6f`](https://github.com/DrorDvash/Penny/commit/c7b2b6f599b1b4e8a0a1b9839a3a4c21379d174b) | Localization, route permissions, visibility, date summaries and currency counts. |
| [`850d28d`](https://github.com/DrorDvash/Penny/commit/850d28d57a092a3112b252e22bf41c3c2727bdbd) | Include shekel symbols in reports and forecasts without changing original rows. |

## 27 December · follow-ups

| Integration commits | User-visible change |
| --- | --- |
| [`6e0d831`](https://github.com/DrorDvash/Penny/commit/6e0d831d77040e5ceb732db974b1a9b44d24a4a3), [`434e1d1`](https://github.com/DrorDvash/Penny/commit/434e1d1abd86b87d2fd908a260e3c0d4e5fbb71b) | Show the mobile installation suggestion once per browser storage and retain manual installation. |
| [`9f7da74`](https://github.com/DrorDvash/Penny/commit/9f7da747cfa147cd4fc4de92be9010f5d902b4de), [`63ece98`](https://github.com/DrorDvash/Penny/commit/63ece98e10fb0f24c80652acfb875c7744c6c38d) | Align review counts and filters, combine currency aliases, clarify Home spending and avoid repeated card names. |
| [`e59c6fa`](https://github.com/DrorDvash/Penny/commit/e59c6fa02e84f4fbdff95e83b73fff1d2bed2fad), [`97406eb`](https://github.com/DrorDvash/Penny/commit/97406ebcf32949c154e8d7972be974018b172423) | Show filtered and selected totals, allow income categories, preserve edited date segments and separate amounts by currency. |
| [`a4e705b`](https://github.com/DrorDvash/Penny/commit/a4e705bc57ea6dd61a25008634cc281bf75a5cff), [`b82ba71`](https://github.com/DrorDvash/Penny/commit/b82ba719ddd705034d8f3d75eccd79368cc8fa7e) | Match by memo and billed amount, align review status and preserve allocation precision. |
| [`03cd8b0`](https://github.com/DrorDvash/Penny/commit/03cd8b0254667ad331d59d6ca45c4f8c5de22203) | Use remembered device state on scheduled sync and flag manual verification when needed. |
| [`252a9d1`](https://github.com/DrorDvash/Penny/commit/252a9d1dd6188a2c4444288f97e2e4789ddc439f) | Forecast per card and login and reuse totals during paging. |

## 28 December · follow-ups

| Integration commits | User-visible change |
| --- | --- |
| [`f6ec7e5`](https://github.com/DrorDvash/Penny/commit/f6ec7e5936fc905762ae6929150c88ca974b4a55) | Search by amount, explain zero charges, restore colors and fix category scrolling. |
| [`08fa299`](https://github.com/DrorDvash/Penny/commit/08fa299c50f584ae94c87aec16519bd1b290bea6) | Select the matching tax API per page. Keep independent tabs usable after a failed request. |
| [`8dfbe3a`](https://github.com/DrorDvash/Penny/commit/8dfbe3ae174a749e7513f4a0f7ab57a6b20acb26) | Scope tracker totals, open historical tags and use consistent date entry. |
| [`de4978a`](https://github.com/DrorDvash/Penny/commit/de4978a32ae44db89a83fd0ea4a3357446fd92ce) | Compare income and spending when a forecast would repeat the same figure. |
| [`2cf2558`](https://github.com/DrorDvash/Penny/commit/2cf25580d0780f732d230e4c12a4291ee009e56e) | Reconcile household reports and Home for personal shares and split rounding. Migration 135. |
| [`c6892d5`](https://github.com/DrorDvash/Penny/commit/c6892d5d18341413cc25c9efb247acb778a77441), [`9bf425f`](https://github.com/DrorDvash/Penny/commit/9bf425f4b3e8d2e82e42442fabda5c21f6f35de9) | Add a single-expense cost type and a flexible spending estimate. Keep missing needs and missing expense types separate. Migration 136. |
| [`2ef9236`](https://github.com/DrorDvash/Penny/commit/2ef92360f5716c480a7678f5ec3b6888c948e664) | Dismiss and restore automatically detected recurring series even after three charges or a review delay. |
| [`5ad936c`](https://github.com/DrorDvash/Penny/commit/5ad936c80f58b5bef2e1add7ab3c79fb32900f1d) | Remember expense type independently from category on new charges, optionally by billed amount and source. |

## Reproduce the focused review

Node 24.24.0, project dependencies installed. In a clean checkout with no user configuration, this selection passed 77 tests in 11 files at 5ad936c. It covers selected regressions only. It does not certify bank connectivity, the PostgreSQL build or a release.

```sh
unset PENNY_DATA_DIR
PENNY_V3=0 PENNY_USAGE_STATS=0 PENNY_UPDATE_CHECK=0 node_modules/.bin/vitest run tests/cost-memory.test.ts \
  tests/recurring-actions.test.ts \
  tests/flexible-spending.test.ts \
  tests/transaction-totals.test.ts \
  tests/components/transaction-sheet.test.tsx \
  tests/components/recurring-actions.test.tsx \
  tests/components/tax-center-view.test.tsx \
  tests/tax-client-sqlite.test.ts \
  tests/local-categories-groups.test.ts \
  tests/components/install-prompt.test.tsx \
  tests/transactions-query-edges.test.ts
```
