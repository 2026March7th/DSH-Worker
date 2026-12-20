# 开发和贡献

感谢参与。讨论问题时请说明操作系统、浏览器、Node.js 版本、操作步骤、预期与实际结果。不要附带个人配置、登录令牌、账号备份或未经脱敏的日志。

## 本地开发

推荐 Node.js 24。首次运行以下命令，`dev:init` 只需一次。

```sh
npm ci
npm run dev:init
npm run dev
```

本机网址为 `http://127.0.0.1:8787`，测试密码保存在 `.local/访问密码.txt`。模拟数据库在 `.local/database`，与云端隔离。源码修改后重启开发进程即可重新打包。

## 目录

| 路径 | 作用 |
| --- | --- |
| `web/` | Preact 页面、主题、编辑器、模型与账号池 UI |
| `src/worker.js` | 入口、静态资源、站点登录和 API 路由 |
| `src/workspace.js`、`src/file-transfer.js` | 工作区、会话和文件传输 |
| `src/models.js`、`src/pool.js` | 模型请求、回复流和账号授权 |
| `vendor/` | 复用代码、上游来源和许可 |
| `schema.sql` | 本机数据库初始化和云端初始迁移 |
| `scripts/` | 构建、离线初始化、部署计划及 Cloudflare CLI 入口 |
| `tests/` | Miniflare、SQLite、模拟模型和浏览器回归测试 |

## 提交前检查

```sh
npm test
npm run test:browser
npm run build
npm run deploy:check
```

浏览器测试要求已安装 Google Chrome。测试在本机运行，使用模拟的外部服务和随机密码，截图存放在被 Git 忽略的 `.local/`。请勿将包含真实数据的截图用作项目示例。`deploy:check` 使用 Cloudflare CLI 的 dry run 检查打包，不发布网站。提交代码无需实际部署。

修改数据库结构时请同步维护本机初始化和云端升级路径。已上线的数据库不会重新执行同名的初始迁移。请新增有序迁移文件并在 `scripts/plan.mjs` 里交给同一迁移目录，同时测试旧数据升级和重复执行。新增上游代码时，请记录版本、来源与许可。
