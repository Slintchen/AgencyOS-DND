import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  createSheetStore,
  type GenericTable,
  type SheetReader,
  type SheetStoreOptions,
  type StoredSheet,
} from "@agencyos/module-sdk";
import { sheetTemplateOf } from "@host/sheets";
import { rows } from "../core.js";
import dnd5e from "../index.js";
import { registerMonsterTemplates } from "../monster.js";

// Keep only the SDK's collection I/O in memory. It checks the fields, computes the
// sheet, assigns row IDs, handles replay and projects the result for each reader.
function monsterSheets() {
  const docs: StoredSheet[] = [];
  const collection = {
    find: ({ ownerId, kind }: Pick<StoredSheet, "ownerId" | "kind">) => ({
      toArray: async () => docs.filter((d) => d.ownerId === ownerId && d.kind === kind),
    }),
    findOne: async ({ _id, ownerId, operationId }: Partial<StoredSheet>) =>
      docs.find((d) =>
        _id ? d._id === _id : d.ownerId === ownerId && d.operationId === operationId,
      ) ?? null,
    insertOne: async (doc: StoredSheet) => docs.push(structuredClone(doc)),
    findOneAndUpdate: async (
      { _id, version }: Pick<StoredSheet, "_id" | "version">,
      { $set }: { $set: Partial<StoredSheet> },
    ) => {
      const doc = docs.find((d) => d._id === _id && d.version === version);
      return doc ? Object.assign(doc, structuredClone($set), { version: version + 1 }) : null;
    },
  };
  const unused = () => assert.fail("Unexpected sheet platform call");
  const store = createSheetStore({
    module: dnd5e,
    template: sheetTemplateOf(dnd5e.sheets, true),
    storage: { collection: () => collection } as unknown as SheetStoreOptions["storage"],
    platform: {
      names: async () => new Map(),
      changed: () => {},
      log(error) {
        throw error;
      },
      currentWork: () => undefined,
      withWork: unused,
      extendWork: unused,
      roll: unused,
      say: unused,
      table: unused,
    },
    instance: () => ({}),
  });
  let provider = store.provider;
  registerMonsterTemplates({
    provider,
    get: store.get,
    use(wrapped) {
      provider = wrapped;
    },
  });
  return provider;
}

function reader(id: string, host: boolean): SheetReader {
  const table = { id: "table", title: "雾港", status: "active" } as GenericTable;
  const access = { host, member: !host, played: !host, secrets: host, viewer: true };
  return {
    user: { id, displayName: id, email: `${id}@dnd5e.test`, role: "player" },
    seating: async (ids) =>
      new Map(ids.map((key) => [key, [{ table, access, seat: "npc" as const }]])),
  };
}

