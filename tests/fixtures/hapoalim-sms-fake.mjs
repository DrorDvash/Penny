export const syntheticFixture = true;
export const CompanyTypes = { Hapoalim: "hapoalim" };
export function createScraper(options) {
  return {
    async scrape(credentials) {
      if (
        options.companyId !== "hapoalim" ||
        credentials.otpCodeRetriever !== options.otpCodeRetriever
      )
        throw Error("Unexpected provider");
      const ok = {
        success: true,
        persistentOtpToken: "must-not-leave-worker",
        accounts: [{ accountNumber: "fixture", txns: [] }],
      };
      if (credentials.userCode === "no-challenge") return ok;
      const first = await options.otpCodeRetriever("ignored");
      if (first !== "001234") throw Error("synthetic rejection: " + first);
      if (credentials.userCode === "one-challenge") return ok;
      const second = await credentials.otpCodeRetriever("ignored");
      if (second !== "009876")
        return {
          success: false,
          errorType: "INVALID_OTP",
          errorMessage: "synthetic rejection: " + second,
        };
      options.onAuthFlowComplete({ longTermToken: "private-fixture", bearer: "private-fixture" });
      if (credentials.userCode === "no-accounts") return { ...ok, accounts: [] };
      if (credentials.userCode === "read-error")
        return { success: false, errorType: "GENERIC", errorMessage: "private-fixture" };
      if (
        credentials.userCode === "short-coverage" &&
        Date.now() - options.startDate.getTime() > 10 * 86400000
      )
        return {
          ...ok,
          accounts: [
            {
              accountNumber: "private-fixture",
              windowCoverage: { status: "unproven" },
              txns: [{ description: "private-fixture" }],
            },
          ],
        };
      if (credentials.userCode === "unexpected-third") await options.otpCodeRetriever();
      return ok;
    },
  };
}
