// Only fixed SQL identifiers, never input from requests or institution data.
type Alias = "" | "t." | "c.";
function unit(column: string) {
  return `NULLIF(UPPER(TRIM(${column}, char(9,10,13,32,160,8206,8207))), '')`;
}
function canonical(expression: string) {
  return `CASE WHEN ${expression} IN (SELECT code FROM v_ils_aliases) THEN 'ILS' ELSE ${expression} END`;
}
export function originalUnit(alias: Alias = "") {
  return canonical(unit(alias + "original_currency"));
}
export function billedUnit(alias: Alias = "") {
  return canonical(
    `COALESCE(${unit(alias + "charged_currency")}, ${unit(alias + "original_currency")})`,
  );
}
