/** Keep the editable nickname intact. Render a separate card number only once. */
export function cardDisplayName({ nickname, last4 }: { nickname: string; last4: string | null }) {
  const name = nickname.trim();
  if (!last4 || !/^\d{4}$/.test(last4)) return name;
  const separator = "(?:\\s*[·•|–—-]\\s*|\\s+)";
  return name === last4
    ? ""
    : name.replace(new RegExp(`^${last4}${separator}|${separator}${last4}$`, "g"), "").trim();
}
