# 第一次在个人 Agent 中使用 TimeSkill

TimeSkill 是供 Codex、OpenClaw、Claude Code、Gemini CLI 和 Qoder CLI 调用 的日程管理 Skill。配套的个人服务在本机运行，这些客户端可用各自的授权连接同一个工作区。下文命令中的 `lifepilot` 是项目原有的服务名。

## 在浏览器打开工作台

只用网页时，打开[我的浏览器工作台](https://timeagent-5d32wd2jis1.qoder.zone/?workspace=browser#home)，可以直接添加日程和待办。收藏这个页面，下次回到同一浏览器就能继续。数据按站点和浏览器分别保存；换设备前，可从日历「导出」保存 ICS。

想查看 Agent 安排的事情，向刚才使用的 Agent 说「打开我的工作台」。个人服务会为这个浏览器解锁它实际使用的工作区；想直接去日历就说「打开我的日历」。如果是管理员代为托管，可使用对方提供的授权工作台地址。[按部署位置打开工作台](installation.md#workbench-location)

## 从对话开始

1. 在工作台的「安装 Skill → 快速开始」点击「复制首次使用指令」，粘贴到自己的 Agent。指令会引导 Agent 接入并打开个人工作台首页。如果已下载项目，可以直接提供本机文件夹位置。安装需要 Node.js 22.16 或更新版本，以及可执行项目命令的客户端和对应 CLI。OpenClaw 须已配置网关与模型。
2. 直接说「帮我记下周三下午三点的组会」就能把活动记入个人工作台。问空档时，已连接的常用日历会自动复用。尚未连接时，先按工作台里的记录核对；如果还没有记录，Agent 会告知无法判断实际空闲。需要把手机中的其他安排也算进去时，再按提示授权。
3. 下次直接问「周三下午有两小时能写实验报告吗？」或「下周有哪些课？」。也可以说「以后优先用另一个日历」，由 Agent 引导更换默认来源。

## 从终端开始

使用 Node.js 22.16 或更新版本，在 LifePilot 项目根目录运行 `npm ci`。然后选择对应命令。

```powershell
# Codex
npm run connect -- --agent codex

# OpenClaw
npm run connect -- --agent openclaw

# Claude Code、Gemini CLI 或 Qoder CLI，选当前客户端的一行
npm run connect -- --agent claude
npm run connect -- --agent gemini
npm run connect -- --agent qoder
```

第一次运行会在 `data/onboarding/` 建立独立的个人工作区。之后接入的客户端共用该工作区。命令使用客户端的 MCP 管理功能注册名为 `lifepilot` 的连接。便携版客户端可加 `--cli <可执行文件或 Node 入口>`，需要在另一个已有项目里安装技能时可加 `--workspace <目标目录>`。安装对话可以继续处理原需求。以后也可以在新对话中试问下面这句话。

> 看看下周有哪些课，再找一段连续两小时的复习时间。

## 导入课表和连接手机日历

**只想把课表放进手机**时，直接从网站打开「课表导入」页，核对首周日期和节次，点击「下载手机日历文件（.ics）」。文件在浏览器里生成，无需安装 Skill 或把手机账号交给 TimeSkill。

- iPhone 在系统「邮件」中打开收到的 .ics 附件并导入；Mac 可在「日历」的「文件 → 导入」中选择文件及目标日历。[Apple 的 iPhone 指南](https://support.apple.com/zh-cn/guide/iphone/-ipha0d932e96/ios) · [Mac 日历导入指南](https://support.apple.com/zh-cn/guide/calendar/-icl1023/mac)
- 使用 Google 日历的安卓手机，在电脑浏览器打开 Google 日历的「设置 → 导入和导出」，选 .ics 文件和目标日历，手机端使用同一账号同步后查看。[Google 日历导入](https://support.google.com/calendar/answer/37118?hl=zh-Hans) · [Android 同步](https://support.google.com/calendar/answer/151674?hl=zh-Hans)

**需要定期核对手机里的其他安排**时，可以说「也把我手机上的安排算进去」。已连接日历会直接复用。首次连接 iCloud 时，Agent 会打开本机授权引导；在页面输入 Apple 账户邮箱和 App 专用密码，有多个日历时选一个。页面完成后 Agent 接着处理刚才的问题。暂时不想授权可以选择「这次先跳过」，继续使用工作台已有记录。需要切换同一账户内的目标时，可说「把常用日历改成‘学习’」。

要让 Agent 把整学期课表写到已授权的 iCloud，可以附上从上述页面下载的文件，说「把这份课表加进去，导完帮我核对」。预检会给出目标、日期和已有课程数。需要新增时，在本机窗口确认一次，完成后读回核对。在其他系统上可用本机终端确认。手动导入文件时，结果以目标日历显示为准。

本机命令也可以单独使用。

```sh
node scripts/lifepilot-connect.mjs --calendar icloud --open --wait --json
node scripts/lifepilot-import-icloud.mjs --file "课程.ics" --json
node scripts/lifepilot-import-icloud.mjs --file "课程.ics" --interactive
```

第二行只做预检，可用于重复核对同一份文件。第三行会展示目标日历及导入范围，并在终端接受确认。

要把课表存进个人工作台，可直接把 ICS 文件发给已连接的 Agent，说「把附件导入我的 TimeSkill 日历，导好后核对时间、地点，再打开这份日历」。Agent 会读取附件、调用导入工具并查回实际保存的日程。个人服务与浏览器分处两台设备时，按 Agent 返回的工作区编号连接保存日程的那台设备。[按部署位置打开工作台](installation.md#workbench-location)

手动配置手机日历时，在本机交互终端运行对应命令，并按提示输入凭据。密码、密钥和刷新令牌在输入时会隐藏。

- **iCloud** 运行 `npm run connect -- --calendar icloud`。在 iPhone「设置 → 你的姓名 → 登录与安全性」查找同一 Apple 账户已登记的邮箱，在本机终端输入该邮箱和 App 专用密码。引导先向 Apple 读取日历列表，再保存通过验证的连接。如果有多个日历，按编号选择。更正同一账户的邮箱时，可运行 `npm run connect -- --calendar icloud --use-saved-password-for <邮箱>`，在本机输入 Y 后复用已保存的 App 专用密码并同步选定的日历。 [Apple 账户邮箱说明](https://support.apple.com/zh-cn/102529) · [App 专用密码说明](https://support.apple.com/zh-cn/102654)
- **Google** 运行 `npm run connect -- --calendar google`，准备已取得日历授权的 OAuth Client ID、Client Secret 和 Refresh Token。 [Google 的 OAuth 授权说明](https://developers.google.com/identity/protocols/oauth2/web-server)

Google 凭据保存后，在工作台「应用连接」同步日程并验证权限。iCloud 会自动完成首次同步。通过工作台提交的日历发布提案仍在工作台确认。远程客户端需要从其运行环境访问获授权的 LifePilot 服务。 [手工接入文档](skills.md)

## 连接其他应用

可以在 Codex 或 OpenClaw 说「帮我把飞书任务接到 LifePilot」，也可以在本机运行 `npm run connect -- --app feishu`。打开引导给出的本机链接，在个人工作台完成授权。需要解锁时，用本机终端的 `npm run connect -- --copy-workbench-key` 复制密钥。CLI 支持 `feishu`、`gmail`、`google-tasks`、`notion` 和 `github`。

- **飞书任务** 使用已有飞书企业自建应用的 App ID 和 App Secret。请在飞书后台为应用开通任务读写权限，把用户纳入应用可用范围，并登记引导显示的完整回调地址。配置完成后，从引导进入飞书授权。令牌会在本机保存和续期。[飞书自建应用流程](https://open.feishu.cn/document/home/introduction-to-custom-app-development/self-built-application-development-process)
- **Gmail 和 Google Tasks** 在 Google Cloud 开通对应 API，使用桌面应用 OAuth 客户端。引导会打开 Google 授权页并保存刷新令牌。两个应用可以分别授权。处于外部测试状态的 OAuth 客户端，刷新令牌通常七天到期。[Google 桌面应用授权](https://developers.google.com/identity/protocols/oauth2/native-app) · [令牌到期规则](https://developers.google.com/identity/protocols/oauth2#expiration)
- **Notion 和 GitHub** 在页面中填写对应服务签发的专用令牌。Notion 需向内部集成共享页面，GitHub 需让细粒度令牌访问目标仓库的 Issues。[Notion 授权](https://developers.notion.com/guides/authorization/overview) · [GitHub 令牌](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token)

引导会先进行只读检查。完成后新开 Agent 对话以发现新工具。发邮件、创建任务和其他写入继续在「执行与授权」确认。升级前已运行旧版本机服务的用户，需重启该服务一次以加载新引导。
