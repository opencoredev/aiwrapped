import { comma, compact, money } from "./format.js";
import { periodLabel } from "./cards/cards.js";
import type { Wrapped } from "./stats.js";

export function shareText(w: Wrapped): string {
  const tools = [...new Set(w.sources.map((s) => s.label.replace(/ #\d+$/, "")))];
  const head = [comma(w.activeDays) + " days", w.tokens.total > 0 ? compact(w.tokens.total) + " tokens" : comma(w.prompts) + " prompts", w.cost > 0 ? money(w.cost) + " at api prices" : ""].filter(Boolean).join(", ");
  const toolLine = comma(w.prompts) + " prompts across " + (tools.length > 1 ? tools.slice(0, -1).join(", ") + " + " + tools[tools.length - 1] : (tools[0] ?? "ai"));
  return [periodLabel({ ...w, name: null }) + ":", head, toolLine, "class: " + w.persona.title, "", "get yours: npx aiwrapped"].join("\n") + "\n";
}
