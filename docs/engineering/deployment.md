# TimeSkill 部署

## Qoder Sites 公开评审

只需提交 ZIP 时，在项目根目录运行 `npm run release:pack`。参赛网站输出到 `output/release/TimeSkill-Qoder-Sites.zip`。同目录的 `timeskill-source.zip` 包含完整源码，`timeskill.zip` 包含 Agent 可以直接安装的 Skill 和个人服务。`SHA256SUMS.txt` 可核对三份 ZIP。以下步骤用于制作和预览独立站点目录。

1. 在源码根目录运行 `npm ci`、`npm test`、`npm run qoder:build`。最后一个命令打印全新的 `output/qoder-sites/timeskill-*/site` 目录。每次构建使用独立目录，避免旧包残留。
2. 可先在该 **site 目录** 运行 `python -m http.server 4326 --bind 127.0.0.1`，打开控制台对应地址。浏览器需要通过 HTTP(S) 加载 ES 模块。
3. 使用已登录的 **Qoder CN** 客户端，把上一步打印的静态目录作为发布源。可在 Qoder CN CLI 对话中告诉 Sites「将此目录发布为评委可公开访问的静态站点」，核对构建目录和访问策略并确认。CLI 中用 `/sites` 查看部署状态和真实 HTTPS URL。可先运行 `qodercn sites list`（使用旧版命令名时为 `qoderclicn sites list`） 检查当前身份。[Qoder CN 官方 Sites 指南](https://docs.qoder.cn/cli/sites)
4. 从无痕浏览器打开生成的 HTTPS 地址，运行 Playground 场景，导入示例课表，并下载首次使用的完整安装包。将已核验的公网地址写入天池赛题论坛的作品帖。[官方提交清单](https://tianchi.aliyun.com/competition/entrance/532536/information) · [赛题论坛](https://tianchi.aliyun.com/competition/entrance/532536/forum)

### 给用户的下载入口

Qoder Sites 公网首页可以直接分发构建目录中的 ZIP。交给 Codex 或 OpenClaw 安装时选择 `downloads/timeskill.zip`。需要从源码开发或部署时选择 `downloads/timeskill-source.zip`。

在 GitHub 仓库 `lyf-workshop/TimeSkill` 的 Release 中发布 Skill、源码包和 `SHA256SUMS.txt`。使用者可以从固定地址下载当前版本。[下载最新版 Skill](https://github.com/lyf-workshop/TimeSkill/releases/latest/download/timeskill.zip) · [GitHub 发行附件链接](https://docs.github.com/zh/repositories/releasing-projects-on-github/linking-to-releases)

公开版自带共享业务模块、PDF.js、示例 PDF、Skill ZIP、源码包和采集的外部 Agent 记录。沙盒里输入的资料保存在该浏览器同源存储中。公开评审无需模型、外部后端或个人 API。项目目录中的 `data/`、`.env`、运行时配置、个人课程表和 `node_modules/` 不进入源码下载包。部署时仅选构建目录。构建运行中需要项目源码和已安装的依赖。

安装页的「浏览项目仓库」提供和该次发布一致的只读 Git 镜像。可在页面筛选文件、阅读源码，亦可复制页面给出的 git clone 命令。镜像只包含此次发布快照。

如果已有单独的公开仓库，可在发布前设置 `TIMEAGENT_REPOSITORY_URL` 为该仓库的 HTTPS 地址，再重新构建；安装页同时显示仓库入口及源码下载。无单独远端时，站内仓库和 ZIP 均可使用。

## 本机个人服务

服务器个人实例支持按需跨设备访问。已获授权的本人 Agent 调用 `open_workbench` 后，未配置域名的实例会启动临时浏览器网关和出站 Cloudflare Tunnel。一次性链接的凭据放在 URL 片段中。浏览器兑换短时会话后，网页直接操作原实例的数据。入口到期或个人服务停止时关闭。需要长期固定书签的部署可继续用 Caddy 与个人域名。不同用户各自使用独立实例和凭据。[服务器部署与跨设备访问](../guides/hosted.md)

验证跨设备入口可运行 `node scripts/verify/workbench-link.mjs`。可用 `TIMEAGENT_BROWSER_CHANNEL=chrome` 指定本机 Chrome。该脚本创建空白内存数据库，通过标准输入输出 MCP 领取真实公网链接，用新浏览器会话登录、写入测试日程并由 Agent 查回，再关闭连接。

工作台的「交给 Agent」支持查询日程、查连续空档和创建日程。需要评委在网站里自由输入时，使用 Node 服务版。在本机可使用已安装的 Ollama 对话模型；对外提供 Node 演示时，设置站点实际使用的 `AGENT_PUBLIC_ORIGIN` 和独立的 `AGENT_DEMO_MODEL_BASE_URL`、`AGENT_DEMO_MODEL`，远端模型服务需要的密钥放在服务端 `AGENT_DEMO_MODEL_API_KEY`。演示模式下创建的日程写入该访客的浏览器示例工作区。OpenClaw 通过安装的 Skill 还能处理对话附件，写入其凭据对应的个人工作区，再由工作台读回。

如需现场自由输入指令，在完整源码目录运行 `npm ci` 和 `npm start`，从 Node 服务地址打开工作台。本机已有可用的 Ollama 对话模型时，可直接在「交给 Agent」体验。服务器只把本次指令及解析所需的时间信息交给模型。日程、冲突和写入结果由当前工作区的工具处理。纯静态目录适合查看已保存的实测回放、体验日历并下载源码；访问者可自行展开每一步及其原始记录。

在源码目录运行 `npm run connect -- --agent codex` 或 `npm run connect -- --agent openclaw`。安装程序启动一个持久化的个人工作台，保留它打印的本机地址。手工配置独立实例可按安装指南设个人模式、令牌、端口和 SQLite 路径。工作台与外部 Agent 必须使用同一实例。私人数据不应指向公开站点。[安装指南](../guides/installation.md)

在本机或公开站点地址后加上 `/?workspace=browser#home`，即进入用户自己的浏览器工作台。收藏时保留 `workspace=browser`。同一地址使用 `#calendar` 可以直达日历。日程按站点和浏览器保存，可通过 ICS 备份或迁移。FullCalendar 所需脚本和中文资源随构建分发。评审示例另行保存。

与 Agent 共用数据时，对 Codex 或 OpenClaw 说「打开我的工作台」。浏览器会打开已授权个人实例的 `/#home`，与 Agent 读写同一份 SQLite 数据。查询课表也可直接打开该实例的 `/#calendar`。个人模式还会显示已接入的课表和外部占用。`/classic/` 提供账号连接、外部发布和 OCR 等扩展流程。

## 容器

```sh
docker build -t timeagent .
docker run --rm -p 127.0.0.1:4310:4310 timeagent
```

私有模式附加 `--env-file .env -v timeagent-data:/app/data`，其中设置 `AGENT_MODE=personal`、独立工作台令牌和每个 Agent 的工具名单。容器内使用 Node 24。原 LifePilot 后端演示也可通过自己的 HTTPS 域名反向代理，该情形需要设置精确的 `AGENT_PUBLIC_ORIGIN`，并保留浏览器 Host、Origin 和 Cookie。Qoder 静态构建无需该配置。
