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
        return { success: false, errorMessage: "synthetic rejection: " + second };
      if (credentials.userCode === "unexpected-third") await options.otpCodeRetriever();
      return ok;
    },
  };
}
