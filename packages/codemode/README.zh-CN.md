[English](./README.md) | 简体中文

# @earendil-works/pi-codemode

在一个 QuickJS VM（编译为 WebAssembly）中运行模型编写的 JavaScript，该 VM 唯一的能力就是调用注入的工具。嵌套的工具调用永远不会进入 LLM context；只有脚本的输出和返回值会。

脚本可以使用 `tools`、`ALL_TOOLS`、`text`、`image`、`exit`、`store` 和 `load`，并且可以以一行 `// @options:` 开头。coding agent 用它实现内置的 `codemode` 工具。它没有任何 pi 依赖，可以单独使用，把任何函数（远程 API、MCP 服务器、应用服务）暴露给模型编写的脚本。

该包在两类环境中运行。每类环境有自己的 sandbox 类，但共享同一套 API、同一个脚本环境和同一种结果格式：

| 环境 | Sandbox | 从哪导入 | 脚本在哪运行 |
| --- | --- | --- | --- |
| Node 和 Bun | `CodemodeSandbox` | `@earendil-works/pi-codemode` | 每次执行一个 worker 线程 |
| Cloudflare Workers 和 Durable Objects | `RemoteCodemodeSandbox` | `@earendil-works/pi-codemode/portable` | 单独部署的 Worker 中的一个 Durable Object |

