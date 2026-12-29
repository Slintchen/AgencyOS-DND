import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet, SheetActionCall } from "@agencyos/module-sdk";
import type { Fighter } from "../battle.js";
import { defaults, rows, type Edition, type Values } from "../core.js";
import { gear, mainAttack } from "../gear.js";
import { strike } from "../strikes.js";
import type { Turn } from "../turn.js";

function item(magicEffect: string, extra: Values = {}) {
  return {
    id: magicEffect,
    name: "物品",
    magicEffect,
    quantity: 1,
    lb: 0,
    equipped: true,
    attuned: false,
    ...extra,
  };
}
const bracers = item("defenseBracers", { attuned: true });
const archery = item("archeryBracers", { attuned: true });

function fixture(edition: Edition, inventory: Values[], extra: Values = {}) {
  const part = gear(edition);
  const v = {
    ...defaults(part),
    classId: "fighter",
    level: 1,
    dex: 14,
    str: 16,
    con: 10,
    damage: 0,
    tempHp: 0,
    exhaustion: 0,
    inventory,
    ...extra,
  };
  const run = (action: string, row: Values, params: Values) =>
    part.run!({
      action,
      sheet: { values: v },
      item: row,
      params,
      roll: async (expression: string) => ({ total: expression === "1d20" ? 12 : 3 }),
    } as unknown as SheetActionCall);
  const change = async (op: string, id = inventory[0]?.id) => {
    const { patch } = await run("gearState", { id }, { op });
    Object.assign(v, patch);
  };
  const compute = (patch: Values = {}) => part.compute({ ...v, ...patch });
  return { compute, change, run, v };
}

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: old, free-text, unknown and invalid inventory rows never create effects`, () => {
    const old = {
      id: "old",
      name: "+3 武器",
      note: "defenseBracers",
      quantity: 1,
      lb: 0,
      attuned: true,
    };
    const { compute } = fixture(edition, [old], { armor: "none", shield: false });
    const base = compute();
    assert.equal(base.ac, 12);
    assert.match(String(base.loadHint), /已同调 1\/3/);
    for (const row of [
      { ...old, equipped: true, name: "防御护腕" },
      item("constructor"),
      item("weapon4"),
      { ...bracers, equipped: "true" },
      { ...bracers, attuned: 1 },
      { ...bracers, quantity: 0 },
      { ...bracers, quantity: 2 },
      { ...bracers, equipped: false },
    ]) {
      const result = compute({ inventory: [row] });
      assert.equal(result.ac, base.ac);
      assert.equal(result.mainAttack, base.mainAttack);
    }
  });

  test(`${edition}: row actions are independent, reversible and clear marks on consumption`, async () => {
    const owned = item("defenseBracers", { equipped: false });
    const other = item("none", { note: "保留" });
    const { compute, v, run, change } = fixture(edition, [owned, other], {
      armor: "none",
      shield: false,
    });
    await change("equip");
    assert.equal(compute().ac, 12);
    await change("attune");
    assert.equal(compute().ac, 14);
    assert.equal(compute({ shield: true }).ac, 14);
    assert.equal(compute({ armor: "leather" }).ac, 13);
    await assert.rejects(change("attune"), /已同调/);
    await change("unequip");
    assert.equal(compute().ac, 12);
    assert.equal(v.inventory[0].attuned, true);
    await change("unattune");
    assert.equal(v.inventory[0].attuned, false);
    await change("attune");
    await change("equip");
    const spent = (await run("useItem", owned, { amount: 1 })).patch!;
    assert.deepEqual(rows(spent, "inventory"), [{ ...owned, quantity: 0 }, other]);
    assert.equal(compute(spent).ac, 12);
    assert.equal(owned.equipped, false);
    assert.equal(owned.attuned, false);
    await assert.rejects(change("unattune", "missing"), /重读/);
    await assert.rejects(change("other"), /请选择/);
    await assert.rejects(fixture(edition, [{ ...owned, quantity: 2 }]).change("attune"), /单独/);
  });

  test(`${edition}: attunement slots use class levels and block automatic gains after over-limit edits`, async () => {
    const marked = Array.from({ length: 3 }, (_, i) =>
      item("none", { id: String(i), attuned: true, equipped: false }),
    );
    const { change, compute } = fixture(edition, [{ ...bracers, attuned: false }, ...marked], {
      armor: "none",
      shield: false,
    });
    await assert.rejects(change("attune"), /上限 3/);
    const excess = { inventory: [bracers, ...marked] };
    assert.equal(compute(excess).ac, 12);
    assert.match(String(compute(excess).loadHint), /4\/3.*超额/);
    assert.equal(
      compute({ ...excess, level: 20, multiclass: [{ classId: "artificer", level: 9 }] }).ac,
      12,
    );
    for (const [level, slots] of [
      [10, 4],
      [14, 5],
      [18, 6],
    ]) {
      const result = compute({
        ...excess,
        level: 20,
        multiclass: [{ classId: "artificer", level }],
      });
      assert.equal(result.ac, 14);
      assert.match(String(result.loadHint), new RegExp(`4/${slots}`));
    }
    await change("unattune", "0");
    await change("attune");
    assert.equal(compute().ac, 14);
  });

  test(`${edition}: duplicate slots and duplicate attunements fail closed even on direct edits`, async () => {
    const { change, compute } = fixture(
      edition,
      [bracers, { ...bracers, id: "copy", equipped: false, attuned: false }],
      { armor: "none", shield: false },
    );
    await assert.rejects(change("attune", "copy"), /重复同调/);
    await assert.rejects(change("equip", "copy"), /同一部位/);
    assert.equal(
      compute({ inventory: [bracers, { ...bracers, id: "copy", equipped: false }] }).ac,
      12,
    );
    assert.equal(compute({ inventory: [bracers, archery] }).ac, 12);
    assert.equal(compute({ inventory: [archery, bracers] }).ac, 12);
    assert.equal(
      compute({ inventory: [item("weapon1"), item("weapon3")] }).mainAttack,
      compute().mainAttack,
    );
  });

  test(`${edition}: nonattuned enhancements respect existing gear, manual values and edition training`, async () => {
    const { compute, change, run, v } = fixture(edition, [
      item("armor2"),
      item("shield1"),
      item("weapon3"),
    ]);
    await assert.rejects(change("attune"), /不需要同调/);
    assert.equal(compute().ac, 21);
    assert.equal(compute({ shieldTrained: false }).ac, edition === "2014" ? 21 : 18);
    assert.equal(compute({ armor: "none", shield: false }).ac, 12);
    assert.equal(compute({ acBonus: -1, shield: false }).ac, 17);
    assert.match(String(compute().mainAttack), /命中 \+8.*1d8\+6/);
    assert.match(String(compute({ mainMagic: 1 }).mainAttack), /命中 \+6.*1d8\+4/);
    assert.match(String(compute({ mainWeapon: "unarmed" }).mainAttack), /命中 \+5.*1\+3/);
    assert.equal(mainAttack(v, edition).damage, 6);
    assert.match(
      (await run("quickAttack", {}, { targetAc: 20 })).message,
      /\+8 = 20 对 AC 20：命中/,
    );
    assert.match((await run("quickDamage", {}, { critical: true })).message, /2d8.*= 9 点/);
    assert.match((await run("weaponDamage", { weapon: "longsword" }, {})).message, /= 6 点/);
  });

  test(`${edition}: archery bracers grant longbow and shortbow proficiency once, not crossbows`, async () => {
    const { compute, run } = fixture(edition, [archery], {
      mainWeapon: "longbow",
      mainProficient: false,
    });
    assert.match(String(compute().mainAttack), /命中 \+4.*1d8\+4/);
    assert.match(String(compute({ mainProficient: true }).mainAttack), /命中 \+4.*1d8\+4/);
    assert.match(String(compute({ mainWeapon: "lightCrossbow" }).mainAttack), /命中 \+2.*1d8\+2/);
    assert.match((await run("weaponAttack", { weapon: "shortbow" }, {})).message, /\+4 = 16/);
    assert.match((await run("weaponDamage", { weapon: "shortbow" }, {})).message, /= 7 点/);
  });

  test(`${edition}: live strikes use the attacker's enchantment and the defender's enhanced AC`, () => {
    for (const [weapon, armor, damage] of [
      [0, 0, 0],
      [2, 0, 8],
      [2, 2, 0],
    ]) {
      const cards = new Map<string, ModuleSheet>();
      const fighters = ["a", "b"].map((id, i): Fighter => {
        const bonus = i ? armor : weapon;
        const { v, compute } = fixture(
          edition,
          bonus ? [item(i ? `armor${armor}` : `weapon${weapon}`)] : [],
        );
        cards.set(id, {
          id,
          name: id,
          module: "dnd5e",
          ownerId: id,
          version: 1,
          kind: `adventurer${edition}`,
          createdAt: new Date(0),
          updatedAt: new Date(0),
          values: v,
          computed: compute(),
        });
        return {
          id,
          name: id,
          faction: id,
          x: i,
          y: 0,
          npc: false,
          dead: false,
          disabled: false,
          hp: 10,
          speed: 30,
          initiative: 1,
          bonus: 0,
          surprised: false,
        };
      });
      const [actor, target] = fighters;
      const t: Turn = {
        actor,
        cards,
        card: cards.get(actor.id)!,
        visible: new Set(cards.keys()),
        b: { edition, mode: "manual", round: 1, current: actor.id, fighters, reason: "", log: [] },
        patch(sheet, patch) {
          Object.assign(sheet.values, patch);
        },
        roll(expr) {
          return expr === "1d20" ? 12 : 3;
        },
      };
      strike(t, target);
      assert.equal(cards.get(target.id)!.values.damage, damage, t.b.log.join(";"));
    }
  });
}
