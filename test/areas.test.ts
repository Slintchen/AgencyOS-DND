import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import { areaPreview, areaPreviewSchema, areaTargets, type AreaShape } from "../areas.js";
import type { Fighter } from "../battle.js";
import { cast, spellOptions } from "../combat-spells.js";
import { defaults, type Edition, type Values } from "../core.js";
import { magic } from "../magic.js";
import { preview, type Turn } from "../turn.js";

function scene(edition: Edition = "2024") {
  const cards = new Map<string, ModuleSheet>();
  const fighters: Fighter[] = [];
  const visible = new Set<string>();
  function add(x: number, y: number, faction = "敌") {
    const id = randomUUID();
    const f: Fighter = {
      id,
      name: `角色${fighters.length}`,
      faction,
      x: x + 10,
      y: y + 10,
      hp: 25,
      npc: false,
      initiative: 12,
      bonus: 0,
      surprised: false,
      speed: 30,
      dead: false,
      disabled: false,
    };
    const values = {
      ...defaults(magic(edition)),
      classId: "wizard",
      level: 7,
      str: 10,
      dex: 10,
      con: 10,
      int: 16,
      wis: 10,
      cha: 10,
      tempHp: 0,
      damage: 0,
      exhaustion: 0,
    };
    cards.set(id, { id, values, version: 1, computed: { ac: 14 } } as unknown as ModuleSheet);
    visible.add(id);
    fighters.push(f);
    return f;
  }
  const actor = add(0, 0, "友");
  const t: Turn = {
    actor,
    cards,
    card: cards.get(actor.id)!,
    visible,
    b: { edition, mode: "manual", round: 1, current: actor.id, reason: "", log: [], fighters },
    roll: () => assert.fail("不应掷骰"),
    patch: () => assert.fail("预览或拒绝施放时不应写卡"),
  };
  const prepare = (...spells: Values[]) =>
    Object.assign(t.card.values, {
      spells: spells.map((s) => ({
        level: 0,
        name: "微光",
        prepared: true,
        ability: "auto",
        source: "class",
        target: "none",
        effect: "damage",
        flat: 3,
        dice: 0,
        growth: 0,
        radius: 15,
        range: 20,
        side: "any",
        ...s,
      })),
    });
  return { t, actor, add, prepare };
}

const area = { target: "any", range: 60, radius: 15 } as const;

test("锥形按实际朝向扩宽；格距含端点，不含起点、身后、边界外和过远者", () => {
  const { t, actor, add } = scene();
  const edge = add(2, 1);
  const aim = add(1, 0);
  const end = add(3, -1);
  add(-1, 0);
  add(0, 1);
  add(1, 1);
  const far = add(4, 0);
  const same = add(0, 0);
  const cone = { ...area, shape: "cone" } as const;
  assert.deepEqual(areaTargets(t, aim, cone), [aim, edge, end]);
  for (const f of [actor, same, far]) {
    assert.throws(() => areaTargets(t, f, cone), /方向/);
    assert.ok(!areaPreview(t, cone, true).previews.some((p) => p.target === f.id));
  }
});

test("直线按一格宽度取格心，支持斜线和非八方向；斜向锥包含两侧", () => {
  const { t, add } = scene();
  const diagonal = add(-2, -2);
  const end = add(-3, -3);
  const left = add(-2, -1);
  const right = add(-1, -2);
  const near = add(-1, 0);
  add(-4, -4);
  add(1, 1);
  const line = { ...area, shape: "line" } as const;
  assert.deepEqual(areaTargets(t, diagonal, line), [diagonal, end]);
  assert.deepEqual(areaTargets(t, diagonal, { ...area, shape: "cone" }), [
    diagonal,
    end,
    left,
    right,
  ]);
  assert.deepEqual(areaTargets(t, left, line), [left, near]);
});

test("立方偶数格偏向左上，奇数格对称；旧法术保留半径与斜向格距", () => {
  const { t, actor, add } = scene();
  for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) if (x || y) add(x, y);
  const cube = { ...area, shape: "cube" } as const;
  assert.deepEqual(
    areaTargets(t, actor, { ...cube, radius: 10 }).map((f) => [f.x, f.y]),
    [
      [10, 10],
      [9, 9],
      [9, 10],
      [10, 9],
    ],
  );
  assert.equal(areaTargets(t, actor, cube).length, 9);
  assert.equal(areaTargets(t, actor, { ...area, radius: 10 }).length, 25);
});