参见[在 Node 和 Bun 上使用](#在-node-和-bun-上使用)和[在 Cloudflare Workers 上使用](#在-cloudflare-workers-上使用)。第三个 sandbox `InlineCodemodeSandbox` 在调用线程上运行脚本，适用于其他运行时，或 Cloudflare 上可以接受阻塞调用方的情况。

## 在 Node 和 Bun 上使用

```ts
import { CodemodeSandbox } from "@earendil-works/pi-codemode";

const sandbox = new CodemodeSandbox({
	timeoutMs: 60_000,
	tools: [
		{
			name: "read",
			execute: async (args, { signal }) => {
				const { path } = args as { path: string };
				return await readFile(path, "utf8");
			},
		},
	],
});

const result = await sandbox.execute(`
	const source = await tools.read({ path: "package.json" });
	text("bytes " + source.length);
	return JSON.parse(source).name;
`);

console.log(result.output); // [{ type: "text", text: "bytes 1234" }]
if (result.ok) console.log(result.value); // "@earendil-works/pi-codemode"
else console.error(result.error.kind, result.error.message);

await sandbox.close();
```

`code` 是一个 async 函数的函数体：`return` 和顶层 `await` 都可用。在脚本内部，每个 sandbox 都提供：

- `tools.<name>(args)` 返回一个 promise。参数和结果进行一次 JSON 往返。抛出异常的工具会以携带相同消息的 `Error` 拒绝。工具名也以标识符形式暴露：标识符中不合法的字符会变成 `_`（`toCodemodeIdentifier`），所以 `my-tool` 既是 `tools.my_tool` 也是 `tools["my-tool"]`。
- `ALL_TOOLS` 列出每个工具的 `{ name, description }`，`name` 是标识符形式。
- `text(value)` 向 `result.output` 追加一个文本项；非字符串的值会被 JSON 字符串化。`console.log/info/warn/error/debug` 会追加带 `console: true` 的文本项。
- `image(urlOrItem)` 追加一个图片项。它接受 base64 `data:` URL、`{ image_url }`，或图片块（`{ type: "image", data, mimeType }`，即 MCP 工具和 `@earendil-works/pi-ai` 产生的格式）。远程 URL 会被拒绝。
- `exit()` 立即成功结束脚本，保留其输出和 store 写入。
- 传给 sandbox 的 `globals` 会作为顶层函数被调用，例如 host 辅助函数 `image(ref)`。它们的行为像工具，但不会记录在 `result.calls` 中。形如 `models.classify` 的名字会把函数放到一个冻结的 `models` 对象上。设置 `spread: true` 后，`execute` 接收全部调用参数组成的数组而不是第一个参数；`signature` 会替换由 schema 生成的声明。
- `store(key, value)` 和 `load(key)` 同步读写 JSON 值。参见 [Store](#store)。
- 没有别的：没有 timer、`fetch`、`process`、`require`、模块或 `WebAssembly`。`eval` 和 `Function` 可以工作，但只能在同一个 VM 内产生更多代码。

`timeoutMs: Infinity` 会禁用 deadline；脚本随后一直运行直到它完成或 `signal` 中止它。一个等待永远不会完成的 promise 的脚本（没有挂起的工具调用，VM 也没有 timer 或 I/O）会立即失败而不是挂起。

`memoryLimitBytes` 限制 VM 的堆。超出限制的分配会在脚本内部以 `InternalError: out of memory` 失败。

中止（abort）、超时和 `close()` 都会请求终止 worker，而不等待 worker 退出。在 Bun 上，诸如长字符串 `String.prototype.indexOf` 之类的内建函数可能不轮询 QuickJS 的中断处理器，所以其 worker 可能一直计算到该内建函数返回为止。请求终止之后停止操作会对 worker unref，因为 `terminate()` 内部会 ref 它。这不能保证计算已经停止。在 Bun 1.4.0 上，一个挂起的 `terminate()` 即使有 `unref()` 也可能延迟宿主进程退出；取消结果和 `close()` 都不会等它。

限制并发量的 host 可以用 `onWorkerStarted(exited)` 跟踪 worker 的实际生命周期，`execute()` 或 `start()` 启动的每个 worker 都会调用它。它的 promise 在该 worker 退出时 resolve，而不是在脚本结果完成时：

```ts
const workers = new Set<Promise<void>>();
const sandbox = new CodemodeSandbox({
	onWorkerStarted(exited) {
		workers.add(exited);
		void exited.then(() => workers.delete(exited));
	},
});
```

请让并发槽位一直被占用直到 `exited` resolve。`close()` 不会等待这些 promise。

要强制准入（admission）限制，传入 `acquireWorker()`。它在 WASM 加载之后、每次创建 worker 之前同步运行。抛出异常即可在不启动 worker 的情况下拒绝该次执行；否则返回一个释放回调。sandbox 会在 worker 实际退出或 worker 构造失败时调用它一次。在多个 sandbox 实例之间共享预留状态，且不要在脚本结果完成时释放它。

## Store

`store`/`load` 让脚本跨执行保留值。sandbox 本身不持久化任何东西：把当前值作为 `options.store` 传入，成功的执行结果会以 `result.storeWrites`（`{ set, delete }`）报告脚本改了什么。失败的执行不报告写入。

```ts
const result = await sandbox.execute(`store("runs", (load("runs") ?? 0) + 1)`, { store: saved });
if (result.ok) {
	for (const key of result.storeWrites.delete) delete saved[key];
	Object.assign(saved, result.storeWrites.set);
}
```

`load` 返回的是副本，修改它不会改变 store。存储 `undefined` 会删除该 key。单个值最多 `MAX_STORE_VALUE_CHARS`（256 Ki）个字符的 JSON，所有值合计最多 `MAX_STORE_TOTAL_CHARS`（1 Mi）；更大的写入会在脚本内部抛出 `RangeError`。

## 源码格式

`parseCodemodeSource()` 接受一个脚本，其首行可以是一个 options 行：

```js
// @options: {"max_output_tokens": 2000, "timeout_ms": 30000}
const source = await tools.read({ path: "package.json" });
text(JSON.parse(source).name);
```

支持的字段有 `max_output_tokens`（输出 token 预算）和 `timeout_ms`（硬性 deadline）。sandbox 不会对它们采取行动，由调用方决定。options 行会被替换为空行，所以堆栈跟踪中的行号仍然与输入匹配。空输入、无效 JSON、未知字段、只有 options 行没有代码，或 options 行不在首行，都会抛出 `CodemodeSourceError`。`CODEMODE_SOURCE_GRAMMAR` 是一份 Lark 语法，供支持语法约束工具输入的 provider 使用。两者也可以从轻量的 `@earendil-works/pi-codemode/source` 入口获得。

## 打包 Node 和 Bun host

默认情况下，`CodemodeSandbox` 从已安装的包里加载 `quickjs-wasi/quickjs.wasm`，并启动与本包模块相邻的 worker 文件。当 host 被打包时两者都不在磁盘上，所以要把两者都传进去：

```ts
import { CodemodeSandbox, loadQuickJSWasm } from "@earendil-works/pi-codemode";

const sandbox = new CodemodeSandbox({
	tools,
	// 每个路径编译一次并缓存。
	wasm: loadQuickJSWasm(pathToQuickJSWasm),
	// 你的构建产物中的一个文件，内容包含 `import "@earendil-works/pi-codemode/worker";`
	workerUrl: new URL("./codemode-worker.js", import.meta.url),
});
```

`workerUrl` 接受 URL 或字符串。对于 Bun 编译的可执行文件，把 worker 作为附加的构建入口包含进来，并以字符串形式传入其相对源码路径，例如 `"./src/codemode-worker.ts"`；Bun 会从它内嵌的模块图解析这种形式。

## 在 Cloudflare Workers 上使用

`CodemodeSandbox` 需要 Node 或 Bun。它在 worker 线程中运行每个脚本，并从磁盘读取 QuickJS 二进制。Cloudflare Workers 两者都没有，而且不能在运行时编译 WebAssembly。另外两个 sandbox 拥有相同的 API、相同的脚本环境和相同的 `CodemodeResult`，只有 VM 的运行位置不同：

| Sandbox | VM 在哪运行 | 适用场景 |
| --- | --- | --- |
| `CodemodeSandbox` | 一个 worker 线程 | Node 和 Bun |
| `RemoteCodemodeSandbox` | 另一个 isolate，通常是单独 Worker 中的一个 Durable Object | 运行 agent 会话的 Durable Object |
| `InlineCodemodeSandbox` | 调用线程 | 其他任何有 WebAssembly 的地方，且可以接受阻塞调用方 |

后两者从 `@earendil-works/pi-codemode/portable` 导入，该入口没有 Node 导入。在 Cloudflare 上，`@earendil-works/pi-codemode/cloudflare` 提供可部署的 Durable Object 和由 Wrangler 编译的 QuickJS 模块。

### 为什么需要单独的 Worker

QuickJS 是同步运行的，所以一个正在计算的脚本会一直占住它的线程，直到它 await 一个工具。在 Cloudflare 上实测（2026 年 10 月），一个计算了十秒的脚本在两种部署方式下让会话对象的每个其他请求都整整延迟了十秒：

- 放在会话自己的 Durable Object 内
- 放在该对象加载的 Dynamic Worker 中

而在单独部署的 Worker 的 Durable Object 中，延迟约为 50 ms。因此 `RemoteCodemodeSandbox` 把工具和调用记录保留在会话中，只把 VM 发送到 sandbox Worker。每次工具调用都通过 Workers RPC 返回会话。

### 部署 sandbox Worker

完整的配置在 [`examples/cloudflare`](https://github.com/earendil-works/pi/tree/main/packages/codemode/examples/cloudflare)。sandbox Worker 只有一个文件：

```ts
// sandbox/src/index.ts
export { CodemodeSandboxDurableObject as CodemodeSandbox } from "@earendil-works/pi-codemode/cloudflare";

export default {
	fetch: () => new Response("Not found", { status: 404 }),
};
```

```jsonc
// sandbox/wrangler.jsonc
{
	"name": "pi-codemode-sandbox",
	"main": "src/index.ts",
	"compatibility_date": "2026-04-22",
	"workers_dev": false,
	"preview_urls": false,
	"migrations": [{ "tag": "v1", "new_sqlite_classes": ["CodemodeSandbox"] }],
	"limits": { "cpu_ms": 60000 }
}
```

在 sandbox Worker 的项目中安装 `@earendil-works/pi-codemode`，然后运行 `npx wrangler deploy`。Wrangler 会把 QuickJS（约 640 KB）打包为编译好的 WebAssembly 模块。该对象没有路由，不保留状态，从不使用它的存储。

### 从 agent 的 Worker 中使用

用 `script_name` 绑定该类。绑定从 agent 自己的 Worker 导出的类会带回上文所述的阻塞问题。

```jsonc
// agent/wrangler.jsonc
"durable_objects": {
	"bindings": [
		{ "name": "CODEMODE_SANDBOX", "class_name": "CodemodeSandbox", "script_name": "pi-codemode-sandbox" }
	]
}
```

然后替换 sandbox。工具、除 worker 专属的 `wasm`、`workerUrl`、`acquireWorker` 和 `onWorkerStarted` 之外的选项，以及结果都保持不变：

```ts
import type { CodemodeSandboxDurableObject } from "@earendil-works/pi-codemode/cloudflare";
import { RemoteCodemodeSandbox } from "@earendil-works/pi-codemode/portable";

interface Env {
	CODEMODE_SANDBOX: DurableObjectNamespace<CodemodeSandboxDurableObject>;
}

// 之前：new CodemodeSandbox({ tools, timeoutMs: 60_000 })
const sandbox = new RemoteCodemodeSandbox({
	tools,
	timeoutMs: 60_000,
	remote: () => env.CODEMODE_SANDBOX.getByName(sessionId),
});
const result = await sandbox.execute(code, { signal, store });
```

在 agent 的 Worker 中从 `/portable` 导入 sandbox。导入 `/cloudflare` 会把 QuickJS 也打包进去。`remote` 每次执行调用一次，负责挑选运行它的 Durable Object。

- **每个会话一个对象**，`getByName(sessionId)`，把一个会话的脚本放在一起。同一会话的两个脚本在一个线程上轮流执行。
- **每次执行一个对象**，`getByName(crypto.randomUUID())`，让每个脚本独立运行。

在本地用 `wrangler dev -c agent/wrangler.jsonc -c sandbox/wrangler.jsonc` 运行两个 Worker。

### Cloudflare 上的限制

- **中断预算（interrupt budget）。** 当脚本在不调用工具的情况下持续计算时，没有 timer 能运行，`Date.now()` 也不会前进。一个从不让出（yield）的脚本只受中断预算限制，不受 `timeoutMs` 限制。QuickJS 运行时会轮询中断处理器，sandbox 会统计轮询次数。超过预算后，执行以 `kind: "timeout"` 失败。
  - 默认的 `DEFAULT_INTERRUPT_BUDGET` 为 100,000 次轮询，在 Apple M 系列笔记本上约等于 2 秒的紧凑循环，在 Cloudflare 上约等于 10 秒。
  - 保持预算低于 Worker 的 `cpu_ms` 限制（默认 30 秒）。触及该限制会重置对象，而不是让单个脚本失败。
- **内存。** 每个 VM 默认最多 32 MiB。一个 isolate 中的所有 VM 共享其 128 MB。
- **修改限制。** Durable Object 会用它自己的限制约束每个请求，无论客户端要求什么。要修改限制，在 sandbox Worker 中继承它：

```ts
import { CodemodeSandboxDurableObject } from "@earendil-works/pi-codemode/cloudflare";

export class CodemodeSandbox extends CodemodeSandboxDurableObject {
	protected maxInterruptBudget = 200_000;
	protected maxMemoryLimitBytes = 64 * 1024 * 1024;
}
```

- **中止与超时。** `timeoutMs` 和 `signal` 会让调用方立即结束执行，标记为 `kind: "timeout"` 或 `kind: "aborted"`。远程 VM 会在它的下一次工具调用时停止。此刻正在计算的远程 VM 会继续运行，直到它调用工具或用尽预算。
- **计费。** 每次执行是一个 Durable Object 请求。执行运行期间，sandbox 对象按墙钟时长计费，包括等待工具的时间。

### 在调用线程上

当可以接受阻塞调用方时，例如在一个只处理单个请求的无状态 Worker 中，改为在调用方的线程上运行 VM。不需要部署任何额外的东西：

```ts
import { createInlineCodemodeSandbox } from "@earendil-works/pi-codemode/cloudflare";

const sandbox = createInlineCodemodeSandbox({ tools, timeoutMs: 60_000, interruptBudget: 50_000 });
const result = await sandbox.execute(code);
```

`createInlineCodemodeSandbox()` 会把 Wrangler 编译的 QuickJS 模块传给 `InlineCodemodeSandbox`。使用其他打包器时，从 `/portable` 导入 `InlineCodemodeSandbox`，并把你自己编译的模块作为 `wasm` 传入。

- **阻塞。** 正在计算的脚本会阻塞调用方，直到它 await 一个工具或用尽 `interruptBudget`。
- **栈。** QuickJS 的栈保护被降低到 `INLINE_MAX_STACK_SIZE`，让它在调用方较小的栈耗尽之前先触发。

## 给模型的声明

工具和 globals 可以携带 `description`、`inputSchema` 和 `outputSchema`（JSON Schema）。`renderDeclarations()` 会把它们转换为面向模型的工具描述所需的 TypeScript 声明：

```ts
renderDeclarations({ tools: sandbox.tools, globals: sandbox.globals });
// declare const tools: {
//   /** Read a file */
//   read(args: {
//     path: string;
//   }): Promise<string>;
// };
```

属性描述会变成 `//` 注释。类型无法表达的约束会以 tag 形式跟在后面，例如 `// @integer @minimum 1 @default 20`；当类型超出大小限制时它们最先被丢弃。Schema 只决定声明的形状，值不会对照它们校验。本地引用（`#/$defs/...`、`#/definitions/...`）会被展开；递归和远程引用渲染为 `unknown`。

## 与 pi-agent-core 一起使用

要给一个 `Agent` 配上 codemode 工具，把它其他的工具暴露给 sandbox，并把 `execute()` 包装为 `AgentTool`：

```ts
import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
	type CodemodeJsonSchema,
	CodemodeSandbox,
	type CodemodeTool,
	renderDeclarations,
} from "@earendil-works/pi-codemode";
import { Type } from "typebox";

const sandboxTools: CodemodeTool[] = agentTools.map((tool) => ({
	name: tool.name,
	description: tool.description,
	inputSchema: tool.parameters as CodemodeJsonSchema,
	outputSchema: (tool.outputSchema as CodemodeJsonSchema | undefined) ?? { type: "string" },
	execute: async (args, { signal }) => {
		const result = await tool.execute("nested", args as never, signal);
		if (tool.outputSchema && result.structuredContent !== undefined) return result.structuredContent;
		return result.content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
	},
}));

const codemodeTool: AgentTool = {
	name: "codemode",
	label: "Codemode",
	description: `Run JavaScript that calls tools as \`await tools.<name>(args)\`. Output with text() or return.\n\n${renderDeclarations({ tools: sandboxTools })}`,
	parameters: Type.Object({ code: Type.String() }),
	execute: async (_toolCallId, { code }, signal) => {
		const sandbox = new CodemodeSandbox({ tools: sandboxTools });
		try {
			const result = await sandbox.execute(code, { signal });
			const content = [...result.output];
			if (result.ok && result.value !== undefined) content.push({ type: "text", text: JSON.stringify(result.value) });
			if (!result.ok) content.push({ type: "text", text: result.error.stack ?? result.error.message });
			return { content, details: undefined, isError: !result.ok };
		} finally {
			await sandbox.close();
		}
	},
};
```

`result.output` 的条目已经具备 `@earendil-works/pi-ai` 的 `TextContent` 和 `ImageContent` 形状。直接调用 `tool.execute()` 会跳过 agent 的 `beforeToolCall` 和 `afterToolCall` 钩子。要让嵌套调用也应用这些钩子，请把每次调用通过 `@earendil-works/pi-agent-core` 的 `runToolCall()` 运行，就像 [mcp-codemode 示例](https://github.com/earendil-works/pi/tree/main/packages/agent/examples/mcp-codemode)那样。该示例还在脚本内部拒绝失败的嵌套调用，并把 codemode 与 MCP 工具结合起来。

## 确定性运行

`sandbox.start(code, options)` 以一种方式运行脚本：host 在重启后可以再次运行它并获得相同的行为，例如从其调用结果的持久化日志中恢复。`execute()` 不受影响。

只有 host 向 VM 递东西时 VM 才运行，而且它没有 timer 或 I/O，所以除了从环境读取的内容之外它是确定性的。`start()` 固定了这些：

- **时间：** `Date.now()` 读取 `startedAt`，然后是正在处理的结果的 `now`，绝不倒退。`performance.now()` 从 `startedAt` 开始计数。
- **随机性：** `Math.random()` 和 VM 的其他随机性来自 `seed`。
- **时区：** UTC，无论 host 的时区是什么。
- **垃圾回收：** `WeakRef` 和 `FinalizationRegistry` 不存在。
- **结果顺序：** host 用结果编号（1, 2, ...）应答每次调用，VM 严格按该顺序应用结果，无论传输层以什么顺序投递。

运行会声明自己的工具和 globals，host 自己应答每次调用：

```ts
const run = sandbox.start(code, {
	startedAt: Date.now(),
	seed: 7,
	tools: [{ name: "read", description: "Read a file" }],
	onStarted: (fingerprint) => {}, // 这个 VM 是什么：引擎版本、prelude 哈希、限制
	onCall: (call) => {
		// call.id 是 VM 自己为该调用编的号，按脚本发起的顺序。
		void readFile(call.args).then((text) => run.deliver(nextResult++, Date.now(), call.id, { ok: true, value: text }));
	},
	onIdle: (seq, issued) => {}, // 在结果 `seq` 之后（0 表示第一次运行），累计 `issued` 次调用
});
const result = await run.result;
```

除非给出 `timeoutMs`，运行没有 deadline。结果编号必须按 1, 2, ... 连续且无空缺。相同的脚本、`startedAt`、`seed`、工具（含其 `jsName`）、globals 和 store，以相同的顺序用相同的结果应答，就会在任何具有相同指纹的 VM 上产生相同的调用（相同参数）和相同的输出。要以脚本无法捕获的错误结束一次运行，中止它的 `signal`。

## 结果

`execute()` 从不因脚本失败而拒绝。`result.error.kind` 是以下之一：

| kind      | 含义                                                                     |
| --------- | --------------------------------------------------------------------------- |
| `script`  | 脚本抛出异常或解析失败；`stack` 指向 `codemode.js:<line>` |
| `timeout` | deadline 过期或中断预算用尽；已请求 VM 关闭 |
| `aborted` | `options.signal` 触发或调用了 `close()`；已请求 VM 关闭 |
| `sandbox` | VM 或其传输失败，例如 wasm trap、worker 文件缺失或远程失败 |

`result.output` 按脚本产生的顺序保存文本和图片项，失败的执行也是如此。host 会保留全部内容直到脚本结束，因此输出限制为 `MAX_OUTPUT_CHARS`（16 Mi）个字符的文本和 base64 图片数据，以及 `MAX_OUTPUT_ITEMS`（100000）个条目。超过任一限制，脚本以 `RangeError` 失败，即使它捕获了该错误。`result.calls` 列出每次工具调用及其 `status: "ok" | "error" | "cancelled"`。脚本返回时仍在运行（未被 await）的调用会通过该工具的 `signal` 中止，并报告为 `cancelled`。

## 工作原理

本节描述 `CodemodeSandbox`。其他 sandbox 共享相同的 host 侧、prelude 和 VM，只是替换了 worker 线程。参见[在 Cloudflare Workers 上使用](#在-cloudflare-workers-上使用)。

每次 `execute()` 启动一个 worker 线程（包括创建 VM 约 20 ms），该线程从编译好的 wasm 模块实例化一个全新的 QuickJS VM。这个 VM 是一个独立的 wasm 实例，拥有自己的线性内存。它唯一的导入是一个 WASI shim（时钟、随机数和 stdout/stderr 写入，worker 会丢弃这些写入）和一个 host 调用入口，因此脚本只能通过 worker 注册的函数触达 host。

worker 在 VM 内求值一个 prelude，它把唯一的 host 桥接放在闭包里，并在其上构建 `tools`、`console` 和 globals。脚本被编译为一个 async 函数体。

工具调用以消息的形式转发到 host 线程；host 运行工具并把 JSON 结果发回。host 持有 deadline 和中止信号。任何一方触发时，它会设置一个 VM 轮询的共享中断标志，然后调用 `worker.terminate()`。这个标志在 Bun 上是必需的，因为 `terminate()` 无法停止一个正在 wasm 中空转的线程（`while (true) {}` 或 `while (true) await null`）。

worker 把脚本执行从 host 线程上移开：QuickJS 同步运行，所以在 host 线程上空转的脚本会阻塞它的事件循环。

## 运行时说明

- Node 和 Bun 支持内存限制、中断，以及深递归时可捕获的 `RangeError`（QuickJS 的栈保护已启用；没有它 wasm 栈会溢出并 trap）。Bun 可能会在不可中断的内建函数执行期间延迟 worker 退出；结果不会等待退出。
- 堆栈跟踪使用 QuickJS 帧（`at f (codemode.js:2:31)`），并像 V8 一样带 `Name: message` 前缀。包装前缀与脚本共享第 1 行，所以行号是精确的；第 1 行上的列号有偏移。
- QuickJS 是解释器。胶水代码和过滤工具结果足够快；重计算比 V8 慢。
