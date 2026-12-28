# AgencyOS-DND｜远征手册 · 开发交接

## DND-03 / 04 怪物动作与伤害防御（2026-12-28）

- **基线**　DND-02 已快进合入本地 `main`（`697a1e355c5bfd414f7d1f80ba6853ef7c2c816b`）。`feat/monster-combat` 从此开发 1.9.0。宿主 `abc2d7e49af4b0e16bc4663665510c5b3b197d36`，SDK 0.3.14，Node 24.22.1，上游仍为 `e48c8e1a993fd4210e4f3b8a417d2c50afe1e449`。
- **模块**　[动作](monster-actions.ts)只接受显式配置，限主持在手动模式操作快速 NPC。[防御](damage.ts)按伤害类型处理免疫、抗性、易伤，复用[主手结算](strikes.ts)和[法术豁免](combat-spells.ts)。半自动仍只用主手。充能只在真实进入自身回合时检查，开关和防御随模板复制，消耗状态不复制。没有解析图鉴正文、条件抗性、传奇或巢穴动作。
- **宿主接入**　不改平台仓库。请在手动模式的主持回合面板检测 `dnd5e.monster-actions-v1`，仅在有 `turn.monsterActions` 时显示动作、距离和可用状态。选敌后按[请求示例](README.zh-CN.md#怪物动作与伤害防御190)提交 `monster`，冲突先重读。`dnd5e.monster-defenses-v1` 由模块计算，客户端不传伤害。不向玩家展示 NPC 配置，旧客户端保留主手攻击和手动裁定。
- **验证**　类型检查、224 项单测、4 项隔离数据库契约集成测试通过。[双版实桌](test/fifth.test.ts)覆盖 2014 棋盘版本、免疫，2024 无棋盘易伤和已扣充能却丢失写入确认后的补写，以及越权、暂停、重试与掷骰次数。该宿主无 `visibleTokens`，绑定棋盘仍由主持代办。未测试管理员升级或平台新按钮。
- **本地包**　4,581,183 字节，SHA-256 `c8a5b55c975ec4010e3087e447a9ad8642b9844d63a0804d4c092694e49a1920`。已解包加载入口，核验双版字段、能力、契约与文档请求。未推送、未部署。

## DND-02 图鉴转换（2026-12-28）

- **基线与范围**　`feat/bestiary-conversion` 从 `d71545e` 开发，模块 1.8.0。随包图鉴在[转换与核对](card-library/archive.js)中区分可查阅与可选用；[使用说明](README.zh-CN.md#图鉴建卡核对180)。继续使用 `dnd5e.archive-v1` 的 12 个字段，版次在消息外层。动作提示只留在阅读器，主持手填的备注由原表单处理。没有更换上游、修改宿主或自动结算特殊动作。
- **验证**　Node 24.22.1，宿主 `abc2d7e49af4b0e16bc4663665510c5b3b197d36`，SDK 0.3.14，固定上游 `e48c8e1a993fd4210e4f3b8a417d2c50afe1e449`。类型检查、187 项单测及 3 项隔离库契约集成测试通过。集成测试需宿主同时包含 Web 的图鉴接收器及快速 NPC 建卡函数；用两版自制条目分别经真实接收器、表单转换和建卡 API 生成模板，再复制并入桌。该宿主缺少 `visibleTokens`，仍由主持代办。
- **安装包**　ZIP 4,576,240 字节，SHA-256 `b13d1f0e5146729f4a454132999220d1f6ffb0df78c14aa130b65aa0c7080fcb`。Chromium 读取包内网页，用本地样例替代外部请求，验证 2024 桌面、2014 窄屏键盘选用及 2024 窄屏条件 AC 拦截。未用真实外部图鉴、未通过管理员升级安装，浏览器与实桌分别验收。

## DND-01 交付记录（2026-12-26）

模块 `dnd5e` 1.7.0 在 `feat/monster-profile` 分支完成，代码及测试提交为 `e7b1f6ad8b7b3936cdb452d9e149810cc9fb64ff`。下文保留原 1.6.0 交接基线。

- **接入**　模块声明 `dnd5e.monster-templates-v1`。用本人同版快速 NPC 的 ID 建卡，见 [README 的请求示例](README.zh-CN.md#怪物模板与实例170)。沿用原卡种和入桌接口。充能由主持手动标记，图鉴转换、自动充能和宿主棋子盒新按钮留在后续任务。
- **实测**　Node 24.14.0、npm 11.9.0、一次性本机 MongoDB 8.0.34。类型检查、183 项单测、2 项实桌集成和 ZIP 构建通过。经隔离宿主管理接口安装 1.6.0，再升级到 1.7.0 并重载，两版旧 NPC 均保留生命和原座位。各版从旧卡创建甲、乙，两只与原卡同桌开战。甲受伤、震慑、耗尽充能后，乙仍满血且充能可用，原卡保持原值，玩家看不到怪物秘密备注。随包网页返回 HTTP 200，未做浏览器交互验收。
- **宿主**　`ff79cdee6ed04a9f0c2564c5e810668de4de9c73`，平台 `1.0.1-rc.3`，API `1.57.0`，SDK `0.3.13`。此提交未提供 `visibleTokens`，绑定棋盘时已验证拒绝玩家操作及主持代办。玩家可见目标攻击路径使用模拟视野接口做单测。
- **构建**　上游 `e48c8e1a993fd4210e4f3b8a417d2c50afe1e449`。本次 1.7.0 ZIP 为 4,573,356 字节，SHA-256 `d244ce220d02913a4dba6cca1fdd42a4a8ffeefad68f3e38a7d2c5d79f6dfe8e`。

## 原始交接

**交接日期：2026-12-26　｜　模块：`dnd5e` 1.6.0　｜　规则：D&D 5e 2014 / 2024**

接手的是[独立模块仓库](https://github.com/Slintchen/AgencyOS-DND)，不是 AgencyOS 主平台。**先在自己的环境复现 1.6.0，再从怪物模板做起。** 不需要等主线开发者腾出时间，也不需要生产账号、数据库或服务器权限。

| 接手时要知道的事 | 当前结论 |
| --- | --- |
| 从哪里开始 | `main` 已推送至 [9f01c08](https://github.com/Slintchen/AgencyOS-DND/commit/9f01c082a476a99c799ac69660e9569e8d5575c7)。这是代码基线，不是发布标签或生产版本。 |
| 已经能做什么 | 双版建卡与核对、图鉴加怪、手动或半自动遭遇、棋盘点选攻击和施法、部分职业与子职效果、桌内掉落与交易。 |
| 设计原则 | 系统负责计算、记录和提醒，DM 负责最终裁定。遇到没建模的规则，保留手动路径；权限、隐私、版本隔离和防重复结算不能放松。 |
| 谁改什么 | DND 维护者负责规则、模块接口、随包网页、测试和打包。宿主团队负责通用 SDK、平台网页、棋盘和部署。跨仓需求按第 5 节交接。 |
| 交接不包含什么 | 不代表已开放外部服务、转移仓库所有权或授权发布。接收人需另有仓库访问权限；分发源码、安装包或提供联网使用前先看第 7 节。 |

## 1. 第一天：从干净目录复现

准备 Git、Node.js 22.12+、npm。**构建安装包**需要固定版上游车卡源码；**类型检查和测试**还需要一份已按宿主说明装好依赖的 AgencyOS 源码副本，不能只拿线上 API 地址。建议两仓平级，使用自己的副本，不切换他人工作树。

### 1.1 克隆和构建（PowerShell）

以下命令假设当前目录中已有 `AgencyOS`，没有同名 `AgencyOS-DND` 目录。逐行执行，失败先停下排查。

```powershell
git clone https://github.com/Slintchen/AgencyOS-DND.git
Set-Location AgencyOS-DND
git switch -c feat/monster-profile 9f01c082a476a99c799ac69660e9569e8d5575c7
git submodule update --init --recursive
git submodule status
git -C upstream rev-parse HEAD
npm ci
npm ci --prefix upstream --ignore-scripts
npm run build
Get-FileHash .\dist\dnd5e.zip -Algorithm SHA256
```

- `upstream` 固定为 [FullPeople/DND-card-web @ e48c8e1](https://github.com/FullPeople/DND-card-web/tree/e48c8e1a993fd4210e4f3b8a417d2c50afe1e449)。核对完整 SHA，不能用上游最新分支替代。如果接手时 `main` 已有后续提交，先复现上述基线，正式开发时再从最新确认过的基线另开分支。
- **旧机器注意**：交接时原工作区内有 `upstream` 源码和依赖，但无 `upstream/.git`，子模块状态前缀为 `-`。这不证明目录内容等于固定提交。若提示目录非空，不要清空、覆盖或强制重置；保留原目录，用新克隆复现。
- 构建先生成 `dist/dnd-card/`，再打出**一个** `dist/dnd5e.zip`。`npm run card` 只在本机 5183 端口预览已构建的车卡网页，不提供宿主登录、入桌和战斗服务。不要手改 `dist`。
- 上次实测包为 4,570,452 字节，SHA-256 `d5e5c283763938b9da80c5c159968b4b6ec9f60c9ae3817f4042c4a138b3a297`。仅用于辨认那份包；新构建记录自己的环境与摘要，不能仅凭大小认定同版。

### 1.2 检查和实桌测试

```powershell
$env:AGENCYOS_ROOT = (Resolve-Path ..\AgencyOS).Path
git -C $env:AGENCYOS_ROOT rev-parse HEAD
npm run typecheck
npm test
```

`check.mjs` 将 `@agencyos/module-sdk` 和 `@host/app` 映射到宿主源码。遇到找不到 SDK、类型不符或地图目标为空，先核对目录、宿主依赖及第 5 节能力，不要改用另一份 SDK 或去掉视野检查。

仅当**自己已启动并确认**一次性本机 MongoDB 后运行下列命令。示例端口可替换，不是现成服务。不要指向日常开发、共享预览或生产库。

```powershell
$env:TEST_MONGODB_URI = 'mongodb://127.0.0.1:37659'
npm run test:integration
Remove-Item Env:TEST_MONGODB_URI
```

`test/fifth.test.ts` 启动隔离宿主、注册临时账号，使用随机 `triangle_dnd5e_…` 数据库，结束时删除该测试库。脚本不会替你启动或关闭 MongoDB 进程。它直接加载源码，**不能替代安装 ZIP 的验收**。

## 2. 跑通一桌：怎样判断接手成功

在个人隔离宿主上，平台管理员审查服务端代码与随包网页后，上传 ZIP、确认信任并重载。准备一名主持和两名玩家，用不同浏览器会话登录，避免权限串用。完整操作见[中文使用说明](README.zh-CN.md)。

| 操作 | 预期结果 |
| --- | --- |
| 新建 2024 桌，玩家带同版卡入座，再尝试使用 2014 卡 | 同版可用，错版拒绝；旧卡本身没有被改版。另开 2014 桌复核。 |
| 招募时启用战棋，将玩家和敌对 NPC 放在同一场景、相邻且不重叠的格子，开桌后手动开战 | 主持可推进先攻。棋盘移动额度与战斗先攻是两件事。 |
| 轮到玩家，点敌方棋子，核对后攻击；再用旧页面重复提交 | 点选不掷骰；确认后才结算。过期操作应被拒绝，不能再扣资源。让另一玩家试操作，不应获得该角色控制权。 |
| 让有法术位、已准备火球术的角色施法；让自己也在范围内 | 对符合条件的可见参战者分别作豁免，成功减半，可能伤及自己。检查生命、法术位和行动标记，不要再用桌卡按钮重复结算。 |
| 主持放入琥珀、银币，分配银币给乙；甲拾取琥珀并向乙交换，乙接受 | 双方各得一件，库存总量不变；取消或重复接受不能复制物品；永久角色卡背包未变。 |
| 主持暂停、手动裁定、恢复、退战 | 暂停不丢先攻；退战不删棋、不结束团。普通玩家看不到主持秘密及他人的完整原稿。 |

**已有证据，不是对当前宿主主线的保证**：1.6.0 提交前模块类型检查及 177 项单测通过；开发期双版实桌集成 1/1 通过。配套宿主当时 Web 385/385，服务端契约 343 通过、1 项外部 Dice! 测试跳过。最终 ZIP 在隔离环境完成三账号 2024 浏览器验收，覆盖职业特性、棋盘攻击、范围施法、掉落、分配、拾取和双向交换。浏览器脚本不在本仓库，以上表格是可复现的人工验收路径。换宿主版本后要重新核对。

## 3. 代码怎么找

先读 [入口](index.ts) → [模块注册](module.ts) → [对应实桌用例](test/fifth.test.ts)，再按任务进入下表。不要从上游整个源码树开始读。

| 要改的内容 | 优先看 | 对应测试或注意点 |
| --- | --- | --- |
| 模块加载、规则版、能力声明 | [module.json](module.json)、[module.ts](module.ts)、[package.mjs](package.mjs) | 一个模块两种卡：`adventurer2014`、`adventurer2024`。旧 `fifth` / `fifth-2024` 不会自动迁移。 |
| 角色工坊、档案馆、图鉴 | [card.mjs](card.mjs)、[card-design.mjs](card-design.mjs)、[card-library.mjs](card-library.mjs)、[card-dungeon.css](card-dungeon.css) | 构建期适配上游；遇到 `Check upstream:` 先查锁定提交和匹配点，不能直接跳过断言。 |
| 原稿与桌卡互转、私有备份 | [card-bridge.js](card-bridge.js)、[card-seed.js](card-seed.js)、[private-card.ts](private-card.ts) | `test/card-*.test.*`；本机原稿、桌卡、云端私有原稿是三个对象。 |
| 属性、检定、职业、装备、生命与休息 | [origin.ts](origin.ts)、[checks.ts](checks.ts)、[classes.ts](classes.ts)、[gear.ts](gear.ts)、[vitality.ts](vitality.ts) | `test/fifth-*.test.ts`，修改共有计算时至少覆盖两个版次和兼职边界。 |
| 怪物、参战者和 NPC 行为 | [monster.ts](monster.ts)、[battle.ts](battle.ts)、[battle-board.ts](battle-board.ts)、[automation.ts](automation.ts) | [怪物](test/fifth-monster.test.ts)、[棋盘](test/fifth-board.test.ts)、[遭遇](test/fifth-battle.test.ts) |
| 回合动作和结算 | [encounter-api.ts](encounter-api.ts) → [encounters.ts](encounters.ts) → [turn.ts](turn.ts) → [strikes.ts](strikes.ts)、[talents.ts](talents.ts) | [攻击](test/strikes.test.ts)、[特性](test/talents.test.ts)；新增操作同时改输入校验、响应契约和授权。 |
| 法术配置、费用与效果 | [magic.ts](magic.ts)、[combat-spells.ts](combat-spells.ts) | [法术](test/fifth-magic.test.ts)、[战斗施法](test/combat-spells.test.ts)；桌卡辅助掷骰与遭遇结算不是同一路径。 |
| 战利品与冒险总览 | [loot-api.ts](loot-api.ts)、[loot.ts](loot.ts)、[overview.ts](overview.ts) | [交易](test/loot.test.ts)、[总览](test/fifth-overview.test.ts)；不要从次数统计推断完整战役历史。 |

## 4. 修改前必须保住的行为

模块路由以下均省略 `/api/v1/dnd5e`。以**已加载模块**的宿主 OpenAPI 为准，平台静态快照不等于所有外挂模块接口。

- **遭遇** `GET/POST /tables/{id}/encounter`：通过 `ctx.storage` 访问 `dnd5eEncounters`。检查桌状态、成员、当前操作者和视野后才结算。`strike`、`cast`、`talent` 携带 `version`、`actor`、`cardVersion`；绑定棋盘还要 `boardVersion`。冲突后重读再核对，不能直接重放动作。
- **失败恢复**：先在草稿中计算，把遭遇状态、`pending` 卡片补丁和 `_pendingDice` 掷骰草稿按版本条件写入，再结算骰子和卡片。这不是跨集合事务。若卡被别人改过，部分效果可能未写入；系统切手动并记录提示。主持核对生命和回合标记，不要清空待处理记录或重复施法。详见 [settle](encounters.ts#L286-L345)。
- **战利品** `GET/POST /tables/{id}/loot`：`dnd5eLoot` 每桌独立版本。报价不预扣，接受时同一次写入完成双方交割。仅主持可看全桌库存；普通玩家只看自己库存与相关报价。不能把桌内物品直接当作永久卡资产。
- **私有原稿** `GET/PUT /sheets/{id}/original`：`dnd5eOriginals` 仅卡主可读写，主持也不能代读。显式上传，整个请求最多 8 MiB，校验 `version` 与 `sheetVersion`。清除仍保留版本；恢复新建副本，不能覆盖本机原稿。不要把原稿、笔记或图片塞进公共投影、日志和测试夹具。
- **规则边界**：当前范围以棋子为中心，每格 5 尺，斜走也按一格。未建模的掩护、特殊反应、复杂子职和自定义效果交由 DM。不要把图鉴描述、动作备注或玩家输入当作可执行规则。

## 5. 与 AgencyOS 主线的分工

**先验证能力，再提协作请求。** 1.6.0 声明最低 SDK `0.3.7`；`0.3.8` 起有棋盘读取，`0.3.9` 起有 `ctx.tactical.visibleTokens`。最低可安装版本不等于功能完整。宿主在独立迭代；不要假定它的 `main` 已包含当时配套的 Web 和 SDK。

1. **模块团队直接做**：规则数据、怪物模板、结算逻辑、模块路由和校验、模块随包页面、双版测试与 ZIP。使用 SDK 和模块存储，不直连宿主业务集合。
2. **出现联调问题先定位**：核对宿主提交、SDK、模块版本、`GET /api/v1/protocol` 中的 `dnd5e.board-encounter-v1`、`dnd5e.turn-actions-v1`、`dnd5e.loot-v1`，再查实际接口与页面。能安装但没有按钮，先确认 Web 是否接入；地图下玩家没有目标，先确认 `visibleTokens`、版本和视野。绝不能把主持全图退回给玩家。
3. **确需主线配合**：平台桌内面板、棋子盒、地图覆盖层、SDK 新能力。先独立完成模块接口和测试，保留旧宿主降级路径。一次性提供下面的小单，不把整个功能交回主线，也不要直接改对方的工作树。

```text
期望用户操作 / 当前阻塞：
模块分支与提交 / 复现用宿主提交 / SDK / 规则版：
最小能力或页面改动 / 请求及响应示例（虚构数据）：
主持与玩家分别可见什么 / 旧宿主如何降级：
模块侧已通过的测试 / 对方只需验证的步骤：
```

## 6. 建议的首个迭代：怪物与主持裁定（尚未立项）

**建议首个 PR 只做 DND-01。** 当前快速 NPC 使用 1 级战士模板，挑战等级主要用于记录，特殊动作是备注。选择图鉴怪物不等于导入了完整战斗行为。优先解决主持重复录入，不要在同一批更换 SDK、升级上游、改造棋盘。

| 顺序 | 交付与验收 | 协作边界 |
| --- | --- | --- |
| DND-01 怪物模板和实例 | 在模块内区分共享模板与单只怪物的生命、状态、充能。用自制样例生成两只，伤害其中一只不影响另一只；旧 NPC 可照常开战，秘密备注不对玩家公开。 | 可独立做模型、兼容读取及测试，先不引入新卡种。 |
| DND-02 图鉴转换 | 明确版次与来源，只映射可信字段；缺失或无法表达的动作保留给 DM 核对。 | 模块侧先做纯转换；若棋子盒需多传字段，再约定接口。 |
| DND-03 / 04 动作与防御 | 先做一组多重攻击、一项充能能力及抗性、免疫、易伤测试。检查资源只扣一次，暂停恢复不重掷。 | 模块内先实现；复杂传奇动作与巢穴动作另拆。 |
| DND-05 / 06 主持裁定与增援 | 主持可调整生命、状态、先攻、阵营及参战名单；记录原因并拒绝玩家越权和过期写入。 | 模块提供接口；平台面板与新棋子交互另约联调。 |

后续候选：魔法物品与同调、经玩家确认的战利品写回、通用法术效果和区域模板、召唤物、遭遇难度与 NPC 策略。**这不是本次交接的完成要求。**

## 7. 提交、分发和交接完成条件

- 每个可独立验收的小改动单独提交。交付时记录模块 SHA、宿主 SHA、SDK、上游 SHA、测试结果和未覆盖项。变更版本时核对 `module.json`、`module.ts`、`package.json`、`package-lock.json` 及两份 README。不要提交 `dist`、数据库、私有角色或凭据。
- **许可先行**：阅读 [LICENSE 第 2–4 节](LICENSE#L41-L90) 和 [NOTICE.md](NOTICE.md)。私下非商业修改与向他人分发或供他人联网使用是不同情形。向其他人移交受许可覆盖的代码前，也应确认交接方式是否构成分发及是否有单独授权；不要把私库邀请当作已满足公开源码义务。
- 若触发许可第 3 节，须以同一许可公开对应版本完整、可下载、免登录且免费的源码，保留署名、修改说明和源码与许可入口，服务期间及最后分发或提供该版服务两者较晚时间起至少三年保持可用。商业使用需事先另获书面许可。SRD 及第三方译文、数据和图片分别核对权利，不要打包整库。不能确认时，先交接本文和需求，暂缓分发或上线。

**接手人回执**：能确认访问与许可边界；能在新目录构建；记录宿主版本并跑通双版测试，或明确写出缺少的能力；能复述为什么不能泄露全图、重复结算或直接覆盖永久卡；选定第一个独立 PR。除具体阻塞外，无需原开发者陪同开发。
