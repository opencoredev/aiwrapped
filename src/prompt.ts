import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const promptText = (): string => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "PROMPT.md"), "utf8");
