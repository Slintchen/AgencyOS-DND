# D&D · 远征手册 / AgencyOS-DND

**非商用 · 相同方式共享** · [许可](LICENSE) · [署名与修改说明](NOTICE.md) · [改版源码](https://github.com/Slintchen/AgencyOS-DND) · [FullPeople 原作](https://github.com/FullPeople/DND-card-web)

车卡与 Wiki 直接构建上游单机版，子模块固定在 `e48c8e1a993fd4210e4f3b8a417d2c50afe1e449`，构建时加入同页建卡、独立角色簿、导出及署名。第三方规则原文、译文和图像不在上游仓库内；在车卡的「规则与扩展」使用有权使用的数据源或规则包。非官方，无背书。原项目和改版采用 DND Card Noncommercial Share-Alike License 1.0，原有第三方材料保留各自许可。

**当前限私人本机使用。** 分发或供他人联网使用之前，须按许可公开对应版本完整源码和下载链接，界面标注源码与许可，停止分发或服务后至少保留三年。不得收费或商业化。主平台是独立程序。

## 构建（Node 22.12+）

```sh
git submodule update --init --recursive
npm ci
npm ci --prefix upstream --ignore-scripts
npm run build
```

先更新配套 AgencyOS Web 和服务端（SDK 0.3.7、API 1.40.0，含 `tables.multiclass-v1`）。管理员先备份数据、审查服务端和网页源码，再上传 **`dist/dnd5e.zip` 一个包**，确认信任并重载。平台从 `/api/module-web/dnd5e/` 提供随包的车卡与 Wiki，不用另装静态目录。

模块 ID 为 `dnd5e`。从 `fifth` 或 `fifth-2024` 切换时按新模块安装，不是原地升级。旧桌、平台角色卡和遭遇进度不会自动迁移；如需继续使用旧数据，请保留对应旧模块。

1. 主持开桌选 2024 或 2014，并决定是否勾选「允许兼职」。默认和旧桌均为关闭。可以在桌外创建兼职卡；未开启的桌拒绝兼职玩家卡与 NPC 卡，也不能在入座后把单职业卡改为兼职。不会删改原卡。
2. 「我的角色卡 → 创建角色卡」直接使用原版工具。选择版本，在卡面填写姓名、选择职业，点「核对并保存 → 保存到我的角色卡」。同一浏览器按账号和版本分开保存本机角色簿，重新打开会继续上次的人物。要另建人物，点编辑器「角色簿」中的同版新建按钮。清除网站数据可能丢失本机记录，请另存原版 JSON 备份。
3. 仅带回姓名、版本、各职业及其等级、最终六维与技能，不上传原始笔记、图片和规则条目。桌内装备、生命、特性、起源、法术与资源另行核对；不自动同步。桌上掷骰、战棋及结算使用平台角色卡。
4. 「快速预设」可离线准备基础字段。旧单机角色簿不会自动并入当前账号；用「旧版角色簿与文件导入」访问原记录。旧版平台仍需使用 AgencyOS 导出和导入。
5. 「查看/编辑」默认显示纸面卡。点「编辑模式 · 清晰操作」改卡，「返回纸面卡」保留草稿，「保存修改」后更新计算值。第一项是初始职业，例如战士 3 / 法师 2 填总等级 5、副职法师 2。兼职先决条件、特殊组合和例外由 DM 裁定。

内嵌要求同源且已信任随包网页，能力为 `dnd5e.dnd-card-create-v1` 和 `dnd5e.sdk-web-v1`。父页面仅向当前窗口发送 `agencyos:read-v1`（`request`、`action: review | leave`），按来源、窗口和请求标识核对 `agencyos:card-v1`。子页面等待本机保存，仅在核对时回传 `agencyos-table-v1`；不传递登录令牌。用户确认后由平台创建桌卡。分簿用于避免误操作，不是对同源脚本或本机其他使用者的安全隔离。

## 冒险与战斗（1.1.0）

- 开始本桌后展开「冒险与战斗」。DM 描述场景，玩家可以自由宣言，DM 直接裁定或请玩家在桌卡检定，然后描述结果。最近 120 条记录全桌公开；不要写秘密，也不要勾选尚未揭露的 NPC。
- DM 点「准备战斗」，选择手动或 NPC 自律，确认参战者、受突袭者、位置与阵营，调整同先攻时的顺序再掷先攻。2014 受突袭者首回合不能移动或行动，直到该回合结束才可反应；2024 受突袭使先攻劣势。DM 可以调整位置、推进回合、切换模式或「离开战斗轮」，退战不会结束本桌。
- 自律只处理 NPC。不同阵营视为敌对，选择最近且生命大于零的敌人，同距随机，不偏向玩家。用独立五尺方格接近并进行一次主手基础攻击，按桌卡护甲与生命结算；不会读取沙盘地形或代替 DM 裁定掩护、抗性、专注、法术、连击及特殊反应。复杂遭遇请用手动。零血未死玩家可进行死亡豁免；参战玩家都死亡或不再有对立阵营则退战。
- 「本机配乐」需每人自行选择有权播放的探索曲和战斗曲，并确认启用。进退战自动切换，缺曲静音，不上传、不共享。
- 客户端发现 `dnd5e.encounter-v1` 后可使用 `GET /api/v1/dnd5e/tables/{id}/encounter`，POST 回传最新 `version` 与操作，详见运行中服务的 OpenAPI。仅在场玩家可提交 `narrate` 的 `intent`，DM 可提交全部操作。冲突时先重新读取，不盲目重试。

Set `AGENCYOS_ROOT` to the matching host checkout for `npm test` and `npm run typecheck`. For `npm run test:integration`, set `TEST_MONGODB_URI` to a disposable local MongoDB. Do not publish or host for others until the source availability requirements above are satisfied.
