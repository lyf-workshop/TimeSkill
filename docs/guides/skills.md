# LifePilot Agent Skills

每个技能是一个独立目录，包含 `SKILL.md` 和无第三方依赖的 Node 客户端。业务逻辑、数据、权限和审批在 LifePilot 核心服务中执行。启用或关闭技能只影响 Agent 工具调用，工作台仍可进行手动管理。多个技能共享的工具在任一所属技能启用且客户端已获授权时可用。

| 客户端 | 安装位置 |
| --- | --- |
| Codex | 项目根目录 `.agents/skills/`。 [Codex 项目级目录](https://developers.openai.com/api/reference/cli) |
| Claude Code | 项目根目录 `.claude/skills/`。 [Claude Code Skills](https://code.claude.com/docs/en/skills) |
| OpenClaw | Agent 工作区 `skills/` 或 `.agents/skills/`。 [OpenClaw Skills](https://docs.openclaw.ai/agent#skills) |
| Gemini CLI | 用户目录 `~/.gemini/skills/` 或项目的 `.gemini/skills/`。[Gemini CLI Skills](https://geminicli.com/docs/cli/skills/) |
| Qoder | `.qoder/skills/`，或通过扩展页面上传下载得到的 ZIP。 [Qoder Skills](https://docs.qoder.com/qoder/skills) |

把下载解压得到的完整技能目录放到所选位置。Agent 执行脚本的环境需要 Node.js 及访问本机 LifePilot 实例的权限。远程沙箱需要有相应网络部署和授权方式。

## 配置客户端

1. 启动 `AGENT_MODE=personal` 的 LifePilot。为工作台设置独立的 `AGENT_WORKBENCH_TOKEN`。
2. 在 `AGENT_SKILL_CLIENTS` 中为每个 Agent 提供 `id`、随机 `token` 和确切的 `tools` 名称列表。工作台展示技能对应的工具。
3. 把该客户端令牌注入调用进程的 `LIFEPILOT_SKILL_TOKEN`，默认访问 `http://127.0.0.1:4310`。可用 `LIFEPILOT_URL` 修改本机端口。

不同客户端有各自的权限限制和提案身份，共享工作区中获准的资源。用户在工作台决定执行或拒绝提案。后台同步和提醒由服务运行。

## 测试调用

```powershell
node .agents/skills/schedule-import/scripts/lifepilot.mjs list_tools
'{"status":"todo"}' | node .agents/skills/task-manager/scripts/lifepilot.mjs list_tasks --stdin
node .agents/skills/schedule-import/scripts/lifepilot.mjs parse_intake --kind schedule --file public/examples/course-schedule.pdf
```

启动 stdio MCP 的命令为 `node scripts/lifepilot-mcp.mjs`，使用相同的进程环境。它负责协议握手、作用域发现及工具调用。客户端重试写入时，应向 `lifepilotRequestId` 传入同一个请求号。通过 REST 请求时使用 `requestId`，CLI 使用 `--request-id`。

便携 ZIP、独立 CLI 和真实 stdio MCP 进程已在隔离工作区联调。Codex 原生 app-server 的 `skills/list` 与 OpenClaw 2026.11.10 的 `skills list --json` 均实际发现全部 10 个 LifePilot 项目技能。OpenClaw 实测运行在隔离的 Node.js 24.22.3 环境。Claude Code、Gemini CLI 和 Qoder CLI 可通过安装器注册个人 MCP。各客户端使用自己的凭据，共享同一工作区的日程与规则。
