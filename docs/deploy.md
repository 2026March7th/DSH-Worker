# 从零部署到 Cloudflare

[返回首页](../README.md) · [模型与文件配置](usage.md)

部署后，工作区在 Cloudflare 上运行，关掉自己的电脑也能使用。发布成功后还要实际打开网址，确认能进入工作区。

## 域名与访问

先试 Cloudflare 提供的 `workers.dev` 正式网址。能正常登录并保存文件，就可以继续用它。本项目在一次实际部署中，默认网址的首页、脚本和样式都返回了 **Error 1101**，同一 Worker 通过自定义域名则能正常打开。具体原因尚未查明，其他部署的结果可能不同。

没有自己的域名，可以在 [DNSHE](https://www.dnshe.com/) 申请免费域名。DNSHE 官网说明，免费域名默认有效期为一年，到期前 180 天内可免费续期。请以实际申请页面的规则为准。不同后缀能否接入 Cloudflare，以添加站点时的结果为准。

遇到 1101 时，建议先[查看报错原因](#排查-1101)。换域名可以作为对照测试，不能保证修复程序异常。

## 开始之前

| 名称 | 用途 |
| --- | --- |
| Worker | 运行网页、登录验证和模型请求的云端程序 |
| D1 | 保存工作区数据的数据库，一个站点用一个 |
| workers.dev | Cloudflare 给 Worker 分配的网址后缀 |
| Secret | 存放在 Worker 后台的机密配置，部署脚本会自动写入 |

1. 注册或登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，选好使用的账号。打开 **Workers & Pages**，确认已经有 `你的账号子域名.workers.dev`。第一次使用时按提示设置一个可用的名称。已有名称可以直接沿用。[官方网址说明](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
2. 安装 [Node.js 24](https://nodejs.org/)，安装包里包含 npm。在终端执行 `node -v` 和 `npm -v`，看到版本号即可。项目的命令行工具随依赖安装，无需全局安装。
3. 使用 Git 克隆，或在 [GitHub 仓库](https://github.com/2026March7th/DSH-Worker) 点 **Code → Download ZIP** 后解压。打开含有 `package.json` 的目录。Windows 上可以点资源管理器的地址栏，输入 `cmd` 并回车。

## 1. 安装并生成配置

```sh
npm ci
npm run setup
```

默认会生成一个类似 `dsh-f2a349d182` 的随机名称。如果希望自己取名，首次安装时把第二行替换成 `npm run setup -- my-dsh`。只能用 3 到 36 个小写字母、数字或短横线，以字母开头，末尾不能是短横线。请确保你的账号里没有同名 Worker 或数据库，以免影响其他项目。

`setup` 只在本机生成以下文件。再次运行不会覆盖旧配置。以点开头的文件夹在部分系统中默认隐藏。

| 文件 | 内容 | 什么时候用 |
| --- | --- | --- |
| `.local/site.json` | Worker 名称和数据库 UUID | 初始 UUID 是 `null`，首次创建后自动填入。部署成功后备份 |
| `.local/initial-password.txt` | 随机生成的初始登录密码 | 第一次登录。网页改密后旧密码失效 |
| `.local/secrets.json` | `PASSWORD_HASH` 和 `POOL_KEY` | 每次部署都要用同一份。请加密备份，禁止分享 |

`PASSWORD_HASH` 用于初始密码校验和会话验证。独立随机生成的 `POOL_KEY` 保护账号授权，也参与网站新密码验证。**随意更换它可能导致已有账号授权和新密码无法使用。** 这些文件默认已被 Git 忽略，切勿强制添加。

## 2. 登录并发布

```sh
npm run login
npm run deploy
```

第一行调用项目自带的 [Cloudflare CLI](https://developers.cloudflare.com/cf/)。按照终端提示在浏览器中登录授权，完成后再运行第二行。如果控制台列出多个账号，请在目标账号下完成授权和部署。

第二行会依次完成以下操作。

1. 构建网页和 Worker。首次安装会创建 `站点名-data` 数据库，把 UUID 写回本机。
2. 由 [schema.sql](../schema.sql) 生成初始建表文件，通过 D1 迁移命令建表。看到确认提示时核对数据库名和 ID。
3. 用 `DB` 作为数据库在程序里的名称，把两项 Secret 一并写入 Worker。只开启正式版的 `workers.dev` 入口，关闭版本预览，无需设置定时任务。

如果只想检查代码能否打包，运行 `npm run deploy:check`。该命令使用本地示例配置，不会发布，也不能确认账号权限。真正发布时只使用 `npm run deploy`，它会读取站点配置并处理数据库和密钥。

## 3. 验证正式网址

在 **Workers & Pages → 你的 Worker → Settings → Domains & Routes** 中找到 `workers.dev` 网址。比如站点名为 `my-dsh`，账号子域名为 `example`，网址就是 `https://my-dsh.example.workers.dev`。

1. 用浏览器打开正式网址。若出现 **Error 1101**，先按下方步骤排查。看到登录页后，用文本编辑器打开 `.local/initial-password.txt`，复制密码登录。
2. 进入「设置 → 修改密码」。新密码为 8 至 200 个字符，可用英文字母、数字、半角符号和普通空格。请用密码管理器保存。改完后所有设备都需要重新登录，初始密码文件不会自动更新。
3. 打开「工作区文件」，新建一个文本并保存，刷新后再打开。看到原文说明数据库已连接。这个检查不调用模型。
4. 需要配置 AI 时再阅读[使用手册](usage.md)。免费目录可能随时变化，实际使用第三方模型可能消耗积分或费用。

### 排查 1101

[Cloudflare 对 1101 的说明](https://developers.cloudflare.com/workers/observability/errors/)指向 Worker 运行时异常。看到这个错误，说明请求已经到达 Cloudflare。单凭这个错误码无法判断是否需要自定义域名。

1. 记下出错时间、访问路径和错误页上的 Ray ID（请求编号）。先别删数据库、重新生成密钥或反复改密码。
2. 打开 **Workers & Pages → 你的 Worker → Logs → Live**，保持[实时日志](https://developers.cloudflare.com/workers/observability/logs/real-time-logs/)打开，在另一个标签页刷新出错的网址。查看同一时间的异常信息。分享日志前请去掉密钥、Cookie 和个人信息。
3. 如果登录页可以打开，只有登录或保存时报错，检查 `DB` 绑定、建表结果和两个 Secret。若首页和 `/app.js` 都返回 1101，可以用下面的自定义域名访问同一个 Worker 做对照。
4. 若两个网址都报错，优先根据日志检查代码和配置。若只有默认网址报错，可以先用能正常登录和保存的自定义域名，保留出错请求的编号以便继续排查。

### 绑定自定义域名（可选）

1. 在部署 Worker 的同一 Cloudflare 账号中[添加站点](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/)。若域名已在该账号中显示为 **Active（已激活）**，直接跳到第 3 步。
2. 如果使用 DNSHE 新申请的域名，先确认 Cloudflare 接受该域名，再把 Cloudflare 分配的名称服务器（NS）填入 DNSHE 的域名管理页面。等待 Cloudflare 显示 **Active**。若不支持该后缀，先不要更改 NS。
3. 进入 **Workers & Pages → 你的 Worker → Settings → Domains & Routes → Add → Custom Domain**。输入一个未被使用的完整网址主机名，例如 `chat.example.com`，不带 `https://` 或路径，确认添加。[Cloudflare 自定义域名指南](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
4. 等待证书生效，打开新网址，用同一工作区密码重新登录并测试文件读写。无需重新部署或新建数据库。

## 更新与换电脑

**更新已有部署**　先备份 `.local/site.json` 和 `.local/secrets.json`。如果是 Git 克隆且没有本地代码改动，在原目录执行以下命令。

```sh
git pull --ff-only
npm ci
npm run deploy
```

如果登录已过期，先执行 `npm run login`。已有 UUID 时会沿用数据库，仅应用未执行的迁移。不要重复生成密钥。

**使用 ZIP 更新或更换电脑**　把新版解压到新目录。创建 `.local` 并恢复上面两份备份，核对 `databaseId` 是原数据库的 UUID。然后依次运行 `npm ci`、`npm run login`、`npm run deploy`。网站密码用你最近设置的那一个。

**数据备份**　上述配置文件不包含聊天和文件。需要完整备份时，请按 [D1 导入与导出指南](https://developers.cloudflare.com/d1/best-practices/import-export-data/) 导出数据库，并单独保管配置。只导出会话 JSON 无法恢复工作区文件或账号授权。

## 常见问题

| 遇到的情况 | 解决方法 |
| --- | --- |
| PowerShell 报 `npm.ps1` 不能运行 | 使用 CMD，或把命令里的 `npm` 换成 `npm.cmd` |
| 找不到 `package.json` 或 `cf` | 检查当前目录和 Node.js 版本，重新执行 `npm ci` |
| 建库成功，程序没有识别 UUID | 打开控制台的 D1，找到与站点同名且以 `-data` 结尾的数据库。复制 **Database ID**，在 `.local/site.json` 中将 `"databaseId": null` 改成 `"databaseId": "复制的UUID"`。确认是你刚创建的库，再执行 `npm run deploy` |
| 建表或部署途中失败 | 保留 `.local`，检查授权、账号和额度后重试。不要把其他项目的 UUID 填进来 |
| 页面出现找不到表或配置未就绪 | 在 Worker 设置中核对 D1 绑定名 `DB`、两个 Secret 的名称，以及迁移是否成功。用原始配置重新部署 |
| 网页显示 Error 1101 | 先看[实时日志和对照测试步骤](#排查-1101) |
| 浏览器提示找不到域名或连接超时 | 核对网址和入口是否启用，再换一个网络检查能否访问 |
| 初始密码无效 | 确认打开了正确的站点。网页修改过密码后旧密码不再可用。连续输错请稍后再试，网站不提供找回密码功能 |
| 只有模型报错 | 先试文件读写。若工作区正常，请在账号池核对授权、模型目录、余额和渠道返回的提示 |

## 免费用量

项目使用 Workers 和 D1。免费版单个 D1 数据库上限为 500 MB，账号下的数据库合计上限为 5 GB。应用为文件另外设置了 400 MB 的总上限和 5 MB 的保留空间。分段上传和下载会发出多次请求。免费额度由同一账号下的项目共享，达到任一限制都可能导致操作失败。

请在部署前核对当前套餐与官方的 [Workers 价格和限额](https://developers.cloudflare.com/workers/platform/pricing/)、[D1 数据库限制](https://developers.cloudflare.com/d1/platform/limits/) 和 [D1 用量](https://developers.cloudflare.com/d1/platform/pricing/)。部署脚本不会替你购买套餐。
