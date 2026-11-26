export interface Parts { year: number; month: number; day: number; hour: number; weekday: number }

const WEEKDAY: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

export class Clock {
  private readonly fmt: Intl.DateTimeFormat;
  readonly timeZone: string;

  constructor(timeZone: string) {
    this.timeZone = timeZone;
    this.fmt = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23", weekday: "short" });
  }

  parts(ts: number): Parts {
    const p: Record<string, string> = {};
    for (const x of this.fmt.formatToParts(ts)) p[x.type] = x.value;
    return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour: Number(p.hour) % 24, weekday: WEEKDAY[p.weekday ?? "Mon"] ?? 0 };
  }

  startOfYear(year: number): number {
    const guess = Date.UTC(year, 0, 1);
    const p = this.parts(guess);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour);
    return guess - (asUtc - guess);
  }
}

export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export const dayIndex = (year: number, p: Parts): number => Math.round((Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(year, 0, 1)) / 86_400_000);

export const daysInYear = (year: number): number => (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export const dayLabel = (year: number, index: number): string => {
  const d = new Date(Date.UTC(year, 0, 1) + index * 86_400_000);
  return MONTHS[d.getUTCMonth()] + " " + d.getUTCDate();
};

export const hourLabel = (h: number): string => (h === 0 ? "12am" : h < 12 ? h + "am" : h === 12 ? "12pm" : h - 12 + "pm");
