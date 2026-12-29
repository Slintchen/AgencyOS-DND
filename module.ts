import { encounters } from "./encounters.js";
import { contract, moduleId } from "./encounter-api.js";
import { defineModule, sdkVersion } from "@agencyos/module-sdk";
import { monster, registerMonsterTemplates } from "./monster.js";
import { registerArchive } from "./private-card.js";
import { registerLoot } from "./loot.js";
import type {
  ModuleContext,
  SheetKind,
  TacticalSource,
} from "@agencyos/module-sdk";
import { checks } from "./checks.js";
import { classes, classLevel } from "./classes.js";
import {
  fail,
  pb,
  rows,
  type Edition,
  type Part,
  type Values,
} from "./core.js";
import { armorWeight, gear } from "./gear.js";
import { magic } from "./magic.js";
import { origin, speed } from "./origin.js";
import { immobilized, vitality } from "./vitality.js";

type Instance = Pick<ModuleContext, "sheets" | "tactical" | "chat"> & {
  combat: Awaited<ReturnType<typeof encounters>>;
};

function walking(v: Values, edition: Edition, hp: number) {
  if (hp <= 0 || immobilized(v, edition)) return 0;
  const monk = classLevel(v, "monk");
  let feet = speed(v, edition);
  const armor = armorWeight(v);
  if (Number(v.speedOverride) < 0) {
    if (armor === "none" && !v.shield && monk >= 2) {
      feet += 10 + Math.floor((monk - 2) / 4) * 5;
    }
    if (armor !== "heavy" && classLevel(v, "barbarian") >= 5) feet += 10;
    if (armor !== "heavy" && edition === "2024" && classLevel(v, "ranger") >= 6)
      feet += 10;
  }
  const exhaustion = Number(v.exhaustion);
  if (exhaustion >= 6) return 0;
  if (edition === "2024") return Math.max(0, feet - exhaustion * 5);
  return exhaustion >= 5 ? 0 : exhaustion >= 2 ? Math.floor(feet / 2) : feet;
}

// No public action accepts a sheet ID. The SDK authorizes one seat and fences its updates.
function encounter(edition: Edition): Part {
  const costs = {
    spentAction: "动作",
    spentBonus: "附赠动作",
    spentReaction: "反应",
  };
  const choices = Object.entries(costs).map(([value, label]) => ({
    value,
    label,
  }));
  return {
    groups: [
      {
        id: "turn",
        label: "先攻与回合",
        hint: "遭遇面板自动排序和刷新回合。回合行动会结算目标并扣除消耗；单独使用桌卡上的攻击、施法仅作手动裁定，请勿重复操作。",
        fields: [
          {
            id: "initiativeRoll",
            label: "本次先攻",
            type: "integer",
            min: -999,
            max: 999,
            edit: "both",
          },
          ...choices.map(({ value, label }) => ({
            id: value,
            label: `已用${label}`,
            type: "boolean" as const,
            edit: "both" as const,
          })),
        ],
      },
      {
        id: "journal",
        label: "冒险日志",
        hint: "个人笔记也可由有秘密阅读权的主持查看。主持批注不会随检定和沙盘标记公开。",
        fields: [
          {
            id: "journal",
            type: "text",
            label: "个人笔记",
            multiline: true,
            maxLength: 4000,
            see: "owner",
          },
          {
            id: "dmNotes",
            type: "text",
            label: "主持批注",
            multiline: true,
            maxLength: 4000,
            see: "hosts",
            edit: "host",
          },
        ],
      },
    ],
    actions: [
      { id: "beginTurn", label: "开始角色回合", group: "turn", run: "both" },
      {
        id: "spend",
        label: "标记行动",
        group: "turn",
        run: "both",
        params: [
          { id: "cost", type: "choice", label: "消耗", options: choices },
          {
            id: "description",
            type: "text",
            label: "公开说明（可选）",
            maxLength: 120,
          },
        ],
      },
      {
        id: "ruling",
        label: "主持裁定",
        group: "turn",
        run: "host",
        hint: "向当前频道公开裁定，不改变其他角色的数值。",
        params: [
          {
            id: "decision",
            type: "text",
            label: "公开裁定内容",
            maxLength: 500,
          },
        ],
      },
    ],
    compute: () => ({}),
    async run({ action, sheet, params }) {
      if (action === "beginTurn")
        return {
          patch: {
            spentAction: false,
            spentBonus: false,
            spentReaction: false,
          },
          message: `开始回合（${edition}），刷新动作、附赠动作和反应。`,
        };
      if (action === "ruling") {
        const text = String(params.decision).trim();
        if (!text) fail("请填写要公开的裁定内容。");
        return { message: `主持裁定：${text}` };
      }
      const key = params.cost as keyof typeof costs;
      if (sheet.values[key])
        fail(`本回合已使用${costs[key]}。额外行动请先由主持确认并手动调整。`);
      const detail = String(params.description).trim();
      return {
        patch: { [key]: true },
        message: `使用${costs[key]}${detail ? `：${detail}` : "。"}`,
      };
    },
  };
}

