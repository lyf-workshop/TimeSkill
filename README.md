# TimeSkill · 日程管理 Skill

TimeSkill 是一项供 Codex、OpenClaw、Claude Code、Gemini CLI 和 Qoder CLI 调用的日程管理 Skill。你可以把组会改期通知交给自己的 Agent，它会按 Skill 的指引找到原日程、检查冲突并更新日历。打开配套的个人工作台，就能核对改期结果和接下来的安排。

## 安装日程管理 Skill

可以直接把这句话发给自己的 Agent。

> 请从 https://github.com/lyf-workshop/TimeSkill/releases/latest 下载 `timeskill.zip`，按同一版本的 `SHA256SUMS.txt` 核对文件，解压后阅读 `timeskill/SKILL.md`，为当前 Agent 安装 TimeSkill 并打开我的个人工作台。

需要 Node.js 22.16 或以上版本、npm 和对应 Agent 的 CLI。压缩包内附个人服务。解压并进入 `timeskill/` 后，运行 `node scripts/bootstrap.mjs --agent <客户端标识>`。Codex、OpenClaw、Claude Code、Gemini CLI、Qoder CLI 的标识依次为 `codex`、`openclaw`、`claude`、`gemini`、`qoder`。每位用户在自己的设备或服务器上保存日程，需要同步 iCloud 时再连接自己的账户。