for (const year of ["2014", "2024"]) {
  test(`${year}: SDK rejects unknown damage types and defense effects`, async () => {
    const provider = monsterSheets();
    const dm = reader("dm", true);
    for (const [row, message] of [
      [{ damageType: "Fire", effect: "immune" }, /monsterDefenses[\s\S]*damageType/],
      [{ damageType: "fire", effect: "absorb" }, /monsterDefenses[\s\S]*effect/],
    ] as const) {
      await assert.rejects(
        provider.create(dm, {
          module: dnd5e.id, kind: `adventurer${year}`, name: "灯塔守卫",
          values: { monsterNpc: true, monsterDefenses: [row] },
        }),
        { name: "ZodError", message },
      );
    }
  });

  test(`${year}: SDK creates independent NPCs and protects template fields`, async () => {
    const provider = monsterSheets();
    const dm = reader("dm", true);
    const player = reader("player", false);
    const base = { module: dnd5e.id, kind: `adventurer${year}` };
    const { view: source } = await provider.create(dm, {
      ...base,
      name: "巡灯人",
      values: {
        monsterNpc: true,
        classId: "fighter",
        level: 1,
        con: 12,
        hpAdjustment: 7,
        damage: 5,
        conditions: [{ kind: "prone", notes: "摔倒" }],
        monsterRecharge: [{ name: "雾灯", ready: false }],
        monsterMultiattack: true,
        monsterLegendary: true,
        monsterLair: true,
        monsterFlame: true,
        monsterFlameReady: false,
        monsterDefenses: [{ damageType: "fire", effect: "immune" }],
        monsterActions: "暗号响起时点灯",
        spentAction: true,
        journal: "私人行程",
        gp: 11,
      },
    });
    assert.equal(source.values.hp, 13);
    const copy = (name: string) => ({
      ...base,
      name,
      values: { monsterTemplateId: source.id },
      operationId: randomUUID(),
    });
    const request = copy("甲");
    const { view: a } = await provider.create(dm, request);
    const { view: b } = await provider.create(dm, copy("乙"));
    assert.notEqual(a.id, b.id);
    const ids = new Set([rows(source.values, "monsterRecharge")[0].id]);
    const defenseIds = new Set([rows(source.values, "monsterDefenses")[0].id]);
    assert.equal(source.values.monsterFlameReady, false);
    for (const { values } of [a, b]) {
      assert.equal(values.monsterTemplateId, source.id);
      assert.equal(values.monsterActions, source.values.monsterActions);
      assert.equal(values.monsterMultiattack, true);
      assert.equal(values.monsterLegendary, true);
      assert.equal(values.monsterLair, true);
      assert.equal(values.monsterFlame, true);
      assert.equal(values.monsterFlameReady, true);
      const defenses = rows(values, "monsterDefenses");
      assert.equal(defenses.length, 1);
      assert.equal(typeof defenses[0].id, "string");
      assert.deepEqual(defenses[0], { id: defenses[0].id, damageType: "fire", effect: "immune" });
      defenseIds.add(defenses[0].id);
      assert.deepEqual([values.spentAction, values.journal, values.gp], [false, "", 0]);
      assert.deepEqual([values.hp, values.hpMax, values.conditions], [18, 18, []]);
      const charges = rows(values, "monsterRecharge");
      assert.equal(charges.length, 1);
      assert.equal(typeof charges[0].id, "string");
      assert.deepEqual(charges[0], { id: charges[0].id, name: "雾灯", ready: true });
      ids.add(charges[0].id);
    }
    assert.equal(ids.size, 3);
    assert.equal(defenseIds.size, 3);
    const replay = await provider.create(dm, request);
    assert.equal(replay.created, false);
    assert.equal(replay.view.id, a.id);

    const publicView = await provider.read(player, a.id);
    assert.equal(publicView.values.hp, 18);
    for (const key of [
      "monsterTemplateId", "monsterRecharge", "monsterActions", "monsterDefenses",
      "monsterMultiattack", "monsterFlame", "monsterFlameReady",
      "monsterLegendary", "monsterLair",
    ]) {
      assert.ok(!Object.hasOwn(publicView.values, key));
      assert.ok(!publicView.editable.includes(key));
    }
    assert.doesNotMatch(JSON.stringify(publicView), /雾灯|暗号响起时点灯/);
    for (const values of [
      { monsterRecharge: [] }, { monsterDefenses: [] }, { monsterMultiattack: false },
      { monsterFlame: false }, { monsterFlameReady: false },
      { monsterLegendary: false }, { monsterLair: false },
    ]) {
      await assert.rejects(provider.update(player, a.id, { values }), { code: "SHEET_FIELD_FORBIDDEN" });
    }
    const changed = await provider.update(dm, a.id, {
      version: a.version,
      values: {
        damage: 6,
        conditions: [{ kind: "stunned", notes: "" }],
        monsterFlameReady: false,
        monsterDefenses: [{ ...rows(a.values, "monsterDefenses")[0], effect: "vulnerable" }],
      },
    });
    assert.deepEqual([changed.values.hp, changed.values.incapacitated], [12, true]);
    assert.equal(rows(changed.values, "monsterDefenses")[0].effect, "vulnerable");
    assert.equal(changed.values.monsterFlameReady, false);
    assert.equal(rows(changed.values, "monsterRecharge")[0].ready, true);
    const manual = await provider.update(dm, a.id, {
      version: changed.version,
      values: { monsterRecharge: [{ ...rows(a.values, "monsterRecharge")[0], ready: false }] },
    });
    assert.equal(rows(manual.values, "monsterRecharge")[0].ready, false);
    assert.equal(manual.values.monsterFlameReady, false);
    assert.deepEqual((await provider.read(dm, b.id)).values, b.values);
    assert.deepEqual((await provider.read(dm, source.id)).values, source.values);
    await provider.update(dm, source.id, { values: { hpAdjustment: 10 } });
    assert.equal((await provider.read(dm, b.id)).values.hpMax, 18);
    assert.equal((await provider.create(dm, copy("丙"))).view.values.hpMax, 21);
    await assert.rejects(provider.create(dm, request), { code: "SHEET_OPERATION_CONFLICT" });
    await assert.rejects(
      provider.create(dm, { ...request, values: { ...request.values, damage: 1 } }),
      { code: "DND5E_TEMPLATE_INPUT" },
    );
    const other = year === "2014" ? "adventurer2024" : "adventurer2014";
    const unavailable = { code: "DND5E_TEMPLATE_NOT_FOUND", status: 404 };
    await assert.rejects(provider.create(dm, { ...copy("错版"), kind: other }), unavailable);
    await assert.rejects(provider.create(player, copy("他人的卡")), unavailable);
    await assert.rejects(
      provider.create(dm, { ...copy("已删除"), values: { monsterTemplateId: randomUUID() } }),
      unavailable,
    );
    const { view: pc } = await provider.create(dm, { ...base, name: "冒险者" });
    await assert.rejects(
      provider.create(dm, { ...copy("非 NPC"), values: { monsterTemplateId: pc.id } }),
      unavailable,
    );
  });

  test(`${year}: a quick NPC without recharge fields keeps its combat profile and class levels`, async () => {
    const provider = monsterSheets();
    const dm = reader("dm", true);
    const base = { module: dnd5e.id, kind: `adventurer${year}` };
    const { view: npc } = await provider.create(dm, {
      ...base, name: "渡口守卫",
      values: {
        monsterNpc: true, level: 4, multiclass: [{ classId: "wizard", level: 1 }],
        armor: "custom", customAc: 14, shield: false, speedOverride: 0,
        mainWeapon: "club", dex: 17, initiativeAdjustment: -2,
      },
    });
    const { view: copy } = await provider.create(dm, {
      ...base, name: "桥头守卫", values: { monsterTemplateId: npc.id },
    });
    for (const key of ["hpMax", "ac", "initiative", "walkFeet", "mainAttack", "level"])
      assert.equal(copy.values[key], npc.values[key]);
    assert.deepEqual(copy.values.monsterRecharge, []);
    for (const { values } of [npc, copy]) {
      assert.equal(values.monsterMultiattack, false);
      assert.equal(values.monsterFlame, false);
      assert.equal(values.monsterFlameReady, true);
      assert.deepEqual(values.monsterDefenses, []);
    }
    const [job] = rows(copy.values, "multiclass");
    assert.deepEqual([job.classId, job.level], ["wizard", 1]);
    assert.notEqual(job.id, rows(npc.values, "multiclass")[0].id);
  });
}
