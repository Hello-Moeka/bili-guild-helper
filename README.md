<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/header/graph.svg?title=Bili+Guild+Helper&subtitle=Bilibili+Live+Guild+Center+%26+Stream+Toolkit&align=left&mode=dark" />
    <img alt="Bili Guild Helper" src="https://shieldcn.dev/header/graph.svg?title=Bili+Guild+Helper&subtitle=Bilibili+Live+Guild+Center+%26+Stream+Toolkit&align=left&mode=light" />
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Hello-Moeka/bili-guild-helper/releases">
    <img alt="Latest Release" src="https://shieldcn.dev/github/release/Hello-Moeka/bili-guild-helper.svg?variant=branded&theme=blue" />
  </a>
  <a href="./LICENSE">
    <img alt="License AGPL-3.0-only" src="https://shieldcn.dev/github/license/Hello-Moeka/bili-guild-helper.svg?variant=secondary" />
  </a>
  <img alt="Chrome Extension" src="https://shieldcn.dev/badge/Chrome-Extension-52525b.svg?variant=secondary&logo=googlechrome" />
  <img alt="Manifest V3" src="https://shieldcn.dev/badge/Manifest-V3-52525b.svg?variant=secondary" />
  <img alt="Stack JavaScript" src="https://shieldcn.dev/badge/Stack-JavaScript-52525b.svg?variant=secondary&logo=javascript" />
</p>

<p align="center">
  集成 B 站公会中心「主播常用信息」全宽总览、复盘场次记录全量导出、去水印、直播间信息标注与可开关隐身观看的 Chrome Manifest V3 扩展套件（当前源码 <code>v2.0.6</code>）。
</p>

<p align="center">
  <a href="#核心能力">核心能力</a> ·
  <a href="#架构与工作流">架构与工作流</a> ·
  <a href="#展示字段与数据口径">字段与数据口径</a> ·
  <a href="#安装与使用chrome-加载已解压扩展">安装使用</a> ·
  <a href="#在线更新与发版">在线更新与发版</a> ·
  <a href="#许可证">许可证</a>
</p>

---

## 核心能力

在哔哩哔哩直播公会中心（`https://live.bilibili.com/galaxy/*`）左侧导航栏「数据中心」下新增「主播常用信息」全宽页面，深度融合公会后台视觉规范，并同时在 B 站直播间与控制面板提供以下辅助能力：

- **14 列全宽总览与 CSV 导出**（[`src/content.js`](./src/content.js)、[`src/api.js`](./src/api.js)、[`src/ui.js`](./src/ui.js)）：按日常运营高频顺序重构 14 列紧凑表头（覆盖 17 项核心字段及扶持评级 / 26 年新主播周期任务），提供本页概览指标条、多维筛选排序、500ms 悬停明细与 28 列 CSV 导出。
- **复盘场次记录全量导出**（[`src/replay-export.js`](./src/replay-export.js)）：在公会中心「开播复盘」页面自动注入导出工具栏，自动翻页拉取全部 6 类场次记录（礼物、弹幕、PK、违规、复盘笔记、提词记录）并支持导出当前标签 CSV、7 工作表完整 Excel（`.xlsx`）与完整 JSON。
- **公会后台去水印**（[`src/watermark.js`](./src/watermark.js)）：在 `document_start` 阶段通过 CSS 隐藏全屏水印层，不删除 DOM 节点以防站点白屏，随配置即时生效。
- **直播全功能辅助**（[`src/live-toolkit.js`](./src/live-toolkit.js)）：在非 `/galaxy/*` 直播页面自动标注分区/首页卡片签约与繁星状态，支持直播间信息字段展示及默认关闭的星光下单悬浮面板。
- **可开关直播隐身观看**（[`src/stealth-main.js`](./src/stealth-main.js)、[`src/background.js`](./src/background.js)）：默认关闭；开启后通过 `chrome.scripting` 在 `MAIN` 世界注册拦截逻辑，屏蔽进房心跳与匿名连接并自动补回弹幕昵称。
- **控制面板与后台更新检测**（[`popup.html`](./popup.html)、[`popup.js`](./popup.js)）：统一管理全部功能开关与缓存服务设置，支持每 6 小时后台静默检查更新与手动检查。

---

## 架构与工作流

![Bili Guild Helper 数据聚合与在线更新链路](./assets/readme/workflow.svg)

---

## 展示字段与数据口径

按使用高频顺序排列：**主播（头像 / 昵称 / UID / 房间号） → 封面 → 最近场次CTR → 标题 → 总流水 → 开播天数 → 开播时长 → 大航海 → 粉丝数 → 最近场次流水 → 最近场次付费 → 常驻开播分区 → 运营经纪人 → 新主播 / 扶持与任务**。

> [!NOTE]
> `v2.0.5` 表头在第 5、7、14 列融合了月度/周期考核参考：老主播自然月流水提示 `6k / 2w`、时长三档 `20天80h / 22天100h / 25天125h`；新主播周期 1/2/3 期流水提示 `3k / 6k / 8k`、时长参考 `20天80h`，并在第 14 列附带近 3 月扶持评级与 26 年新主播周期任务状态；导出当前页 CSV 共包含 28 列完整字段。

<details open>
<summary>展开 / 收起：17 项核心字段与接口数据口径对照表</summary>

