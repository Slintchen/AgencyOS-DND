import assert from "node:assert/strict";
import test from "node:test";
import { checks } from "../checks.js";
import { classes } from "../classes.js";
import { defaults } from "../core.js";
import { gear } from "../gear.js";
import { monster } from "../monster.js";
import { origin, speed } from "../origin.js";
import { health, impact, vitality } from "../vitality.js";

test("monster notes are private by default and do not add an executable action", () => {
  const part = monster();
  assert.deepEqual(defaults(part), {
    monsterNpc: false,
    monsterTemplateId: "",
    monsterRecharge: [],
    monsterSource: "",
    monsterCr: "",
    monsterSenses: "",
    monsterTraits: "",
    monsterActions: "",
  });
  for (const field of part.groups.flatMap((group) => group.fields)) {
    assert.equal(field.see, "owner");
  }
  assert.deepEqual(part.actions, []);
  assert.deepEqual(part.compute({ monsterNpc: true, monsterActions: "1d20 + 8" }), {});
});

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: quick NPCs use the same defenses, movement and damage as encounters`, () => {
    const equipment = gear(edition);
    const skills = checks(edition);
    const card = {
      ...defaults(origin(edition)),
      ...defaults(classes(edition)),
      ...defaults(vitality(edition)),
      ...defaults(equipment),
      ...defaults(skills),
      monsterNpc: true,
      monsterCr: "1/4",
      classId: "fighter",
      level: 1,
      species: "custom",
      background: "custom",
      scoreMethod: "manual",
      dex: 17,
      initiativeAdjustment: -1,
      armor: "custom",
      customAc: 13,
      shield: false,
      acBonus: 0,
      mainWeapon: "unarmed",
      diesAtZero: true,
    };
    assert.equal(equipment.compute(card).ac, 13);
    assert.equal(skills.compute(card).initiative, 2);
    // Inputs from the quick form, including a negative adjustment and an immobile NPC.
    for (const [con, hpAdjustment, hp, speedOverride] of [
      [30, -19, 1, 0],
      [13, 4, 15, 45],
      [1, 9994, 9999, 999],
    ]) {
      const npc = { ...card, con, hpAdjustment, speedOverride };
      assert.equal(health(npc, edition).hpMax, hp);
      assert.equal(speed(npc, edition), speedOverride);
      const down = { ...npc, ...impact(npc, edition, hp, false) };
      assert.equal(health(down, edition).hp, 0);
      assert.equal(health(down, edition).dead, true);
    }
  });
}
