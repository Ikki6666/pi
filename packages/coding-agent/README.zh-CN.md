<p align="center">
  <a href="https://pi.dev">
    <img alt="Pi logo" src="https://pi.dev/logo-auto.svg" width="128">
  </a>
</p>
<p align="center">
  <a href="https://discord.com/invite/3cU7Bz4UPx"><img alt="Discord" src="https://img.shields.io/badge/discord-community-5865F2?style=flat-square&logo=discord&logoColor=white" /></a>
  <a href="https://www.npmjs.com/package/@earendil-works/pi-coding-agent"><img alt="npm" src="https://img.shields.io/npm/v/@earendil-works/pi-coding-agent?style=flat-square&logo=npm&logoColor=white" /></a>
</p>

[English](./README.md) | 简体中文

> 新贡献者提交的新 issue 和 PR 会被自动关闭，维护者每天审阅已关闭的提交。参见 [CONTRIBUTING.md](https://github.com/earendil-works/pi/blob/main/CONTRIBUTING.md)。

# Pi

Pi 是一个极简、可扩展的 agent 工具框架（harness），你可以把它变成你自己的。

让 Pi 适应你的工作流，而不是反过来。通过[扩展（extensions）](docs/extensions.md)、[技能（skills）](docs/skills.md)、[提示词模板（prompt templates）](docs/prompt-templates.md)和[主题（themes）](docs/themes.md)定制 Pi。把它们打包成 [Pi 包（packages）](docs/packages.md)，通过 npm 或 git 分享。

Pi 自带强大的默认配置，但刻意跳过了子 agent（sub-agents）和计划模式（plan mode）等特性。你可以让 Pi 为你构建想要的功能，或者安装一个按你的方式实现这些功能的包。

你可以[交互式地](docs/usage.md)使用 Pi，用[print 或 JSON 模式](docs/cli.md)将其自动化，通过 [RPC](docs/rpc.md) 控制它，或者用 [Pi TypeScript SDK](docs/sdk.md) 构建应用。真实世界的集成示例请看 [OpenClaw](https://github.com/OpenClaw/OpenClaw)。

## 快速开始

安装命令行界面：

```bash
curl -fsSL https://pi.dev/install.sh | sh
```

Windows 上：

```shell
powershell -c "irm https://pi.dev/install.ps1 | iex"
```

安装器会锁定（pin）所有依赖，并用 `pi update` 更新 Pi。也可以直接用 npm 安装，但这种方式不会锁定传递依赖：

```bash
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
```

Pi 要求 Node.js 22.19 或更新版本。macOS、Linux 和 Windows 安装器可以在需要时自动安装它。正常的 npm 安装不依赖依赖项的生命周期脚本。

在 macOS 和 Linux 上，Nix 用户可以用 `nix profile add github:earendil-works/pi/stable` 安装最新 release。更新与锁定 release 请看 [quickstart](docs/quickstart.md#1-install-pi)。

在你想让 Pi 工作的目录中启动它：

```bash
cd /path/to/project
pi
```

使用内置 AI provider 时，在 Pi 内运行 `/login` 连接订阅或 API key，然后给 Pi 下达任务即可。

完整的设置和使用说明请看[文档](docs/index.md)。

## 分享你的 OSS 编码 agent 会话

如果你用 Pi 做开源工作，请分享你的编码 agent 会话。

公开的 OSS 会话数据有助于用真实开发工作流改进模型、提示词、工具和评估。

完整说明请看 [X 上的这篇文章](https://x.com/badlogicgames/status/2037811643774652911)。

发布会话时，使用 Hugging Face 账号和 Hugging Face CLI 的 [`badlogic/pi-share-hf`](https://github.com/badlogic/pi-share-hf)。

- 如何发布 Pi 会话的[演示视频](https://x.com/badlogicgames/status/2041151967695634619)
- 已发布的 Pi 开发会话：Hugging Face 上的 [`badlogicgames/pi-mono`](https://huggingface.co/datasets/badlogicgames/pi-mono)

## 开发

克隆仓库、安装依赖，然后从源码运行 Pi：

```bash
git clone https://github.com/earendil-works/pi
cd pi
npm install --ignore-scripts
./pi-test.sh
```

`pi-test.sh` 可以从任何目录调用，并保留调用者的工作目录。

提交改动前，运行：

```bash
npm run check
./test.sh
```

在开 issue 或 PR 之前请先阅读 [CONTRIBUTING.md](https://github.com/earendil-works/pi/blob/main/CONTRIBUTING.md)，它定义了贡献门槛、issue 质量标准和必需的检查项。仓库特定的实现、测试、依赖和发布规则请看 [AGENTS.md](https://github.com/earendil-works/pi/blob/main/AGENTS.md)。

## 许可证

MIT
