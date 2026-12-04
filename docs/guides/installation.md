# 为个人 Agent 安装 TimeSkill

TimeSkill 是供个人 Agent 使用的日程管理 Skill。安装后，把 ICS 附件发给 OpenClaw，说「把这份课表导入我的个人工作台，导完帮我核对，再打开这份日历」。OpenClaw 会调用 Skill 导入课表并查询结果。首次安装可下载包含个人服务的 Skill 包。[下载 TimeSkill](https://github.com/lyf-workshop/TimeSkill/releases/latest/download/timeskill.zip) · [按部署位置打开工作台](#workbench-location)

只用浏览器时，可直接收藏[自己的浏览器工作台](https://timeagent-5d32wd2jis1.qoder.zone/?workspace=browser#home)。电脑和手机都能打开，首页提供日程和待办。数据保存在该设备对应的浏览器；更换设备时可用 ICS 转移日程。评委可在示例工作台的「交给 Agent」查看真实对话、Skill 调用和日历回执。

评委可直接在公开工作台运行六个场景。只需把课表放进手机，可以直接在站点的「课表导入」页选择 PDF、核对教学周和节次，然后「下载手机日历文件（.ics）」。iPhone 可从「邮件」的附件导入，使用 Google 日历的安卓用户可在电脑网页版导入，同步后在手机查看。这个入口无需安装或授权。[iPhone 导入说明](https://support.apple.com/zh-cn/guide/iphone/-ipha0d932e96/ios) · [Google 日历导入说明](https://support.google.com/calendar/answer/37118?hl=zh-Hans)

要让自己的 Agent 管理日程，准备一台有 Node.js 22.16 或更新版本的电脑，以及能在这台电脑上执行命令的 Codex、OpenClaw、Claude Code、Gemini CLI 或 Qoder CLI。OpenClaw 的网关与模型需要先能正常对话。

## 第一次对话

首次打开空白个人工作台，可以连接已有日历，也可以选择「使用工作台日历」直接记录。以后可在「应用连接」管理已授权的应用。在「跨应用排程」选择飞书或 Google Tasks 的待办、目标日历与时长，核对空档后确认写入。原应用继续管理任务的完成状态。

在本机「应用连接」打开已配置的应用，可按授权搜索 Gmail 邮件、Notion 页面和 GitHub Issue，或查看飞书和 Google Tasks 的任务。提交写入后，在「待确认事项」核对内容、批准或拒绝，再查看执行结果。要调整 Agent 以后使用的日历，可在 iCloud 或 Google 日历的连接详情设置默认来源，也可切回工作台日历。

1. 打开工作台的 **安装 Skill → 快速开始**，点击 **复制首次使用指令**，粘贴给自己的 Agent。公开站提供完整项目下载地址，本机预览可下载 ZIP 并作为附件发送。若已解压项目，提供文件夹位置并说「帮我装好这里的日程工具，打开和你共用的个人工作台」。
2. 日常记事可直接用本机工作台。询问下周安排时，Agent 会沿用有效的默认日历。尚未连接时，先根据本地已有记录回答并说明范围。你明确要求把手机中的其他安排也算进去时，Agent 才需要你授权。iCloud 的本机授权引导需要 Apple 账户邮箱和 App 专用密码。通过安装器运行个人服务时，在本机工作台打开「应用连接 → Google 日历 → 配置连接」，填写自己的 Google 桌面应用 OAuth Client ID 和 Client Secret，再到 Google 授权。已有 Refresh Token 时也可选择「已有凭据」。两种方式都可指定目标日历 ID，留空使用主日历。
3. 之后在能发现这个 Skill 的对话里直接说「下周有哪些课？」「这两小时里我有别的安排吗？」或「下周找两小时复习数据库」。查看和找空档都是只读操作。批量导入课表时，Agent 会在写入前给出目标日历和课程数量。

个人网页日历和当前 Agent 共用本机持久化的日程、任务和执行记录。公开站上创建的日程保存在浏览器，两边可以通过 ICS 转移日程。只有需要纳入手机上的其他安排时才需要对应账号授权。

## 日常怎样使用工作台

想把社团安排单独放一本时，打开「日历 → 我的日历 → 新建日历本」，输入「社团」。新建或编辑日程时可以选择保存到这本日历；单独查看「社团」时，新日程默认放在这里。个人工作台与已授权的 Agent 共用这些日历本，纯浏览器模式保存在当前浏览器。

打开「日历 → 我的日历」后，勾选要一起看的日历，点某一本旁边的「只看」可单独查看，点「显示全部」可恢复。手机上先展开日历侧栏。个人工作台列出已经同步的日历；如果之前只选择了一本 iCloud 日历，想同时查看其他本，可在 iCloud 日历连接中选择「全部日历（汇总读取）」并同步。显示选择保存在当前浏览器，隐藏的忙碌时段仍会参与冲突检查和排程。

接入后，在和 Agent 的对话里说「打开我的工作台」。登录后的个人工作台与 Agent 共用同一份数据，即使没有连接第三方日历也能使用。登录页上的「先用浏览器工作台」适合临时体验，记录只保存在当前设备的浏览器中。

| 你想做什么 | 操作路径 | 去哪里核对 |
|---|---|---|
| 继续使用 Apple 日历 | 选「连接已有日历」，在「应用连接」授权 iCloud，再选「设为 Agent 默认日历」。告诉 Agent「明天下午三点在我的 iCloud 日历安排一小时讨论」，核对时间和目标日历后确认。 | 请 Agent 读回刚写入的安排，也可以打开 Apple 日历查看。网页里手动新建普通日程的保存位置是工作台日历。 |
| 直接用网页记日程 | 选「使用工作台日历」。在首页点「新建日程」，或在日历上选中时段，填写名称后保存。点击已有日程可以改时间、地点或删除。 | 在工作台日历或「查询空闲」查看。接入同一份个人工作台的 Agent 也能读回。 |
| 安排有截止日期的任务 | 到「任务规划」新建任务，填写截止时间和估时；需要时拆成几个步骤。到「排程规则」留出固定时段，再点「安排任务」。 | 在日历查看生成的学习块。勾选子任务后，工作台按各步骤分钟数汇总进度。 |
| 把外部待办排进日历 | 到「跨应用排程」选飞书或 Google Tasks 的任务，选择目标日历、时长和空档，预览后点「确认写入日历」。其他需要审批的连接操作在「待确认事项」核对。 | 查看回执和目标日历。需要调整时，可在支持撤销的回执中撤回，再选时段。原待办的完成状态仍在来源应用管理。 |
| 导入课程 | 从日历的导入入口选择 ICS，或打开课表 PDF 导入页，核对学期、教学周、节次，只勾选想导入的课程。 | 回日历查看开课周和最后一周。修改同一份课表的教学周后，可从核对页再次导入。 |

首页适合快速看当天安排和可用时段。平时只想问「明天几点有空」或让 Agent 改期，可以直接在对话里完成。需要通览一周、批量核对课程、连接应用或检查执行结果时再打开网页。

首页天气卡可点「使用当前位置」。允许浏览器定位后会按所在区域显示预报，以后打开首页，定位授权仍有效时会自动更新。也可以点城市名称改为手动选择，固定查看另一个城市的天气。首页默认显示实况。点选下方时段，上方的时间、温度和天气插画会随之切换，有降水概率时也会一起显示。可以用键盘左右方向键切换时段，点「返回实况」即可查看当前天气。

首页的猫咪书桌会随昼夜调色。天气卡在晴天显示飘云，雨天显示细雨。点插画右下角的暂停按钮可同时暂停两处动效，浏览器会记住选择。开启系统的「减少动态效果」后，两处都显示静态画面。

## 本机安装步骤（供 Agent 或手动安装使用）

1. 使用发布的 **timeskill.zip** 时，可以直接交给能执行本机命令的 Agent，说「安装这个 Skill，然后打开我的工作台」。包内附有个人服务，首次由 Agent 安装依赖并连接，已连接的用户继续使用原工作区。手工部署也可以使用**完整项目包**，在长期保留的项目目录执行 `npm ci`，按当前客户端执行对应的一行。

   ```sh
   npm run connect -- --agent codex
   npm run connect -- --agent openclaw
   npm run connect -- --agent claude
   npm run connect -- --agent gemini
   npm run connect -- --agent qoder
   ```

2. 安装器注册本机 `lifepilot` MCP 服务，为当前客户端配置工具令牌。Codex 默认在当前用户的技能目录发现 TimeSkill，OpenClaw 在默认 Agent 的工作区发现它。Claude Code、Gemini CLI 和 Qoder CLI 各自在用户配置目录的 `skills/timeskill/` 发现它。新会话可发「看看我有哪些待办」，再打开工作台核对。同一份项目或 ZIP 引导的同一安装可接入多款客户端，活动记录按实际调用者归属。便携客户端可加 `--cli <可执行文件或 Node 入口>`。如需指定已有工作区可加 `--workspace <目录>`。保留完整项目目录供服务和已安装的工具使用。
3. 当问题依赖已有行程时，从项目目录执行 `node scripts/lifepilot-connect.mjs --calendar auto --status --json`。本机待办和普通活动直接使用相应工具。Agent 调用日历命令时，使用 `--client <上面的客户端标识>`，让执行记录反映当前来源。已就绪的默认来源可直接复用。如果需要指定默认来源，用用户选定的 `icloud`、`google` 或 `local` 替换 `<provider>`，运行 `node scripts/lifepilot-connect.mjs --calendar <provider> --set-default --json`。首次授权使用 `--calendar icloud --open --wait --json` 或 `--calendar google --open --json`。Apple 引导优先在本机浏览器打开，直接在页面授权即可；无法自动打开时，按返回提示打开本地链接或使用终端。浏览器授权完成后，等待中的安装命令会返回，Agent 继续原先的请求。也可在页面选「这次先跳过」，继续按工作台记录办理。使用终端后备时再检查实际结果。
4. 对刚接入的 Agent 说「打开我的工作台」，在自己的浏览器点开一次性链接。说「打开我的日历」会直达课表。需要从本机项目目录调起桌面浏览器时可运行 `npm run connect -- --open-workbench`；日历使用 `--open-workbench-calendar`。本机和固定域名可收藏解锁后的地址；临时 HTTPS 连接到期后，再向 Agent 要一条链接即可。

如需 Agent 写入并核对**已连接的 iCloud**，把核对过的 TimeSkill 课表 ICS 附给 Agent，并说「导入这份课表，帮我核对有没有重复」。预检只读，需要写入时在本机确认。使用终端时可执行 `npm run calendar:import -- --file "课程.ics" --interactive`。

### 已安装用户怎样升级

安装带更新检查的版本后，每次新对话首次使用 TimeSkill 时，Agent 会检查官方 GitHub 最新正式版。发现新版时，它会告诉你已安装版本、可升级的版本及发布说明。你可以回复「升级到刚才说的版本」，也可以回复「这次跳过，继续查日历」。检查超时或 GitHub 暂时不可用时，Agent 继续处理当前请求。之后也可主动说「帮我检查 TimeSkill 更新」。[官方发行记录](https://github.com/lyf-workshop/TimeSkill/releases)

**已安装官方 v0.3.0、v0.2.1 或 v0.2.0 的 ZIP** 时，需要主动给原先连接工作台的 Agent 一次迁移指令。可以直接复制下面这段。

> 我已经装过 TimeSkill。请找到这个 Agent 原来连接的个人工作区，对照 GitHub 上 lyf-workshop/TimeSkill 的最新正式版，把当前版本、新版版本号和主要变化告诉我。等我确认后，下载该版本的 timeskill.zip 和 SHA256SUMS.txt，核对后用新版安装器原地升级。完成后请核对原工作台能打开，再告诉我实际运行的版本。

旧安装按对应标签取得新版 ZIP 并校验后，从解压出的 `timeskill/` 目录执行 `node scripts/bootstrap.mjs --agent <客户端标识>`。这条命令适用于由官方 ZIP 创建的托管安装。安装器在原目录更新，沿用 `data/onboarding/` 中的日程和连接。遇到本机和发行版同时修改的文件时，先按提示核对列出的路径。如果提示原版个人服务仍在运行且需要手动停止，请在原部署设备结束这一个托管服务，再让 Agent 继续升级并重新连接。接入新工具后，另开一次 Agent 对话可重新发现工具。

使用源码仓库或 Docker 部署时，由维护者在原项目或原数据卷上更新，再按原方式重启。官方 ZIP 引导的服务通常在 4313，单独运行 `npm start` 默认在 4310，核对时以当前 Agent 的原连接为准。[服务器部署](hosted.md)

<a id="workbench-location"></a>

## 从自己的电脑打开 Agent 正在使用的工作台

手机、桌面和服务器部署都可以在与本人 Agent 的私聊中说「打开我的工作台」。点开一次性登录链接即可看到同一份日程。没有固定网址的远程服务会按需建立临时 HTTPS 连接。登录链接默认 60 秒内有效，可以向 Agent 要求延长到 15 分钟。临时连接最多持续 30 分钟。[临时连接与固定网址](hosted.md)

如果部署者已经给你个人工作台的网址，可直接在浏览器打开并按该服务的要求解锁。在新版网页顶部点「打开工作台」→「已有工作台地址」，保存普通首页地址。下次从同一站点和浏览器点「打开已保存的工作台」即可。浏览器只保存书签，授权仍由目标服务处理。

### 使用专用网络、SSH 或 Docker

网络限制临时连接、或你希望直接走自己的网络时，可以使用以下方法。Agent 通过已连接的工具获取工作区编号。下面的主机、容器和路径都指向**保存日程数据的个人服务**。安装器管理的服务还可以在原项目目录核实地址和编号。

```sh
node scripts/lifepilot-connect.mjs --workbench-info --client openclaw --workspace-id <工作区编号> --json
```

以下命令在**浏览器所在电脑**的完整项目目录执行，将示例编号、主机、容器和路径替换为自己的实际值。远程命令加上 `--client <当前客户端标识>`。

| 个人服务的位置 | 在浏览器所在电脑执行 |
| --- | --- |
| 同一台电脑 | `node scripts/lifepilot-connect.mjs --open-workbench --workspace-id <工作区编号>` |
| 可通过 SSH 登录的 Linux 或 macOS 主机 | `node scripts/lifepilot-connect.mjs --open-workbench --workspace-id <工作区编号> --ssh campus-server --remote-project /srv/timeagent` |
| 本机 Linux 容器 | `node scripts/lifepilot-connect.mjs --open-workbench --workspace-id <工作区编号> --container my-timeagent --remote-project /app` |
| SSH 主机上的 Linux 容器 | `node scripts/lifepilot-connect.mjs --open-workbench --workspace-id <工作区编号> --ssh campus-server --container my-timeagent --remote-project /app` |

远端需要保留当前版本的完整项目、原 `data/onboarding/` 和可运行的 Node.js。容器需要持续运行，并将工作区数据持久化。SSH 使用已配置且已信任的登录别名和密钥，支持非交互登录；命令中的 Node.js 或 Docker 须在对应设备 PATH 中。Docker 方式使用用户已获授权的容器执行权限。首次连接前，用该别名在自己的终端完成常规 SSH 登录。全程可让服务只监听回环地址，无需把日历端口发布到公网。

连接器先以 Agent 身份比对编号，再通过桌面浏览器的一次性凭据解锁日历。终端显示可收藏的本机日历地址，保持该终端运行即可访问，按 Ctrl+C 关闭。要反复用同一书签，可加 `--local-port 14813` 并保持该端口可用。工作台显示的工作区编号可与对话对照。服务器的 `127.0.0.1` 只在服务器自己那里有效。

仅获得云端 Agent 接口、没有主机或容器访问权时，需要部署者提供已授权的工作台入口。可在该入口核对工作区编号，再查看刚才由 Agent 写入的日程。手工启动的服务使用各自的管理入口；请保留现有服务和数据，避免在另一台电脑重新初始化产生第二个工作区。公开竞赛站展示示例和浏览器内的数据。

Gemini CLI 的模型访问需要有效的付费 API 密钥或受支持的企业授权。使用个人免费版或 Google AI Pro/Ultra 的用户可查看 Google 的迁移说明。[Google 官方公告](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/)

## 手工配置其他支持 stdio MCP 的 Agent

对支持本机 stdio MCP 的其他客户端，可按其文档注册下面的桥接程序。能读取 Agent Skills 的客户端可将 ZIP 中的 `timeskill/` 放入相应技能目录。以下示例用于自行部署的个人服务。

1. 复制项目根目录的 `.env.example` 为 `.env`。设 `AGENT_MODE=personal`、`AGENT_TIME_ZONE=Asia/Shanghai`，选一个本机空闲的 `PORT`。运行下行命令两次，分别生成工作台密钥及客户端令牌。

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

2. 把第一枚填入 `AGENT_WORKBENCH_TOKEN`。把第二枚填入 `AGENT_SKILL_CLIENTS` 的 JSON 数组。下面仅授予读日历、找空档和查看该客户端审计的权限，请将占位符替换为实际令牌。

   ```dotenv
   AGENT_SKILL_CLIENTS='[{"id":"qoder","token":"REPLACE_WITH_SECOND_GENERATED_TOKEN","tools":["timeagent_list_events","timeagent_find_free_time","timeagent_list_audit"]}]'
   ```

   为每个客户端填写独立的 `id` 和令牌。需要打开个人工作台可添加 `open_workbench`。如需修改本地日程，再添加具体工具，如 `timeagent_create_event`、`timeagent_update_event`、`timeagent_delete_event`。运行 `npm start` 令服务读取配置。

3. 在启动 Agent 的环境内设置 `LIFEPILOT_URL` 为这次启动的环回地址，如 `http://127.0.0.1:4310`，`LIFEPILOT_SKILL_TOKEN` 设为第二枚令牌。使用终端会话环境或客户端密钥管理器保存。工作台密钥只用于网页解锁。在客户端的 MCP 设置中新增 stdio 服务。命令填写 `node`，参数填写 `scripts/lifepilot-mcp.mjs` 的绝对路径。下方是 Qoder 项目级手工配置示例。

   ```sh
   qoderclicn mcp add --scope project timeagent node ./scripts/lifepilot-mcp.mjs
   qoderclicn mcp get --scope project --json timeagent
   ```

   若安装的是其他 CLI 命令名，替换开头的 `qoderclicn`。从该项目启动 Qoder，让 MCP 子进程继承环境。在新会话通过 `/skills` 检查技能，然后试查本周空闲。此处注册命令已用 Qoder CN CLI 实测，云模型会话需要登录后验收。[Qoder CN 项目作用域](https://docs.qoder.cn/cli/config-scope) · [Qoder CN Skill 安装](https://docs.qoder.cn/user-guide/skills)

### Hermes Agent

在运行 Hermes 的同一台机器上准备上面的个人服务。为 Hermes 单独分配客户端 ID `hermes`、令牌和所需工具。在当前 Hermes profile 的 `skills/timeskill/` 中放入解压的 Skill，将个人服务的环回地址与 Hermes 专用令牌保存在该 profile 的环境中。把下面的条目合并到该 profile 的 `config.yaml`，脚本路径替换为实际绝对路径。

```yaml
mcp_servers:
  lifepilot:
    command: node
    args: ["/absolute/path/to/TimeSkill/scripts/lifepilot-mcp.mjs"]
    env:
      LIFEPILOT_URL: "${LIFEPILOT_URL}"
      LIFEPILOT_SKILL_TOKEN: "${LIFEPILOT_SKILL_TOKEN}"
```

在 Hermes 私聊里运行 `/reload skills` 和 `/reload mcp` 后，可用 `/timeskill 看看我今天有哪些安排` 核对工具返回。此接法依据 Hermes 官方接口，当前版本的实机验证覆盖上方安装器所列的五款客户端。[Hermes Skills](https://hermes-agent.nousresearch.com/docs/user-guide/features/skills) · [Hermes MCP](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp)

## 授权个性化工具

需要让 Agent 自己管理类型和快捷功能时，可为该客户端授予 `timeagent_list_categories`、`timeagent_create_category`、`timeagent_update_category`、`timeagent_list_shortcuts`、`timeagent_save_shortcut` 和 `timeagent_run_shortcut`。准备模辩示例还涉及 `timeagent_create_event`、`timeagent_create_task`、`timeagent_plan_tasks`。给原场次改期需要 `timeagent_update_event` 和 `timeagent_update_task`。预览使用相同的步骤权限。另行授予 `timeagent_check_conflicts` 后，Agent 可以检查主赛是否撞课。

更新已安装的个人项目后，重启对应的个人服务并重新发现工具。可以对 Agent 说：“创建橙色的辩论类型，把赛前资料整理、立论和演练保存为准备模辩。先给我看下周五晚上七点这场的安排。” [工具说明](tools.md)

## 检查工具权限

让 Codex 或 OpenClaw 记住长期习惯时，为该客户端授予 `timeagent_list_planning_rules` 和 `timeagent_save_planning_rule`。可以对它说“每周三 18 点到 21 点固定排练，写代码尽量给我连续 90 分钟”。保存后在「排程规则」核对；已有计划需要调整时可让它重新排程。

连接 iCloud 后，可以对 OpenClaw 说“以后把组会放进『科研』日历”。它会核对该账户里实际可写的日历，保存这条偏好。接着说“周四下午三点到四点在材料楼 302 开组会，记到 iCloud”，个人工作台的「待确认事项」会显示目标和时间。确认后，Agent 可查询结果并告知实际写入的日历。

“这次放个人”只影响一条日程。“把刚才那场组会推迟半小时”会以原日历和原记录为准；同名多条时先选定场次。普通活动的创建与改期支持带起止时间的单次日程。课程和专注计划沿用原发布流程，Apple 提醒事项需要单独的清单连接。

升级已有部署时，在原项目和数据库上更新个人服务及 Skill，然后重启服务，让 OpenClaw 在新会话重新发现工具。使用本项目安装器的用户可在原项目运行 `npm run connect -- --agent openclaw`。手工维护客户端授权时，核对 `icloud_calendar_discover`、`icloud_calendar_list`、所需的偏好工具及 `icloud_calendar_create`、`icloud_calendar_update` 是否对该客户端开放。需要“推迟半小时”快捷操作时，一并启用 `icloud_calendar_shift`。需要审批删除普通日程时，启用 `icloud_calendar_delete_event`。允许该客户端在用户回复后确认自己的日程提案时，启用 `confirm_icloud_event_proposal`。确认 iCloud 连接和「统一日历」技能已启用。[工具与参数](tools.md#openclaw-读写-icloud-普通日程)

在已注入**客户端令牌**的终端运行下面的命令。结果中的 `clientId` 应与所用身份一致，授权工具列在 `result.tools`。这会发出真正的 API 请求。

```sh
node .agents/skills/timeskill/scripts/lifepilot.mjs list_tools
```

个人服务默认监听回环地址。授权的本人 Agent 可以按需生成短时跨设备入口；管理员也可配置固定域名。公开演示站用于体验，个人 Skill 应指向自己的服务。遇到 401 时重新领取自己的登录链接，遇到 403 时核对工具权限与访问来源。[服务器部署说明](hosted.md)
