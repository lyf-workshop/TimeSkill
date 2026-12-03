# 从浏览器打开 TimeSkill 的个人工作台

在与自己 Codex 或 OpenClaw 的私聊中说 **「打开我的工作台」**，点开它返回的链接。说「打开我的日历」可以直达课表。工作台读取当前 Agent 已连接的工作区，服务器用户和本机用户都能使用同一句话。首次接入可把完整安装包交给 Agent，说「帮我接入 TimeSkill，然后打开我的工作台」。

## 电脑或手机直接点开

- **在运行个人服务的电脑上使用。** Agent 确认浏览器和个人服务在同一台电脑时，给出本机登录链接。
- **从手机、另一台电脑或远程对话访问。** 已设置固定 HTTPS 网址的个人服务会使用该网址。其余实例会按需建立一个 Cloudflare 临时 HTTPS 入口。首次使用会自动下载并校验连接程序，验证公网确实连到此工作区后再签发链接。
- **在链接的有效期内点开。** 首次登录默认限时一分钟。需要更多时间时，可以告诉 Agent「给我一个 15 分钟内能打开的链接」。完整链接可让持有人进入个人工作台，只在自己的私聊中使用。登录后地址栏会移除一次性凭据。临时连接最多持续 30 分钟，关闭服务也会结束访问。要重新进入或换手机，重新向 Agent 要一条即可。
- **在微信里打开临时工作台。** 点「进入个人工作台」完成登录。如果页面要求粘贴登录信息，可以在与 Agent 的私聊里索取工作台入口和一次性登录码。先复制登录码，打开同一入口后粘贴并提交。

临时连接需要个人服务保持运行并能访问 GitHub Releases 和 Cloudflare，网络要允许出站 TCP 7844。Cloudflare 会中转工作台流量，日程数据库仍保存在原服务。希望只通过自己的网络访问时，可以使用下方的固定域名或 SSH 方式。Cloudflare 将 Quick Tunnels 用于临时体验，不承诺可用性。[Cloudflare Quick Tunnels 说明](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)