[下载最新版 Skill](https://github.com/lyf-workshop/TimeSkill/releases/latest/download/timeskill.zip) · [查看版本与校验文件](https://github.com/lyf-workshop/TimeSkill/releases/latest)

从 0.4.0 起，个人安装会在新对话首次使用 TimeSkill 时检查官方版本。有新版时，Agent 会在聊天中告诉你更新内容。回复「升级」即可自动下载、校验并在原工作区安装，回复「稍后」可以继续处理日程。使用 0.3.0 的用户可以在 0.4.0 正式发布后，请 Agent 按上面的安装指令升级现有安装一次。

[安装个人工作台](docs/guides/installation.md) · [参赛演示分镜](docs/competition/recording.md) · [构建与部署](docs/engineering/deployment.md) · [项目目录](#项目目录)

在自己与 Agent 的私聊中说 **「打开我的工作台」**，点开一次性链接就能看到 Agent 刚排好的日程。个人服务在本机时可直连，在服务器或容器上时可自动生成临时 HTTPS 入口。已有私人域名的用户可继续使用固定网址。[在电脑或手机上打开自己的工作台](docs/guides/hosted.md)

## 启动工作台

在项目根目录使用 Node.js 22.16 或以上版本。

```sh
npm ci
npm start
```

在电脑或手机浏览器中打开[我的浏览器工作台](https://timeagent-5d32wd2jis1.qoder.zone/?workspace=browser#home)，即可查看今日安排、添加待办、导入课表。收藏这个地址，下次使用同一设备、同一浏览器即可继续。首次打开从空白开始；清除站点数据前可导出 ICS 备份日程。本地开发时可从[本机浏览器工作台](http://127.0.0.1:4310/?workspace=browser#home)进入。

日、周、月视图采用 FullCalendar Standard 6.1.22（MIT 许可），所需资源随站点提供。[FullCalendar 官方仓库](https://github.com/fullcalendar/fullcalendar) · [许可说明](https://fullcalendar.io/license)

已接入 Codex 或 OpenClaw 时，对它说「打开我的工作台」，浏览器会进入同一份个人数据的首页。说「打开我的日历」可以直达日历。在本机项目目录使用 `npm run connect -- --open-workbench` 也能进入首页。个人服务在另一台电脑或容器时，可从浏览器所在的电脑建立到原工作区的连接。[按部署位置打开工作台](docs/guides/installation.md#workbench-location)

打开 [TimeSkill 工作台](http://127.0.0.1:4310/)，可以在日程和待办旁看到「交给 Agent」。本机 Node 服务能连接模型时，试着输入“明天下午三点到四点，在材料楼 302 安排材料实验组会”。先核对模型识别的标题、地点和起止时间，再确认写入；回到日历和执行记录核对结果。首页使用北京时间。

参赛示例、自己的浏览器日历和已解锁的个人工作台使用同一套界面，各自保存数据。纯静态站可以展开「真实工作流」查看一次已保存的 OpenClaw 实测，依次查看原指令、工具参数和从日历读回的结果。需要运行其他校园场景时，可从侧栏进入「Skill 体验」。

侧栏底部的 **作品介绍** 提供参赛作品说明、个人服务的调用流程、OpenClaw 实测记录和源码入口。

在 **我的快捷功能** 点击 **保存准备模辩**，可得到“辩论”日程类型和一套可复用的准备步骤。点击运行，预览比赛、三项准备任务和学习时段，再确认应用。选择已应用场次可改期，选择“新一轮”可准备另一场比赛。个人模式下，授权 Agent 也可以创建类型、保存自己的快捷步骤并反复调用。[快捷工具接口](docs/guides/tools.md)

在 **排程规则** 点击 **试排一次**，看周三的代码任务怎样避开排练，也可以临时加入一场讨论，观察 90 分钟专注时段怎样拆分。要在自己的工作区启用规则，点击对应的「使用示例」或「新建规则」。保存后，日历标出固定留空时段，任务规划会解释每次安排。规则可以编辑、停用或恢复，也可以交给已授权的 Agent 管理。

## 从体验走到个人使用

用户可以在 OpenClaw 的对话里直接附上 ICS 文件，说“导入到我的 TimeSkill 日历，导完查一下当天的安排”。一次真实测试将附件中的两项实验安排写入了独立个人工作区，随后由 OpenClaw 查询读回。参赛首页可回放另一场从组会通知到日历写入的实测。[导入证据](src/timeagent-web/evidence/openclaw-import.json) · [示例 ICS](src/timeagent-web/evidence/study-week.ics)

第一次可以把 `timeskill.zip` 交给自己的 Agent，说「安装这个 Skill，然后打开我的工作台」。包内附带个人服务。以后在同一个人 Agent 的私聊里说「打开我的工作台」即可，本机、服务器和容器部署共用这个入口。[按部署位置打开工作台](docs/guides/installation.md#workbench-location)

- **只想把课表放进手机**可直接打开网站的「课表导入」页，选择 PDF，核对后下载手机日历文件（.ics），在自己的日历中导入。这个流程只需浏览器。[按设备导入](docs/guides/onboarding.md#导入课表和连接手机日历)
- **首次连接自己的 Agent**请打开「安装 Skill → 快速开始」，将首次使用指令发给已安装 CLI 的个人 Agent。网页编辑和 Agent 的工具调用共用同一本机 SQLite 工作区。此前保存在公开站浏览器中的日程，可导出 ICS 后在个人日历中导入。电脑需有 Node.js 22.16+ 和能执行本机命令的客户端。[安装与授权](docs/guides/installation.md)
- **想结合已有安排**直接问「下周哪天有连续两小时可以复习？」。已有默认日历会自动复用。尚未接入时，Agent 会说明本机记录覆盖的范围。需要计入手机上的课程或活动时，再按引导授权。
- 将课程表 PDF 导入校历，核对学期第一周、教室和节次。日历支持日、周、月视图、重复安排、ICS 交换、空档查询和冲突检测。任务可以按时长、优先级、进度和截止日期拆分与重排。
- 个人工作台使用 SQLite 和独立访问令牌，网页与 Agent 读写同一工作区。启动个人模式、解锁以及为不同 Agent 设置权限的步骤见安装指南。已授权的本地日历工具可以直接修改本地工作区，第三方写入沿用审批机制。[接口与数据](docs/guides/tools.md)
- 原 LifePilot 工作台保留在 Node 实例的 [/classic/](http://127.0.0.1:4310/classic/)，提供扫描件 OCR、Google/iCloud 日历接入、跨应用授权、长期记忆与反馈学习。旧客户端、环境变量和 MCP 服务名继续使用 `lifepilot`。[扩展功能逐项测试](docs/engineering/test-manual.md) · [第三方应用接入](docs/guides/onboarding.md)

启用 iCloud 连接后，可以告诉 OpenClaw “以后组会放实验室日历”，也可以为某一次活动指定另一本。创建、改期或删除普通定时日程时，Agent 会在聊天里展示日历、标题和时间。你可以直接回复确认，也可以在个人工作台处理。执行后，Agent 会向 Apple 核对结果。要恢复原状，可在工作台的执行记录中撤回该操作。[iCloud 操作与偏好](docs/guides/tools.md#openclaw-读写-icloud-普通日程)

## 测试与发布

```sh
npm test
npm run qoder:build
npm run release:pack
```

要交比赛，直接运行 `npm run release:pack`，取 `output/release/TimeSkill-Qoder-Sites.zip`。同目录另有个人服务源码包、Skill 包和校验文件。要预览可直接上传的目录，运行 `npm run qoder:build`，使用命令打印的 `site` 路径。公开站可演示工作流、浏览源码和下载 Skill，个人 API 运行在用户自己的 Node 实例中。[部署步骤](docs/engineering/deployment.md) · [TimeSkill 验收与复测](docs/competition/acceptance.md)

## 项目目录

| 目录 | 用途 |
| --- | --- |
| `src/timeagent-web/` | 主工作台。页面在 `pages/`，复用界面在 `components/`，样式在 `styles/`，演示视频和调用回执在 `media/`、`evidence/` |
| `src/server/`、`src/shared/` | Node 个人服务与 SQLite 工作区；前后端共用的日程、任务、ICS 和排程逻辑 |
| `src/qoder-demo/`、`public/` | 静态课表导入工具；旧版工作台及示例课表 |
| `.agents/skills/` | Agent 发现和安装 Skill 的源码目录，主 Skill 在 `timeskill/` |
| `scripts/` | 连接个人服务、安装 Skill 和 MCP 的命令入口。发布实现在 `release/`，浏览器和 OpenClaw 验证在 `verify/` |
| `test/` | 按 Agent、日历、接入、规划、工作台分组的自动化测试，共用样本在 `fixtures/` |
| `docs/` | 安装与使用在 `guides/`，架构、部署及测试在 `engineering/`，参赛分镜与验收在 `competition/` |
| `output/` | 当前交付 ZIP 在 `release/`，按次构建的静态站在 `qoder-sites/`，参赛帖草稿及配图在 `submission/` |
| `data/`、`tmp/` | 本机个人工作区、数据库及连接配置在 `data/`；录制中间素材、浏览器会话和一次性验证文件在 `tmp/` |
