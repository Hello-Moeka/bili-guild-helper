# B站公会中心 - 主播常用信息总览扩展

在哔哩哔哩直播公会中心（`https://live.bilibili.com/galaxy/*`）左侧导航栏「数据中心」下新增「主播常用信息」全宽页面，深度融合公会后台视觉规范，并按日常运营高频使用顺序重构 14 列紧凑表头（覆盖全部 17 项核心字段）、本页概览指标条、筛选排序与导出 CSV。

## 展示字段与数据口径

按使用高频顺序排列：**主播（头像 / 昵称 / UID / 房间号） → 封面 → 最近场次CTR → 标题 → 总流水 → 开播天数 → 开播时长 → 大航海 → 粉丝数 → 最近场次流水 → 最近场次付费 → 常驻开播分区 → 运营经纪人 → 新主播**。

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

## 安装与使用（Chrome 加载已解压扩展）

1. 打开 Chrome 地址栏输入 `chrome://extensions/`。
2. 打开右上角「开发者模式」。
3. 点击左上角「加载已解压的扩展程序」，选择本目录 `e:\OpenCode\B站公会中心信息辅助`。
4. 登录并进入 [哔哩哔哩直播公会中心](https://live.bilibili.com/galaxy/center/data/anchor?tab=list)，在左侧导航「数据中心」下点击「主播常用信息」即可使用（也可点击浏览器右上角扩展图标快捷打开）。

## 在线更新与发版

- **本地一键更新**：运行 [scripts/一键更新.bat](scripts/一键更新.bat) 或执行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\update-local.ps1`。脚本默认读取 [scripts/update-source.txt](scripts/update-source.txt)（`https://update.srelm.cn/v1/apps/bili-guild-helper/latest.json`），支持 SHA-256 PoW 票据下载、文件大小与 `SHA-256` 强校验、失败自动回退 `fallbackUrls`（GitHub Releases），以及替换前备份与失败自动回滚。
- **发布新版**：执行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\publish-release.ps1 -Changelog "本次更新说明"`，将依次打包扩展 ZIP、调用 `srelm-release publish-extension` 签名并生成兼容 `latest.json`、执行 `srelm-release verify` 核验并部署至 `update.srelm.cn`（本地验证可附加 `-SkipDeploy`）。

## 许可证

本项目采用 [`AGPL-3.0-only`](./LICENSE)。