const tacticalCards: TacticalSource<Instance> = async (
  { sheets },
  table,
  generic,
) => {
  if (!generic) return [];
  const seats = [
    ...generic.seats.map((s) => ({ ...s, npc: false })),
    ...generic.npcs.map((s) => ({ ...s, npc: true })),
  ];
  const cards = await Promise.all(seats.map((s) => sheets.get(s.sheetId)));
  return cards.flatMap((card, i) => {
    const seat = seats[i];
    if (!card || card.module !== table.module || card.ownerId !== seat.userId)
      return [];
    const hp = Number(card.computed.hp);
    return [
      {
        id: card.id,
        name: card.name,
        ...(seat.npc ? {} : { owner: seat.userId }),
        movement: Math.floor(Number(card.computed.walkFeet) / 5),
        down:
          hp <= 0 ||
          Boolean(card.values.knockedOut) ||
          rows(card.values, "conditions").some(
            (row) => row.kind === "unconscious",
          ),
        bars: [
          {
            name: "生命",
            current: hp,
            max: Number(card.computed.hpMax),
            color: "#A53931",
            see: seat.npc ? ("hosts" as const) : ("owner" as const),
          },
        ],
      },
    ];
  });
};

function rules(edition: Edition) {
  const parts: Part[] = [
    origin(edition),
    classes(edition),
    vitality(edition),
    checks(edition),
    gear(edition),
    magic(edition),
    encounter(edition),
    monster(),
  ];
  const handlers = new Map(
    parts.flatMap((part) => part.actions.map((a) => [a.id, part.run] as const)),
  );
  const kind: SheetKind = {
    id: `adventurer${edition}`,
    ruleSet: edition,
    label: `冒险者 · ${edition}`,
    seat: "required",
    hostSeat: true,
    limit: 50,
    groups: [
      {
        id: "overview",
        label: `远征手册 · ${edition}`,
        hint: "空白桌卡默认是 1 级剑盾战士。依次选择出身、职业，分配最终属性和熟练，调整护甲、武器与法术，保存后查看推导值。变更职业不会清除装备或已消耗资源，请自行复核。",
        fields: [
          { id: "summary", label: "战斗速览", type: "text", computed: true },
          {
            id: "proficiencyBonus",
            label: "熟练加值",
            type: "integer",
            computed: true,
          },
          {
            id: "walkFeet",
            label: "当前步速（英尺）",
            type: "integer",
            computed: true,
            hint: "已计职业移动特性、力竭及定身状态；沙盘每 5 英尺一格。",
          },
        ],
      },
      ...parts.flatMap((p) => p.groups),
    ],
    actions: parts.flatMap((p) => p.actions),
  };
  return {
    kind,
    edition,
    handlers,
    compute(values: Values) {
      const derived: Record<string, unknown> = {};
      for (const part of parts) Object.assign(derived, part.compute(values));
      const walkFeet = walking(values, edition, Number(derived.hp));
      return {
        ...derived,
        walkFeet,
        proficiencyBonus: pb(values),
        summary: `等级 ${values.level} · 生命 ${derived.hp}/${derived.hpMax} · 临时 ${values.tempHp} · AC ${derived.ac} · 先攻 ${values.initiativeRoll}`,
      };
    },
  };
}

