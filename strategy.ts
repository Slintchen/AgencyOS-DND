import type { ModuleSheet } from "@agencyos/module-sdk";
import { z } from "zod";
import { chooseTarget, type Battle, type Fighter } from "./battle.js";
import { fail } from "./core.js";
import { canStrike, weapon } from "./strikes.js";
import type { Turn } from "./turn.js";

const strategy = z.enum(["nearest", "weakest", "strongest", "farthest"]);
type Strategy = z.infer<typeof strategy>;
const choices: Record<Strategy, { name: string; description: string }> = {
  nearest: { name: "就近攻击", description: "优先最近的敌手，等距抽签。" },
  weakest: {
    name: "追击弱敌",
    description: "射程内优先当前生命最低者，同生命时选最近者，等距抽签。",
  },
  strongest: {
    name: "迎击强敌",
    description: "射程内优先当前生命最高者，同生命时选最近者，等距抽签。",
  },
  farthest: { name: "远端压制", description: "优先主手射程内最远的敌手，等距抽签。" },
};

const version = z.int().nonnegative();
export const strategyCommand = z.strictObject({
  op: z.literal("strategy"),
  version,
  boardVersion: version.optional(),
  target: z.uuid(),
  cardVersion: version,
  strategy,
});
export const strategyResponse = z.strictObject({
  options: z
    .array(z.strictObject({ id: strategy, name: z.string(), description: z.string() }))
    .max(4),
  npcs: z
    .array(
      z.strictObject({
        id: z.uuid(),
        cardVersion: version,
        strategy,
        decision: z.string().optional(),
      }),
    )
    .max(40),
});

// Keep only the last decision per NPC. Reasons may identify hidden combatants:
// they belong in the host projection, never in battle narration or dice labels.
export type StrategyState = Record<string, { strategy: Strategy; decision?: string }>;

export function strategyView(
  b: Battle,
  cards: Map<string, ModuleSheet>,
): z.infer<typeof strategyResponse> {
  return {
    options: strategy.options.map((id) => ({ id, ...choices[id] })),
    npcs: b.fighters.flatMap(({ id, npc }) => {
      const card = cards.get(id);
      if (!npc || !card) return [];
      const { strategy = "nearest", decision } = b.strategy?.[id] ?? {};
      return [{ id, cardVersion: card.version, strategy, ...(decision ? { decision } : {}) }];
    }),
  };
}

export function clearStrategy(b: Battle, id: string) {
  if (b.strategy) delete b.strategy[id];
}

export function setStrategy(
  b: Battle,
  cards: Map<string, ModuleSheet>,
  cmd: z.infer<typeof strategyCommand>,
) {
  if (!b.current || !b.paused) fail("请先暂停战斗，再调整 NPC 战术。");
  if (!b.fighters.some((f) => f.id === cmd.target && f.npc)) fail("只能为参战的 NPC 调整战术。");
  if (
    cards.get(cmd.target)?.version !== cmd.cardVersion ||
    (b.board && cmd.boardVersion === undefined)
  )
    fail("请刷新后核对 NPC 卡与沙盘版本。");
  if (cmd.strategy === "nearest") clearStrategy(b, cmd.target);
  else (b.strategy ??= {})[cmd.target] = { strategy: cmd.strategy };
}

export function strategyTarget(t: Turn, followUp = false): Fighter | undefined {
  const { b, actor, visible, cards } = t;
  if (b.mode !== "npc" || !actor.npc || !visible.has(actor.id) || !canStrike(t)) return;
  const id = b.strategy?.[actor.id]?.strategy ?? "nearest";
  const explain = (text: string) => {
    (b.strategy ??= {})[actor.id] = {
      strategy: id,
      decision: `第 ${b.round} 轮 · ${choices[id].name}${followUp ? "（追加攻击）" : ""}：${text}`,
    };
  };
  const range = weapon(t).range;
  const feet = (f: Fighter) => 5 * Math.max(Math.abs(f.x - actor.x), Math.abs(f.y - actor.y));
  const enemies = b.fighters.filter(
    (f) =>
      f.faction !== actor.faction && !f.dead && f.hp > 0 && visible.has(f.id) && cards.has(f.id),
  );
  const inRange = enemies.filter((f) => feet(f) <= range);
  // No second move or pause for an extra attack. Keep the last actual choice.
  if (followUp && !inRange.length) return;
  if (!enemies.length) {
    explain("没有可见且生命大于零的敌手。");
    return;
  }

  // Only narrow the pool of legal strikes. When none are possible, automation
  // needs the nearest enemy for its existing approach / board pause path.
  let pool = enemies;
  let reason = "距离最近";
  if (inRange.length && id !== "nearest") {
    const score = (f: Fighter) => (id === "farthest" ? feet(f) : id === "weakest" ? -f.hp : f.hp);
    const best = Math.max(...inRange.map(score));
    pool = inRange.filter((f) => score(f) === best);
    reason =
      id === "farthest"
        ? "射程内距离最远"
        : `射程内当前生命最${id === "weakest" ? "低" : "高"}（${Math.abs(best)} 点）${pool.length > 1 ? "，同生命就近" : ""}`;
  }
  let tie = "";
  const target = chooseTarget({ ...b, fighters: pool }, actor, (n) => {
    if (b.board && !inRange.length) return 0;
    tie = `，${n} 人等距抽签`;
    return t.roll(`1d${n}`, "等距敌手抽签") - 1;
  });
  if (!target) return;
  const distance = `${target.name}（${feet(target)} 尺）`;
  if (inRange.length) explain(`${reason}${tie}，选择${distance}。`);
  else if (b.board) explain(`主手射程 ${range} 尺内无敌手，暂停等待主持移动或接管。`);
  else explain(`主手射程 ${range} 尺内无敌手${tie}，尝试接近最近的${distance}。`);
  return target;
}
