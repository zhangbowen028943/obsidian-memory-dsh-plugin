# 贡献指南

感谢关注。这个插件的所有数据都留在使用者自己的 Obsidian 库里，因此贡献时**不要**提交任何真实 Vault 数据、密钥或个人路径。

## 开发流程：分支 → PR → 合并

`main` 分支受保护，**不允许直接推送**。请按以下步骤提交改动：

```bash
# 1. 从最新的 main 切出功能分支
git fetch origin
git checkout -b feature/<简短描述> origin/main

# 2. 提交改动（保持提交粒度清晰）
git add -A
git commit -m "描述这次改动做了什么"

# 3. 推送分支
git push -u origin feature/<简短描述>

# 4. 打开 Pull Request，等待 CI 通过后由维护者合并
```

合并方式：squash merge（保持 main 上每个版本一个整洁提交）。

## 合并前的自检清单

每次改动在提 PR 前请确认：

1. **版本号**：`package.json` 的 `version` 已按需递增（补丁 / 次要 / 主要）。
2. **冒烟测试全绿**：`node test/smoke.mjs` 无失败断言。
3. **文档同步**：`README.md` 与 `docs/DETAIL.md` 与实际行为一致（新功能、配置项、限制都要写）。
4. **插件自检**：在 DSH 里重新启用插件，确认侧栏 `obsidian-memory` 图标与 `obsidian_memory` 工具都注册成功。
5. **界面语言**：新增文案必须同时提供 `zh` 与 `en` 两套字典，且 `client.js` 中 `zh`/`en` 的键集合完全一致（冒烟测试会检查）。
6. **无敏感信息**：提交内容里不含 token、`.env`、真实 Vault 路径或个人信息。

## 版本与发布

版本号在 `package.json` 里维护。合并到 `main` 之后由维护者：

1. 打带注释的 tag：`<version>`（例如 `v1.7.2`）；
2. 创建对应的 GitHub Release，并把最新版本标记为 Latest；
3. 保持 Release 说明里写清这一版的改动要点。

## 代码风格

- 纯 ESM，无构建步骤；`client.js` 是手写的惰性 CJS factory（`window.__ModuleLoader__.load`），不要引入 JSX 或打包工具。
- 浏览器半只做渲染，**所有文件读写都经由 Host 的方法表**（`src/service.js`）。
- 颜色、圆角、字体只用宿主令牌（`--dsw-alias-*`、`--dsw-radius-*`、`--dsw-elevation-*`、`--dsh-font-family-code`），不写死颜色值。
- 后台任务（定时器、事件回调）里的异常必须被捕获，不能让未捕获的异常终止 Host 进程。

## 许可

贡献的代码以 MIT 许可发布。
