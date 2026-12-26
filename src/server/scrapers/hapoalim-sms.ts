import "server-only";
import { CompanyTypes, createScraper } from "@sergienko4/israeli-bank-scrapers";
import { toScrapeResult } from "./result";
import type { ScrapeResult } from "./types";

// One interactive attempt in an isolated worker. Never forward library error
// text, phone hints, cookies or a persistent device token to the parent.
export async function scrapeHapoalimSms(
  credentials: Record<string, string>,
  startDate: Date,
  ask: () => Promise<string>,
): Promise<ScrapeResult> {
  const failed = {
    success: false,
    accounts: [],
    retryable: false,
    errorMessage: "Hapoalim verification did not complete.",
  };
  if (!credentials.userCode || !credentials.password) return failed;
  try {
    const result = await createScraper({
      companyId: CompanyTypes.Hapoalim,
      startDate,
      deadlineMs: 330_000,
      otpTimeoutMs: 125_000,
      otpCodeRetriever: ask,
    }).scrape({
      userCode: credentials.userCode,
      password: credentials.password,
      // The pinned pipeline reads the callback from the credential object.
      otpCodeRetriever: ask,
    });
    if (!result.success || !result.accounts?.length) return failed;
    const mapped = toScrapeResult(result);
    return mapped.success ? mapped : failed;
  } catch {
    return failed;
  }
}