| 字段 | 数据来源与口径说明 |
| --- | --- |
| 主播头像 | `GetAnchorList` -> `face_url` |
| 主播昵称 | `GetAnchorList` -> `uname`（点击跳转主播个人详情页） |
| UID | `GetAnchorList` -> `uid`（点击可直接复制） |
| 房间号 | `GetAnchorList` -> `room_id`（点击跳转直播间） |
| 常驻开播分区 | 优先取所选周期内实际开播分区（`GetAnchorList.area`），周期内未开播时兜底取直播间当前分区（`getInfoByRoom`） |
| 封面 | 优先取直播间实时封面（`getInfoByRoom`），未取到时兜底取近 30 天最近一场开播封面（`GetPersonalRec` / `GetLiveBaseInfo`）；支持点击放大预览 |
| 标题 | 优先取直播间实时标题（`getInfoByRoom`），未取到时兜底取最近一场开播标题 |
| 运营经纪人 | `GetAnchorList` -> `staff_uname`（附带 `staff_uid`） |
| 是否新主播 | `GetAnchorList` -> `is_new` |
| 总流水 | `GetAnchorList` -> `break_coin`（与后台「总流水」一致，支持排序） |
| 开播天数 | `GetAnchorList` -> `valid_live_day`（支持排序） |
| 开播时长 | `GetAnchorList` -> `valid_live_time`（支持排序） |
| 大航海人数 | 今日维度直接取 `GetAnchorList.guard`；其余周期自动通过 `getInfoByRoom` 补全实时大航海人数 |
| 粉丝数 | `GetAnchorList` -> `fans_num` |
| 最近场次单场流水 | 独立取近 30 天最新一场有流水数据的 >1h 场次（`GetLiveBaseInfo.income`，支持直播中/刚下播实时流水，附对应场次时间） |
| 最近场次单场付费人数 | 独立取近 30 天最新一场已出数（`IsLiveDataReady`）的 >1h 场次（`GetLiveBaseInfo.pay_count`，T+1 更新；若最新场次未出数则自动回溯并在下方提示对应场次；均未出数则标注「待更新」） |
| 最近场次封面CTR | 独立取近 30 天最新一场有 CTR 数据的 >1h 场次（`GetLiveBaseInfo.home_recommend.ctr`，不受付费 T+1 出数限制，与悬停明细第一行对齐，附带首页推荐曝光/点击次数） |

</details>

---

## 安装与使用（Chrome 加载已解压扩展）

1. 获取本扩展源码：从 [GitHub Releases](https://github.com/Hello-Moeka/bili-guild-helper/releases) 下载对应版本的 ZIP 压缩包并解压，或直接克隆本仓库到本地目录。
2. 打开 Chrome 地址栏输入 `chrome://extensions/`，打开右上角「开发者模式」。
3. 点击左上角「加载已解压的扩展程序」，选择包含 [`manifest.json`](./manifest.json) 的本仓库根目录（或解压后的扩展文件夹）。
4. 登录并进入 [哔哩哔哩直播公会中心](https://live.bilibili.com/galaxy/center/data/anchor?tab=list)，在左侧导航「数据中心」下点击「主播常用信息」即可使用（也可点击浏览器右上角扩展图标打开 [`popup.html`](./popup.html) 控制面板）。

> [!TIP]
> 本地更新脚本覆盖文件后，需前往 `chrome://extensions/` 页面点击本扩展卡片上的「重新加载」图标以使新版代码生效。

---

## 在线更新与发版

- **本地一键更新**：运行 [scripts/一键更新.bat](./scripts/一键更新.bat) 或执行：

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\update-local.ps1
  ```

  脚本默认读取 [scripts/update-source.txt](./scripts/update-source.txt)（`https://update.srelm.cn/v1/apps/bili-guild-helper/latest.json`，并自动迁移旧版 `biliext.srelm.cn` 更新源），支持 SHA-256 PoW 票据下载（`/v1/challenge` → `/v1/ticket`）、文件大小与 `SHA-256` 强校验、主源限流/超时自动回退 `fallbackUrls`（GitHub Releases），以及覆盖前自动备份与失败自动回滚。

- **发布新版**：执行以下命令打包并发布至自建更新服务：

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\publish-release.ps1 -Changelog "本次更新说明"
  ```

  脚本将依次调用 [`scripts/pack-release.ps1`](./scripts/pack-release.ps1) 打包扩展 ZIP、调用 `srelm-release publish-extension` 签名并生成兼容 `latest.json`、执行 `srelm-release verify` 校验签名与 SHA-256，并部署至 `update.srelm.cn`（同时保持 `biliext.srelm.cn` 兼容；仅做本地验证可附加 `-SkipDeploy`）。

<details>
<summary>展开 / 收起：更新与发布脚本常用参数说明</summary>

| 脚本 | 常用参数 | 说明 |
| --- | --- | --- |
| [`scripts/update-local.ps1`](./scripts/update-local.ps1) | `-ManifestUrl` | 自定义更新清单 URL（默认读取 `scripts/update-source.txt`） |
| [`scripts/update-local.ps1`](./scripts/update-local.ps1) | `-Force` | 忽略版本号比较，强制重新下载并覆盖本地扩展文件 |
| [`scripts/pack-release.ps1`](./scripts/pack-release.ps1) | `-BaseUrl` / `-Changelog` / `-OutDir` / `-FallbackUrl` / `-SkipLatestJson` | 仅打包扩展 ZIP（默认输出至 `release/`）并可选生成 `release/latest.json` |
| [`scripts/publish-release.ps1`](./scripts/publish-release.ps1) | `-Changelog` / `-SkipPack` / `-SkipDeploy` | 控制发布说明、跳过本地 ZIP 打包或跳过远端 `srelm-release deploy` 部署 |

</details>

---

## 许可证

本项目采用 [`AGPL-3.0-only`](./LICENSE) 许可证开源。
