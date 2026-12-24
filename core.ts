import { ApiError } from "@agencyos/module-sdk";
import type {
  SheetAction,
  SheetActionCall,
  SheetChoiceField,
  SheetGroup,
} from "@agencyos/module-sdk";

export type Edition = "2024" | "2014";
export type Values = Readonly<Record<string, unknown>>;
export type Part = {
  groups: SheetGroup[];
  actions: SheetAction[];
  compute(v: Values): Record<string, unknown>;
  run?(call: SheetActionCall): Promise<{ patch?: Record<string, unknown>; message: string }>;
};

export type Ability = "str" | "dex" | "con" | "int" | "wis" | "cha";
export const abilities: Ability[] = ["str", "dex", "con", "int", "wis", "cha"];
export const labels: Record<Ability, string> = {
  str: "力量",
  dex: "敏捷",
  con: "体质",
  int: "智力",
  wis: "感知",
  cha: "魅力",
};
export const mod = (v: Values, a: Ability) => Math.floor((Number(v[a]) - 10) / 2);
export const pb = (v: Values) => 2 + Math.floor((Number(v.level) - 1) / 4);
export const signed = (n: number) => (n >= 0 ? `+${n}` : String(n));
export const penalty = (v: Values, edition: Edition) =>
  edition === "2024" ? Number(v.exhaustion ?? 0) * 2 : 0;
export function rows(v: Values, id: string): Record<string, unknown>[] {
  return (v[id] ?? []) as Record<string, unknown>[];
}
export function fail(message: string): never {
  throw new ApiError(409, "DND5E_RULE", message);
}

export const mode: SheetChoiceField = {
  id: "mode",
  type: "choice",
  label: "掷骰方式",
  options: [
    { value: "normal", label: "正常（优势与劣势抵消）" },
    { value: "adv", label: "优势 · 取高" },
    { value: "dis", label: "劣势 · 取低" },
  ],
};

// Keep separate d20 records: a 2d20 sum in the shared dice log would be misleading.
export async function d20(
  call: SheetActionCall,
  purpose: string,
  modifier: number,
  style = String(call.params.mode ?? "normal"),
) {
  const first = (await call.roll("1d20", { purpose })).total;
  let natural = first;
  let dice = `d20［${first}］`;
  if (style === "adv" || style === "dis") {
    const label = style === "adv" ? "优势" : "劣势";
    const second = (await call.roll("1d20", { purpose: `${purpose} · ${label}第二骰` })).total;
    natural = style === "adv" ? Math.max(first, second) : Math.min(first, second);
    dice = `${label}［${first}、${second}］取 ${natural}`;
  }
  const total = natural + modifier;
  return { natural, total, text: `${dice} ${signed(modifier)} = ${total}` };
}

// Small fixture builder for isolated rules tests. Production uses the SDK's checked defaults.
export function defaults(part: Part): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const field of part.groups.flatMap((g) => g.fields)) {
    if ("computed" in field) continue;
    if (field.type === "list") values[field.id] = [];
    else if (field.default !== undefined) values[field.id] = structuredClone(field.default);
    else if (field.type === "text") values[field.id] = "";
    else if (field.type === "choice") values[field.id] = field.options[0].value;
    else if (field.type === "boolean") values[field.id] = false;
    else {
      const start = Math.max(field.min ?? -Infinity, Math.min(0, field.max ?? Infinity));
      values[field.id] = field.type === "resource" ? { current: start, max: start } : start;
    }
  }
  return values;
}
