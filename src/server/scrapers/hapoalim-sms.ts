import "server-only";
import { CompanyTypes, createScraper } from "@sergienko4/israeli-bank-scrapers";
import { SYNC_ERRORS, type SyncErrorKey } from "@/lib/sync-errors";
import { toScrapeResult } from "./result";
import type { ScrapeResult } from "./types";

// Never forward a library error, account identifier, phone hint or device token.
function fail(key: SyncErrorKey): ScrapeResult {
  return { success: false, accounts: [], retryable: false, errorMessage: SYNC_ERRORS[key] };
}

function rejected(reason: unknown, authenticated: boolean, prompts: number): ScrapeResult {
  switch (reason) {
    case "ACCOUNT_BLOCKED":
      return fail("accountBlocked");
    case "CHANGE_PASSWORD":
      return fail("changePassword");
    case "INVALID_PASSWORD":
      return fail("invalidPassword");
    case "INVALID_OTP":
      return fail(prompts === 2 ? "hapoalimDevice" : "hapoalimLogin");
    case "TIMEOUT":
      return fail("timeout");
    case "NETWORK_ERROR":
      return fail("network");
  }
  return fail(authenticated ? "hapoalimRead" : "hapoalimUnknown");
}

export async function scrapeHapoalimSms(
  credentials: Record<string, string>,
  startDate: Date,
  ask: () => Promise<string>,
): Promise<ScrapeResult> {
  if (!credentials.userCode || !credentials.password) return fail("hapoalimUnknown");
  let authenticated = false;
  let prompts = 0;
  const retrieve = () => {
    prompts++;
    return ask();
  };
  try {
    const result = await createScraper({
      companyId: CompanyTypes.Hapoalim,
      startDate,
      deadlineMs: 330_000,
      otpTimeoutMs: 125_000,
      otpCodeRetriever: retrieve,
      // Consume only the signal. Do not read or retain the callback payload.
      onAuthFlowComplete: () => {
        authenticated = true;
      },
    }).scrape({
      userCode: credentials.userCode,
      password: credentials.password,
      otpCodeRetriever: retrieve,
    });
    if (!result.success) return rejected(result.errorType, authenticated, prompts);
    if (!result.accounts?.length) return fail("hapoalimNoAccounts");
    authenticated = true;
    const mapped = toScrapeResult(result);
    return mapped.success ? mapped : fail("hapoalimCoverage");
  } catch {
    return rejected(undefined, authenticated, prompts);
  }
}
