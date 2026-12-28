import { endConcentration } from "./combat-spells.js";
import { fail, rows } from "./core.js";
import type { Command } from "./encounter-api.js";
import type { Turn } from "./turn.js";
import { conditions, disables, health } from "./vitality.js";

type Change = Extract<Command, { op: "rule" }>["change"];

// The caller supplies the selected fighter, not necessarily the turn owner.
// Reasons belong to the private encounter history, never to sheet notes.
export function applyRuling(t: Turn, change: Change): string {
  const { b, actor, card, patch } = t;
  if (!b.current || !b.paused) fail("请先暂停战斗，再进行主持裁定。");
  const v = card.values;
  const h = health(v, b.edition);
  const list = rows(v, "conditions");
  function describe(label: string, before: unknown, after: unknown) {
    if (before === after) fail("裁定前后没有变化。");
    return `${actor.name} · ${label}：${before} → ${after}`;
  }
  switch (change.kind) {
    case "hp": {
      const hp = change.value;
      if (h.dead) fail("请先在角色卡上裁定复活。");
      if (hp > h.hpMax || h.hpMax - hp > 99999) fail("请核对生命上限与已损生命。");
      const summary = describe("生命", h.hp, hp);
      if (!hp) endConcentration(t, actor);
      // Set a final value, not a hit: no roll, defenses or temp HP absorption.
      patch(card, {
        damage: h.hpMax - hp,
        deathSuccesses: 0,
        deathFailures: 0,
        stable: false,
        knockedOut: false,
        ...(!hp && v.diesAtZero ? { dead: true } : {}),
      });
      return summary;
    }
    case "tempHp": {
      const summary = describe("临时生命", v.tempHp, change.value);
      patch(card, { tempHp: change.value });
      return summary;
    }
    case "initiative": {
      const summary = describe("先攻（下轮重排）", actor.initiative, change.value);
      actor.initiative = change.value;
      patch(card, { initiativeRoll: change.value });
      return summary;
    }
    case "faction": {
      const summary = describe("阵营", actor.faction, change.value);
      actor.faction = change.value;
      return summary;
    }
    case "addCondition": {
      if (list.length >= 40) fail("附加状态已满，请先移除过期状态。");
      const kind = change.condition;
      const id = crypto.randomUUID();
      if (disables(kind)) endConcentration(t, actor);
      patch(card, { conditions: [...list, { id, kind, notes: "" }] });
      return `${actor.name} · 添加${conditions[kind]}（${id}）`;
    }
    case "removeCondition": {
      const item = list.find((row) => row.id === change.rowId);
      if (!item) fail("找不到指定的状态，请重新核对。");
      patch(card, { conditions: list.filter((row) => row !== item) });
      return `${actor.name} · 解除${conditions[item.kind as keyof typeof conditions]}（${item.id}）`;
    }
  }
}

// Mongo and the SDK each materialize new row objects after a lost write ack.
export function matchesPatch(values: Record<string, unknown>, patch: Record<string, unknown>) {
  return Object.entries(patch).every(([key, expected]) => {
    if (key !== "conditions" || !Array.isArray(expected)) return values[key] === expected;
    const actual = rows(values, key);
    return (
      actual.length === expected.length &&
      expected.every(
        (row, i) =>
          row.id === actual[i].id && row.kind === actual[i].kind && row.notes === actual[i].notes,
      )
    );
  });
}