如果只想在当前浏览器记事，可以打开[浏览器工作台](https://timeagent-5d32wd2jis1.qoder.zone/?workspace=browser#home)，其中的日程保存在这台设备的浏览器。

## Agent 和 TimeSkill 在同一台电脑上

解压完整安装包，在这个目录运行 `npm ci`。对 Codex 或 OpenClaw 说「帮我接入这里的 TimeSkill，然后打开我的工作台」。已接入时只需说「打开我的工作台」。也可以在这台电脑的项目目录运行：

```sh
npm run connect -- --open-workbench
```

浏览器会打开本机服务实际使用的地址。解锁后收藏地址栏中的普通首页。下次用这台电脑的浏览器访问即可，个人服务需要在运行。每个用户在自己的电脑上做这一步，都会进入自己的数据。

## 可选：为自己的服务器保留固定网址

准备一个指向自己服务器的域名。以下命令中的 `time.example.edu` 替换为该域名。在服务器安装 Node.js 22.16 或以上版本和 Caddy。使用 Caddy 自动签发公网证书时，请确保域名解析正确，并让服务器的 80、443 端口可从公网访问。TimeSkill 的 Node 服务使用服务器本机的回环端口。[Caddy 安装](https://caddyserver.com/docs/install) · [HTTPS 部署条件](https://caddyserver.com/docs/quick-starts/https)

1. 登录服务器，进入**这位用户保存工作区的完整项目目录**。已有日程时沿用原目录及其中的 `data/onboarding/`。首次安装先解压完整包，再运行 `npm ci`。
2. 在该目录启动域名访问。保持前台进程运行，或让现有 Caddy 系统服务管理配置。

   ```sh
   npm run workbench:host -- https://time.example.edu
   ```

3. 在服务器的另一个**私人交互终端**、同一项目目录中运行下一条命令。用自己的手机或电脑在 60 秒内打开终端显示的一次性链接。每台新设备可分别领取一条。

   ```sh
   npm run workbench:host -- --login-link
   ```

4. 解锁后收藏地址栏中形如 `https://time.example.edu/#home` 的普通地址。让已接入的本人 Agent「打开我的工作台」，即可在新浏览器领取该域名的一次性登录链接。

如果服务器已经用 Caddy 托管其他站点，执行 `npm run workbench:host -- https://time.example.edu --configure-only`，按终端提示将生成的站点配置纳入原 Caddy 服务并重载。原有 Agent 继续使用当前工作区。每次需要让新浏览器登录时使用上面的 `--login-link`。工作台密钥和一次性链接只供这位用户使用。

长期运行时，使用服务器的进程管理器启动 Caddy，并为这位用户配置原安装器服务开机启动。其前台命令为 `node /srv/timeagent/scripts/lifepilot-onboarding.mjs --serve /srv/timeagent`，两处路径替换为这位用户的项目绝对路径，服务进程沿用拥有个人工作区的系统账号。[Caddy 后台服务指南](https://caddyserver.com/docs/running)

限制外部中转的网络环境中，已有 SSH 或 Docker 权限的用户也可以从自己的电脑建立连接。[SSH 和容器访问指南](installation.md#workbench-location)

## 已用 Docker 或手工环境变量运行个人服务

新版个人服务使用 `open_workbench` 工具生成登录链接。安装器会自动把这项能力授予本人的 Codex 和 OpenClaw。手工管理 `AGENT_SKILL_CLIENTS` 时，可在所有者专用凭据的 `tools` 中加入 `open_workbench` 并重启服务。此能力可以签发具有工作台读写权限的链接。为群组、多人共用的机器人或只读客户端使用独立凭据，只授予所需日程工具。

### 需要固定域名时

继续使用原实例的启动命令、数据库文件或 Docker 数据卷，以及原有工作台密钥和 Agent 凭据。在原服务环境保留 `AGENT_MODE=personal`，添加 `AGENT_PUBLIC_ORIGIN=https://time.example.edu`，让原服务用新版本重新启动。一个域名根路径对应一个实例。

同机运行 Caddy 和 Node 时，可以在现有 Caddyfile 加入下面的站点，将示例域名与端口换成此实例的实际值。Caddy 会将 HTTPS 请求转发给仍监听服务器回环地址的 Node 服务。

```caddyfile
time.example.edu {
    reverse_proxy 127.0.0.1:4310
}
```

如果 Caddy 与 Node 分别在两个容器中，将它们接入同一私有网络，给代理容器固定的内部 IP。Caddy 的上游填写 Node 容器服务名及端口，Node 的 `AGENT_TRUSTED_PROXY_IP` 填写它实际看到的代理 IP。只将代理的 HTTPS/HTTP 端口发布到公网。代理需保留原站点的 Host 并将 `X-Forwarded-Proto` 设为 `https`。[Caddy 反向代理文档](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

打开你的 HTTPS 首页，在解锁页使用自己原有的工作台密钥。若是由部署者管理的服务器，通过私下渠道向部署者获取本实例的解锁方式。手工部署沿用自身的身份配置；上文的终端一次性链接命令适用于安装器管理的工作区。HTTPS 书签供浏览器使用，Agent 则继续通过已授权的服务连接操作同一份数据。

## 同一台服务器上有多位用户

一个个人实例对应一位所有者。给每位用户分配独立的数据目录、Node 回环端口和登录凭据，分别接入其本人 Agent。每个实例只为自己的工作区签发浏览器链接。一个人使用两台设备时，可以分别向自己的 Agent 领取一条链接。使用固定域名时，A 和 B 也可分别使用 `a.example.edu`、`b.example.edu`，由同一个 Caddy 服务载入两份站点配置。

需要撤销服务器网页入口时，在该实例目录运行 `npm run workbench:host -- --disable`。如果使用独立管理的 Caddy 服务，也移除其对应站点配置并重载。个人数据继续保存在原工作区。
