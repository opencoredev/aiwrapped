export function compact(n: number): string {
  const a = Math.abs(n);
  const f = (v: number, s: string) => (v >= 100 ? Math.round(v).toString() : v.toFixed(1).replace(/\.0$/, "")) + s;
  if (a >= 1e9) return f(n / 1e9, "B");
  if (a >= 1e6) return f(n / 1e6, "M");
  if (a >= 1e4) return f(n / 1e3, "k");
  return Math.round(n).toLocaleString("en-US");
}

export const comma = (n: number): string => Math.round(n).toLocaleString("en-US");

export const money = (n: number): string => (n >= 1e5 ? "$" + compact(n) : "$" + comma(n));

export const pct = (x: number): string => Math.round(x * 100) + "%";
