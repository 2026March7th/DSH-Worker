# DSH Worker

在 Cloudflare Workers 上运行的个人 AI 工作区。通过浏览器聊天、管理云端文件、使用自己的模型接口，部署后可以关掉电脑。

本项目是 [DSH Desktop v2.0.29-next](https://github.com/anywhere-labs/dsh-desktop/releases/tag/v2.0.29-next) 的非官方网页适配版。前端与 API 打包在一个 Worker 中，数据保存在一个 D1 数据库里。

[图文使用手册](docs/usage.md) · [部署与更新](docs/deploy.md) · [安全与隐私](SECURITY.md) · [上游来源](vendor/来源说明.md)

![DSH Worker 工作区和文件管理，使用模拟数据](docs/images/desktop-files.png)

## 快速部署

**先确认网址能否使用。** 部署时可以先用 Cloudflare 提供的 `workers.dev` 网址。如果能打开登录页并正常登录，就无须另绑域名。本项目在一次实际部署中遇到过默认网址返回 **Error 1101**、同一 Worker 通过自定义域名访问正常的情况。遇到相同错误，请先看[域名说明与排查步骤](docs/deploy.md#域名与访问)。

没有自己的域名，可以在 [DNSHE](https://www.dnshe.com/) 申请免费域名。选择前请确认该后缀能否接入 Cloudflare，并留意续期要求。

准备一个 [Cloudflare 账号](https://dash.cloudflare.com/)、[Node.js 24](https://nodejs.org/) 和 [Git](https://git-scm.com/)。第一次使用 Workers，请先在控制台 **Workers & Pages** 页面确认已有 [workers.dev 子域名](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)。安装时无须开通 R2 或提供 AI 密钥。

在终端逐行执行。Windows 用户可以用命令提示符（CMD）。

```sh
git clone https://github.com/2026March7th/DSH-Worker.git
cd DSH-Worker
npm ci
npm run setup
npm run login
npm run deploy
```

1. `setup` 只在电脑上生成随机站点名、初始密码和密钥。只需执行一次。
2. `login` 打开浏览器，选择要部署的 Cloudflare 账号并授权。
3. `deploy` 首次创建数据库、建表并发布正式版。在控制台打开同名 Worker 的正式网址，确认看到登录页面。若显示 1101，请按[故障排查](docs/deploy.md#排查-1101)检查。
4. 用 **`.local/initial-password.txt`** 里的密码登录，在「设置 → 修改密码」里更换。请在部署成功后安全备份 `.local/site.json` 和 `.local/secrets.json`。

没有 Git 也可以用 GitHub 的 **Code → Download ZIP**，解压后在含有 `package.json` 的目录从 `npm ci` 开始。遇到数据库、授权或打不开页面的问题，请看[配置与故障排查](docs/deploy.md)。

> **一个站点共用一个密码。** 知道密码的人可以读写全部工作区、使用账号额度、改密码和删除数据。请只给可信的人使用。不要把密码、密钥、备份或配置截图提交到 GitHub。

## 功能

| 功能 | 网页版支持 |
| --- | --- |
| 对话 | 流式输出、会话搜索、分支、导入导出、上下文压缩、可展开的思考文字 |
| 模式 | 标准、PTC 批处理、极简。支持工作区指令和自定义技能 |
| 文件 | 目录、图标与列表视图、批量上传、移动改名、预览、文本编辑、下载、容量保护 |
| 模型 | 内置 Our Free Model 适配，支持 OpenAI 兼容 Chat Completions 和 Anthropic Messages，部分模型可调思考档位 |
| 账号池 | 支持部分渠道的备份导入、模型同步、余额查询、手动单个或批量签到，以及 TRAE 同模型顺序选号 |

**与桌面版的差异**　网页版不控制本机，不运行任意系统命令、桌面插件和后台签到任务。模型、登录和积分能力取决于服务商的接口、授权和额度。能同步目录不保证可以对话。

**容量与费用**　所有工作区共用 400 MB 文件上限，最后 5 MB 保留。支持分段上传，预览和模型引用有独立限制。项目按 Workers Free 的资源范围设计，免费额度由同一账号下的项目共享。使用付费套餐或第三方模型可能产生费用。请查看 [Workers 用量](https://developers.cloudflare.com/workers/platform/pricing/) 和 [D1 用量](https://developers.cloudflare.com/d1/platform/pricing/)。

## 本机试用

```sh
npm ci
npm run dev:init
npm run dev
```

打开 [http://127.0.0.1:8787](http://127.0.0.1:8787)，密码见 `.local/访问密码.txt`。本机数据独立保存。模型请求仍会访问相应服务商。

## 后续维护

- [如何换电脑、备份和升级](docs/deploy.md#更新与换电脑)
- [怎么填接口地址、导入账号和管理文件](docs/usage.md)
- [开发、测试和贡献](CONTRIBUTING.md)

本项目新增代码采用 [MIT 许可](LICENSE)。复用和修改的上游组件保留各自的许可与署名，详情见[来源说明](vendor/来源说明.md)。
