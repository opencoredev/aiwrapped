export interface Price { input: number; output: number; cacheRead: number; cacheWrite: number }

const p = (input: number, output: number, cacheRead = input / 10, cacheWrite = input * 1.25): Price => ({ input, output, cacheRead, cacheWrite });

const TABLE: [RegExp, Price][] = [
  [/opus-4-[01]|opus-4$|claude-3-opus/, p(15, 75)],
  [/opus/, p(5, 25)],
  [/fable/, p(8, 40)],
  [/sonnet/, p(3, 15)],
  [/haiku-3|claude-3-haiku/, p(0.25, 1.25)],
  [/haiku/, p(1, 5)],
  [/astra/, p(8, 40, 0.4, 8)],
  [/-sol\b|-sol$/, p(2, 10, 0.1, 2)],
  [/terra/, p(1, 5, 0.05, 1)],
  [/luna|nano/, p(0.1, 0.5, 0.01, 0.1)],
  [/mini/, p(0.75, 4.5, 0.075, 0.75)],
  [/gpt-5\.5-pro|o1-pro|o3-pro/, p(30, 180, 30, 30)],
  [/gpt-4o|gpt-4\.1/, p(2.5, 10, 1.25, 2.5)],
  [/codex|gpt-5|gpt-6|o3|o4/, p(1.75, 14, 0.175, 1.75)],
  [/gemini.*flash/, p(0.3, 2.5, 0.03, 0.3)],
  [/gemini/, p(2, 12, 0.2, 2)],
  [/grok/, p(3, 15, 0.75, 3)],
];

const FALLBACK = p(2, 10);

export const priceFor = (model: string): Price => TABLE.find(([re]) => re.test(model.toLowerCase()))?.[1] ?? FALLBACK;

export const costOf = (model: string, u: { input: number; output: number; cacheRead: number; cacheWrite: number }): number => {
  const pr = priceFor(model);
  return (u.input * pr.input + u.output * pr.output + u.cacheRead * pr.cacheRead + u.cacheWrite * pr.cacheWrite) / 1_000_000;
};

export function modelLabel(model: string): string {
  let m = model.toLowerCase().replace(/-\d{8}$/, "").replace(/^(anthropic|openai|google)\//, "");
  if (m.startsWith("claude-")) m = m.replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-(\d+)$/, " $1").replace(/-/g, " ");
  return m;
}
