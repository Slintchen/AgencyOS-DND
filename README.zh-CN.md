# D&D · 远征手册 / AgencyOS-DND

**非商用 · 相同方式共享** · [许可](LICENSE) · [署名与修改说明](NOTICE.md) · [改版源码](https://github.com/Slintchen/AgencyOS-DND) · [FullPeople 原作](https://github.com/FullPeople/DND-card-web)

车卡与 Wiki 直接构建上游单机版，子模块固定在 `e48c8e1a993fd4210e4f3b8a417d2c50afe1e449`，仅追加导出及署名。第三方规则原文、译文和图像不在上游仓库内；在车卡的「规则与扩展」使用有权使用的数据源或规则包。非官方，无背书。原项目和改版采用 DND Card Noncommercial Share-Alike License 1.0，原有第三方材料保留各自许可。

**当前限私人本机使用。** 分发或供他人联网使用之前，须按许可公开对应版本完整源码和下载链接，界面标注源码与许可，停止分发或服务后至少保留三年。不得收费或商业化。主平台是独立程序。

## 构建（Node 22.12+）

```sh
git submodule update --init --recursive
npm ci
npm ci --prefix upstream --ignore-scripts
npm run build
npm run build:card
```

使用配套 AgencyOS Web 和 SDK 0.3.7 / API 1.37.0。管理员先审查源码，再上传 `dist/fifth.zip` 确认信任并重载。另将 `dist/dnd-card/` 作为静态目录挂在 Web 的 `/dnd-card/`（含尾斜杠）；**模块 ZIP 不注入前端脚本**。两者均需安装。旧测试模块和旧卡不自动迁移。

1. 主持开桌选 2024 或 2014。玩家、主持 NPC 的桌卡种类固定版本，服务端核验。
2. 角色卡页 → 打开车卡与 Wiki → 在角色簿新建同版人物、从右侧资料选取条目。用角色簿的 AgencyOS 按钮导出桌卡，再回平台导入。完整角色仍留在原版工具，请另存原版 JSON 备份。
3. 仅带回姓名、版本、单职业、等级、最终六维与技能，不上传原始笔记、图片和规则条目。桌内装备、生命、特性、起源、法术与资源另行核对；不自动同步。桌上掷骰、战棋及结算使用平台角色卡。

Set `AGENCYOS_ROOT` to the matching host checkout for `npm test` and `npm run typecheck`. For `npm run test:integration`, set `TEST_MONGODB_URI` to a disposable local MongoDB. Do not publish or host for others until the source availability requirements above are satisfied.
