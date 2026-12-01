[English](./README.md) | 简体中文

# @earendil-works/pi-env

[Pi Durable](../durable) 的远程执行环境：agent 的工具在另一台机器上运行（通常通过 SSH），而 Durable worker、它的存储和凭证留在本地。

- `pi-env`（`daemon/`）：一个运行在远程机器上的小型 Rust 程序。它通过 stdin/stdout 说一种带帧协议（[docs/protocol.md](docs/protocol.md)），并在该机器上执行文件操作和命令。
- `RemoteExecutionEnv`：一个 Durable `ExecutionEnv`，通过 `Connection` 与守护进程通信。它的结果与运行在远程机器上的 `NodeExecutionEnv` 一致，仅错误信息可能有差异（[docs/semantics.md](docs/semantics.md)）。

```ts
import { acceptHostKey, connectSsh, RemoteExecutionEnv, scanHostKey, sshConnection } from "@earendil-works/pi-env";

const target = { host: "gpu-box", knownHostsFile: "/data/ssh/known_hosts", hostKeyAlias: "pi-env-gpu" };
// 一次性操作：向所有者展示主机密钥指纹，由其带外比对后接受。
const { lines, fingerprints } = await scanHostKey(target);
await acceptHostKey(target, lines);

// 自动检测远程系统，若守护进程缺失则部署（以其 SHA-256 命名并在每次启动前校验），
// 并返回一个通过 ssh 启动它的连接。
const { connection } = await connectSsh(target);
const env = new RemoteExecutionEnv({ connection, id: "pi-env:gpu", cwd: "/home/me/project" });

// 或者惰性方式：直到第一个操作才真正发生任何事——那时才检测、部署并连接。
// 失败（无网络、主机密钥不受信任）会成为该操作的错误，下一个操作会再次尝试。
const lazy = sshConnection(target);
const lazyEnv = new RemoteExecutionEnv({ connection: lazy.connection, id: "pi-env:gpu", cwd: "/home/me/project" });
```

该包在 `bin/` 中为每个支持的远程系统附带守护进程。`ssh` 以 `BatchMode` 运行，使用固定别名对应用自有的 known-hosts 文件做严格主机密钥检查，不做任何形式的转发，无共享连接或配置的命令，也不转发本地 locale。在 Windows 上，检测和部署通过 PowerShell 进行，守护进程通过服务器的默认 shell（cmd.exe 或 PowerShell）启动。

`env.listFiles(path, options, context)` 在守护进程中列出一个目录之下的目录树，行为与不跟随符号链接的 `fd --hidden --exclude .git` 一致：以相对 `/` 路径返回文件、目录和链接，跳过 work tree 内被 git 忽略的内容，受 `maxEntries`、`maxBytes` 和 `timeoutMs` 限制并带有 `truncated` 标志，中止 context 即可停止。它是 Durable 的可选 `ExecutionEnv.listFiles`。过早发布（不支持该功能）的守护进程会报告 `not_supported`（`hello.features` 缺少 `listFiles`），调用方会回退到自己的目录遍历。对于本地会话，`LocalExecutionEnv` 就是 `NodeExecutionEnv` 加上通过同机守护进程实现的 `listFiles`：

```ts
const local = new Connection({ command: [localDaemon()] }); // 由调用方持有；关机时 close() 它
const env = new LocalExecutionEnv({ cwd: "/home/me/project", connection: local });
const listing = await env.listFiles(".", { exclude: ["node_modules"] }, context);
// { ok: true, value: { entries: [{ path: "src", kind: "directory" }, { path: "src/a.ts", kind: "file" }], truncated } }
```

`nodePlatform(await connection.info())` 以 Node 的命名（`win32`、`darwin`、`x64`、`arm64`）给出远程系统，与 `process.platform` 和 `process.arch` 的拼写一致。

`openTerminal(connection, options)` 在守护进程的伪终端中运行一个程序（默认是用户的登录 shell）：原始输出、输入、改变大小及其退出码，用于交互式终端。`localDaemon()` 是本机的守护进程，用于没有 SSH 的终端场景（`new Connection({ command: [localDaemon()] })`）。Windows 暂不支持终端。

支持的远程系统：x86-64 和 arm64 上的 Linux、macOS、Android（Termux）和 Windows。在 Windows 上，字符串命令像 `NodeExecutionEnv` 在该平台那样通过 Git Bash 运行；argv 命令则直接运行。

## 开发

`npm run build:daemon` 使用 Cargo 构建守护进程；测试通过管道与 `daemon/target/debug/pi-env` 通信，或与 `PI_ENV_DAEMON` 指定的二进制通信（CI 以这种方式测试 release 构建）。测试会针对 `RemoteExecutionEnv` 运行 Durable 的 env 一致性套件，并在同一台机器上比较随机操作序列以及 Durable 的工具与 `NodeExecutionEnv` 的行为。当设置了 `PI_ENV_SSH_HOST` 时，`test/ssh-external.test.ts` 会通过真实的 SSH 服务器运行该套件。
