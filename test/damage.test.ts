import assert from "node:assert/strict";
import test from "node:test";
import { damageTaken, damageTypes, type DamageType } from "../damage.js";

function monster(...effects: string[]) {
  return {
    monsterNpc: true,
    monsterDefenses: effects.map((effect) => ({ damageType: "fire", effect })),
  };
}

test("all thirteen canonical types match only the corresponding defense", () => {
  const types = Object.keys(damageTypes) as DamageType[];
  assert.equal(types.length, 13);
  for (const type of types) {
    const card = { monsterNpc: true, monsterDefenses: [{ damageType: type, effect: "immune" }] };
    assert.equal(damageTaken(card, true, types.map((type) => ({ type, amount: 1 }))), 12);
  }
});

test("immunity overrides all; repeated resistance and vulnerability each apply once, in order", () => {
  const hit = (...effects: string[]) => damageTaken(monster(...effects), true, [{ type: "fire", amount: 9 }]);
  assert.equal(hit("resist", "resist"), 4);
  assert.equal(hit("vulnerable", "vulnerable"), 18);
  assert.equal(hit("vulnerable", "resist", "vulnerable", "resist"), 8);
  assert.equal(hit("resist", "immune", "vulnerable"), 0);
  assert.equal(hit("invalid"), 9);
});

test("a hit rounds once per type; rage, petrification and monster resistance do not stack", () => {
  const card = { ...monster("resist"), conditions: [{ kind: "petrified" }] };
  assert.equal(damageTaken(card, true, [
    { type: "fire", amount: 3, resisted: true },
    { type: "fire", amount: 5 },
    { type: "cold", amount: 3 },
    { type: "force", amount: 3 },
  ]), 6);
});

test("only explicitly tagged NPCs use structured defenses; unknown or malformed data is inert", () => {
  const card = monster("immune");
  const fire = [{ amount: 9, type: "fire" }] as const;
  assert.equal(damageTaken(card, false, fire), 9);
  for (const monsterNpc of [undefined, false, "true", 1])
    assert.equal(damageTaken({ ...card, monsterNpc }, true, fire), 9);
  for (const monsterDefenses of [undefined, "火焰免疫", [null, {}, { damageType: "火焰", effect: "immune" }]])
    assert.equal(damageTaken({ ...card, monsterDefenses }, true, fire), 9);
  const invalid = {
    monsterNpc: true,
    monsterDefenses: [{ effect: "immune" }, { damageType: "unknown", effect: "immune" }],
  };
  assert.equal(damageTaken(invalid, true, [{ amount: 9 }, { amount: 7, type: "unknown" as DamageType }]), 16);
});