test("先过滤不可见与阵亡角色，缺卡者占可见序号但不可选；角色消失不沿用旧快照", () => {
  const { t, actor, add } = scene();
  const hidden = add(1, 0);
  t.visible.delete(hidden.id);
  const dead = add(2, 0);
  dead.dead = true;
  const missing = add(3, 0);
  t.cards.delete(missing.id);
  const down = add(1, 1, "友");
  down.hp = 0;
  down.disabled = true;
  const foe = add(2, 1);
  const p = areaPreview(t, area, true);
  assert.deepEqual(
    p.previews.find((row) => row.target === foe.id),
    {
      target: foe.id,
      affected: [3, 0, 2],
      friendly: [0, 2],
    },
  );
  for (const f of [hidden, dead, missing, { ...foe }])
    assert.throws(() => areaTargets(t, f, area), /可见/);
  t.b.fighters = t.b.fighters.filter((f) => f !== hidden && f !== dead);
  assert.deepEqual(areaPreview(t, area, true), p);
  t.visible.delete(down.id);
  assert.deepEqual(areaTargets(t, foe, area), [foe, actor]);
  t.visible.clear();
  assert.deepEqual(areaPreview(t, area, true).previews, []);
  assert.throws(() => areaTargets(t, foe, area), /可见/);
});

test("射程只限制所选中心；敌、友、自身分开处理，治疗不提示伤害，单体没有范围预览", () => {
  const { t, actor, prepare, add } = scene();
  const ally = add(0, 1, "友");
  const foe = add(1, 0);
  const far = add(2, 0);
  prepare(
    { range: 5, side: "enemy" },
    { effect: "heal", side: "ally" },
    { side: "self" },
    { radius: 0 },
  );
  const [enemy, healing, self, single] = spellOptions(t);
  assert.deepEqual(enemy.area, {
    damaging: true,
    previews: [{ target: foe.id, affected: [2, 3], friendly: [] }],
  });
  assert.deepEqual(healing.area?.previews[1], {
    target: ally.id,
    affected: [1, 0],
    friendly: [1, 0],
  });
  assert.equal(healing.area?.damaging, false);
  assert.deepEqual(self.area?.previews, [{ target: actor.id, affected: [0], friendly: [0] }]);
  assert.equal(single.area, undefined);
  assert.equal(single.shape, undefined);
  assert.throws(() => cast(t, ally, 0, 0), /阵营/);
  assert.throws(() => cast(t, far, 0, 0), /超出/);
  assert.deepEqual(t.b.log, []);
});

for (const edition of ["2014", "2024"] as const) {
  for (const shape of ["radius", "cube", "line", "cone"] satisfies AreaShape[]) {
    test(`${edition} ${shape}：真实回合预览与施法写卡名单一致，隐藏目标不进入预览和日志`, () => {
      const { t, actor, add, prepare } = scene(edition);
      const hidden = add(3, 0);
      t.visible.delete(hidden.id);
      const aim = add(2, 0);
      const friend = add(1, 0, "友");
      add(2, 1);
      add(-3, 0);
      const sides = { radius: "any", cube: "anyCube", line: "anyLine", cone: "anyCone" };
      prepare({ side: sides[shape] });
      const view = preview(t)!;
      const spell = view.spells[0];
      assert.equal(spell.target, "any");
      assert.equal(spell.shape, shape);
      const p = areaPreviewSchema.parse(spell.area);
      const row = p.previews.find((r) => r.target === aim.id)!;
      assert.ok(!JSON.stringify(view).includes(hidden.id));
      const ids = (indices: number[]) => indices.map((i) => view.targets[i].id);
      assert.deepEqual(ids(row.friendly), shape === "radius" ? [actor.id, friend.id] : [friend.id]);
      assert.throws(() => cast(t, hidden, 0, 0), /可见/);
      const damaged: string[] = [];
      t.patch = (card, patch) => {
        if (patch.damage === 3) damaged.push(card.id);
        Object.assign(card.values, patch);
      };
      cast(t, aim, 0, 0);
      assert.deepEqual(damaged, ids(row.affected));
      assert.ok(!t.b.log.join("").includes(hidden.name));
      assert.equal(t.cards.get(hidden.id)!.values.damage, 0);
    });
  }
}