export function dnd5e() {
  const id = moduleId;
  const [major, minor, patch] = sdkVersion.split(".").map(Number);
  const supportsBoard = major > 0 || minor > 3 || (minor === 3 && patch >= 8);
  const editions = [rules("2024"), rules("2014")];
  function forKind(kind: string) {
    const book = editions.find((entry) => entry.kind.id === kind);
    if (!book) fail("无法识别这张卡的规则版。");
    return book;
  }
  return defineModule<Instance>({
    id,
    name: "D&D · 远征手册",
    version: "1.12.0",
    contract,
    sdk: "0.3.7",
    routePrefixes: [`/${id}`],
    capabilities: [
      id,
      `${id}.encounter-v1`,
      `${id}.turn-actions-v1`,
      `${id}.monster-templates-v1`,
      `${id}.monster-actions-v1`,
      `${id}.monster-defenses-v1`,
      `${id}.dm-rulings-v1`,
      `${id}.encounter-roster-v1`,
      `${id}.advanced-encounter-v1`,
      `${id}.summons-v1`,
      `${id}.legendary-v1`,
      `${id}.npc-strategy-v1`,
      `${id}.difficulty-v1`,
      `${id}.spell-areas-v1`,
      `${id}.attunement-v1`,
      `${id}.loot-settlement-v1`,
      `${id}.loot-v1`,
      `${id}.scenario-studio-v1`,
      `${id}.pixel-dungeon-v1`,
      `${id}.nc-sa-v1`,
      `${id}.dnd-card-web-v1`,
      `${id}.dnd-card-create-v1`,
      `${id}.dnd-card-edit-v1`,
      `${id}.dungeon-overview-v1`,
      `${id}.multiclass-v1`,
      `${id}.archive-v1`,
      `${id}.card-sync-v1`,
      // Keep the minimum SDK compatible with installed 1.4 modules.
      ...(supportsBoard ? [`${id}.board-encounter-v1`] : []),
    ],
    card: { material: "pixel", accent: "#B97728" },
    tables: {
      openHosting: true,
      peerHosting: true,
      generic: {
        kind: "adventure",
        async started(instance, table) {
          await instance.chat.system(
            table.id,
            `远征开始 · ${table.ruleSet}。主持描述环境 → 玩家自由宣言 → 主持直接裁定或请玩家检定，再描述结果。遭遇战由主持开启。`,
          );
        },
      },
      features: { autoCombat: true, tacticalMap: true },
      tactical: {
        turns: ["ordered", "shared"],
        downVision: "none",
        downMove: "deny",
        exhaust: true,
      },
      tacticalCards,
    },
    dice: { freeRolls: true },
    sheets: {
      format: 1,
      language: "zh-CN",
      kinds: editions.map((book) => book.kind),
      compute(_instance, { kind, values }) {
        return forKind(kind).compute(values);
      },
      async run(instance, call) {
        const book = forKind(call.sheet.kind);
        if (call.table.ruleSet !== book.edition)
          fail("卡与本桌的规则版不一致。");
        await instance.combat.guard(call);
        const handler = book.handlers.get(call.action);
        if (!handler) fail("找不到该动作，请刷新角色卡。");
        const { patch, message } = await handler(call);
        if (patch && Object.keys(patch).length) {
          await instance.sheets.update(call.sheet.id, patch, {
            version: call.sheet.version,
          });
          instance.tactical?.invalidate(call.table.id);
          await instance.combat.changed(call.table);
        }
        await call.say(`${call.sheet.name} · ${message}`);
      },
    },
    async register(ctx) {
      const { sheets, tactical, chat } = ctx;
      registerMonsterTemplates(sheets);
      registerArchive(ctx);
      await registerLoot(ctx);
      return { sheets, tactical, chat, combat: await encounters(ctx) };
    },
  });
}
