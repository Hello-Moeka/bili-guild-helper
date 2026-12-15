# 工作区行为守则（B站公会中心信息辅助）

## 版本更新与发布确认（强制执行）

每当在本工作区完成 Chrome 扩展更新开发、更新 `manifest.json` 的 `version` 字段并通过语法校验后，**必须先停止并主动向用户询问以下两项**（在获得用户明确答复前，严禁擅自执行 `git push` 或远端部署）：

1. **是否提交并推送到 GitHub**：
   - 若当前工作区已配置或关联 GitHub 远端仓库，确认是否提交变更并推送。
2. **是否打包并发布到自建上海阿里云在线更新服务器**：
   - 更新服务地址：`https://update.srelm.cn`（同时自动保持 `https://biliext.srelm.cn/latest.json` 兼容）。
   - 发布方式：运行 `.\scripts\publish-release.ps1 -Changelog "<更新说明>"`。
