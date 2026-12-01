[English](./README.md) | 简体中文

# @earendil-works/pi-durable

> **实验性。** API 在 release 之间可能不经通知而变更。

一个持久化 agent harness。会话、模型轮次、工具调用和你自己的状态在任何内容被展示之前就先提交到存储。如果进程在一轮中途死掉，重新打开存储会从停止之处继续工作。

基于 [`@earendil-works/pi-ai`](../ai/README.zh-CN.md) 获得模型访问能力，基于 `@earendil-works/chord` 管理文档状态。

## 目录

- [安装](#安装)
- [快速开始](#快速开始)
- [概念](#概念)
- [持久化与恢复](#持久化与恢复)
- [扩展（Extensions）](#扩展extensions)
- [工具](#工具)
- [代码模式（Code Mode）](#代码模式code-mode)
- [系统提示词](#系统提示词)
- [每会话 Agent](#每会话-agent)
- [设置（Settings）](#设置settings)
- [环境](#环境)
- [热重载](#热重载)
- [监视会话](#监视会话)
- [忙碌会话](#忙碌会话)
- [重置与交接](#重置与交接)
- [压缩（Compaction）](#压缩compaction)
- [Agent 事件（实验性）](#agent-事件实验性)
- [钩子（Hooks）](#钩子hooks)
- [更多会话与分叉](#更多会话与分叉)
- [中止与子 agent](#中止与子-agent)
- [子任务](#子任务)
- [任务图](#任务图)
- [自有状态](#自有状态)
- [用量与成本](#用量与成本)
- [存储](#存储)
- [错误](#错误)
- [示例](#示例)
- [设计文档](#设计文档)

## 安装

```bash
npm install @earendil-works/pi-durable @earendil-works/pi-ai @earendil-works/chord
```

## 快速开始

```typescript
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { AssistantEntry, createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";

const context = BACKGROUND_CONTEXT;

const models = createModels();
models.setProvider(openaiProvider()); // 读取 OPENAI_API_KEY

const harness = await Harness.open(new MemoryStorage(), { models, registry: createRegistry() }, context);
const root = await harness.root(context, { agent: { model: { provider: "openai", modelId: "gpt-6-sol" } } });

const submission = await root.submit({ type: "input", content: "What is the capital of France?" }, context);
const settled = await submission.wait(context);
if (settled.status === "done" && settled.type === "input") {
	const answer = await root.commit((tx) => tx.entry(AssistantEntry, settled.answer), context);
	console.log(answer?.model?.[0]);
}
await harness.close(context);
```

发生了什么：

- `Harness.open()` 在一个存储后端上打开一个 Session。`MemoryStorage` 把所有内容保留在内存中。
- `root()` 返回根会话，首次使用时以给定的 agent 选择创建它。会话是不可变条目（entry）的转写。
- `submit()` 把你的输入持久化地受理并返回一个 `Submission`。内置的生成任务调用模型并追加答案。
- `wait()` 在输入被回答（`done`）或失败（`unanswered`，附带原因）时 resolve。

每个异步调用都接收一个携带取消信息的 Chord `Context`。`BACKGROUND_CONTEXT` 从不取消。取消一个 wait 只取消该 wait，从不取消工作本身。

## 概念

- **Harness**：一个打开的存储加上在其上运行 agent 的机制。所有变更都经过同一行原子提交，任何内容在其提交被存储之前都不会展示。
- **会话（Conversation）**：一份转写。`root()` 首次使用时创建根会话；你可以创建更多会话并对它们分叉。`Conversation` 句柄不持有状态；用 `id` 比较句柄。
- **条目（Entry）**：一条不可变的转写记录，例如用户消息（`pi.user`）、模型响应（`pi.assistant`）、工具结果（`pi.tool-result`）、系统提示词变更（`pi.system`）、重置（`pi.reset`），或你自己的类型。模型只看到最近一次重置之后的条目。
- **提交（Commit）**：一次原子写入。`conversation.commit((tx) => ...)` 可以一起追加条目、编辑文档和创建任务；要么全部存储，要么全部不存。
- **文档（Document）**：存储在转写旁边的类型化 JSON 状态，在提交中变更。内置的文档持有每个会话的 agent 选择（`pi.agent`）、面向 provider 的会话身份（`pi.provider`）、正在运行的生成和工具（`pi.live`）、排队的提交（`pi.inbox`）和花费（`pi.usage`）。
- **任务（Task）**：一个持久化状态机，在每一步保存检查点，因此重启后的进程从最后一个检查点继续。每个任务都有所有者：它的会话，或另一个任务。Harness 把回答运行为内置任务：`pi.generation` 调用模型，并拥有其工具调用的 `pi.tool` 任务，等待它们，然后把运行交给下一个 generation。
- **提交项（Submission）**：你交给会话的东西，可以是用户输入或要写入的条目，你可以等待它。
- **轮次（turn）与运行（run）**：一个轮次是一次模型响应及其工具调用；一次运行是从一个输入到其最终答案之间的轮次。运行进行中时，会话是忙碌的。
- **扩展（Extension）**：一个命名的捆绑包，包含工具、系统提示词 section、钩子、包装器和任务。
- **注册表（Registry）**：本进程安装的扩展。它可以在 Harness 运行期间变化；新工作使用新状态。
- **Agent**：会话运行所用的配置：模型、思考级别、选中的扩展、工具、指令和工作目录。以名称形式按会话存储在 `pi.agent` 中，每次使用时对照注册表解析。

一次被回答的输入，以条目和任务表示：

```text
submit(input) → pi.user
  pi.generation → pi.system（仅当提示词或工具变更时）、pi.assistant（工具调用）
    pi.tool × n → pi.tool-result × n   （由 generation 拥有，它等待它们）
  pi.generation → pi.assistant（答案）→ submission done
```

## 持久化与恢复

使用 SQLite 或 JSONL 存储以跨重启保留会话：

```typescript
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const harness = await Harness.open(await openNodeSqliteStorage("./session.sqlite"), { models, registry }, context);
const root = await harness.root(context); // 与上次相同的 root
harness.resume(); // 继续上一个进程留下的任何未完成运行
```

被崩溃或关闭打断的工作保持待处理（pending）。`resume()` 启动任务调度器；提交或等待也会启动它。每个会话在 `pi.provider` 中有自己的持久化 UUIDv7，作为 `sessionId` 转发给 pi-ai，用于 provider 提示词缓存和会话亲和。它在重新打开、重试、重置、压缩和模型变更后都保持不变；子会话或分叉获得新的身份。旧式会话会在其第一次生成或压缩请求之前获得并持久化一个身份。

带相同 `requestId` 的重试提交会返回已存在的提交，而不是提交两次：

```typescript
const submission = await root.submit({ type: "input", content: "Hello", requestId: "greeting-1" }, context);
// 重启后：相同的请求 ID 找到相同的提交。
const again = await root.submit({ type: "input", content: "Hello", requestId: "greeting-1" }, context);
// again.id === submission.id
```

`harness.submission(id)` 按 ID 重新获取一个提交，例如在重启后等待它。

## 扩展（Extensions）

Harness 运行的代码，除其内置任务外，以命名扩展的形式出现，安装在你进程自有的注册表中：

```typescript
import { createRegistry, defineExtension, defineTool, hook, section, ToolTask } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";

const Coding = defineExtension({
	name: "coding",
	sections: [section("preamble", () => "You are a concise coding assistant.", { tag: false })],
	hooks: [hook(ToolTask, { beforeTool: (call) => (isDangerous(call) ? { block: "Needs approval" } : undefined) })],
});

const registry = createRegistry();
registry.install(CodingTools);
registry.install(Coding);
```

扩展可以携带 `tools`、`sections`、`hooks`、`wraps`（按名称装饰工具或 section）和 `tasks`。默认情况下每个会话按安装顺序选中每个已安装的扩展。注册表中的内容不存储；会话只存储扩展名称。

## 工具

`@earendil-works/pi-durable/tools` 提供 `read`、`write`、`edit` 和 `bash`，以及包含全部四个的 `CodingTools` 扩展。它们只通过调用所属的环境接触文件和进程（见[环境](#环境)）。

`read` 把图片文件作为一个图片块返回，调用它的程序得到一个 `ImageContent`。限制是模型的 `inputLimits.images.resize`，默认 2000x2000 像素和 4.5 MB base64。没有图片处理器时，它原样发送范围内（尺寸从文件头读取）的 PNG、JPEG、GIF 和 WebP 文件，不解码它们，并拒绝更大的文件和其他格式。有处理器时，它解码每张图片，按其 EXIF 方向转正，把 BMP 转为 PNG，并缩小以适配。基于 Photon 的处理器运行在 WebAssembly 上，只在你导入它时才加载：

```typescript
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node"; // 或 /images/cloudflare，或 /images 中的 createPhotonImages(wasm)
import { createCodingTools } from "@earendil-works/pi-durable/tools";

registry.install(createCodingTools({ images: await createNodePhotonImages() }));
```

没有图片输入的模型看到的是占位符而不是图片，`read` 会在诊断中说明这一点。`/images/node` 在 worker 线程中准备图片，所以大照片（一两秒的工作量）永远不会阻塞事件循环；worker 在 30 秒没有图片后退出，释放 Photon 的 WebAssembly 内存（`createNodePhotonImages({ worker: false, idleMs })`）。在其他环境中，`createPhotonImages()` 和 `/images/cloudflare` 在调用线程上工作，解码会占用图片完整大小的 WebAssembly 内存，且之后不会缩减；在 Cloudflare Workers 这类内存受限的 host 上，除非图片保持很小，否则不要带处理器。

用 TypeBox schema 定义你自己的工具。`defineTool()` 从 `parameters` 推导 `args` 的类型，Harness 会在 `execute()` 之前校验它。`api.output()` 流式输出运行中的输出，当 `execute()` 不返回 `output` 时它就成为结果：

```typescript
import { Type } from "@earendil-works/pi-ai";

const count = defineTool({
	name: "count",
	description: "Count from 1 to n",
	parameters: Type.Object({ n: Type.Number() }),
	execute: async (args, api) => {
		for (let i = 1; i <= args.n; i++) api.output(`${i}\n`);
		return {};
	},
});
registry.install(defineExtension({ name: "count", tools: [count] }));
```

每次调用都作为自己的持久化任务运行。它的意图在 `execute()` 运行之前就已提交。如果进程在调用中途死掉，重新打开时只有声明为 `replay: "safe"` 的工具才会重跑；否则模型得到一个 `interrupted` 错误结果，附带到目前为止已提交的输出。从 `execute()` 抛出异常给模型一个错误结果。结果还可以返回 `usage`，它会加入会话的[用量](#用量与成本)。它还可以返回 `control: { terminate: true }`：当本轮的每个结果都这样请求时，运行结束，不再发出模型请求。

结果有三个通道：`output` 给模型，`structuredOutput` 给调用工具的程序（见[从工具调用工具](#从工具调用工具)），`details` 给 UI。声明了 `structuredOutputSchema` 的工具返回匹配的 `structuredOutput`，Harness 会校验它。调用没有 schema 的工具的程序得到其有界输出：一个文本项作为字符串、一张图片作为其 `ImageContent`、没有内容作为 `""`，其他任何情况作为内容列表，错误结果也一样。`structuredOutput` 始终是工具自己的值：schema 工具的错误结果保留它返回的值，没有 schema 的工具其文本在 `tool_error` 诊断中，就像抛出异常的错误消息那样。转写只存储 `output` 和 `details`：

```typescript
const lines = defineTool({
	name: "lines",
	description: "Count the lines of a file",
	parameters: Type.Object({ path: Type.String() }),
	structuredOutputSchema: Type.Object({ lines: Type.Number() }),
	execute: async (args, api, context) => {
		const text = await readText(api, args.path, context);
		const count = text.split("\n").length;
		return { output: [{ type: "text", text: `${count} lines` }], structuredOutput: { lines: count } };
	},
});
```

缺失、未声明或无效的 `structuredOutput` 会把嵌套调用的结果变成带 `invalid_structured_output` 诊断的错误结果；对于模型发起的调用（模型从不看到它），它会被丢弃并通过 `onReport` 报告。错误结果可以省略它，此时程序在 `tool_error` 诊断中找到其文本；Harness 自己写入的错误结果（blocked、invalid、interrupted、aborted）不带它，它们的 `diagnostics` 说明出了什么问题。对一个 schema 工具的 `output` 做脱敏的 `afterTool` 钩子也必须对它的 `structuredOutput` 脱敏。内置的 `bash` 返回 `{ output, truncated, fullOutputPath?, exitCode }`，其中 `output` 是模型看到的保留尾部，用 `api.retainedOutput()` 读取，并以仍携带它的错误结果回答非零退出码。

后安装的同名扩展工具在两者都被选中时替换先安装的，`wrapTool()` 装饰胜出的那个工具：

```typescript
const Venv = defineExtension({ name: "venv", tools: [createBashTool({ commandPrefix: "source .venv/bin/activate" })] });
const Timing = defineExtension({
	name: "timing",
	wraps: [wrapTool(createBashTool(), (bash) => ({ ...bash, execute: (args, api, ctx) => timed(() => bash.execute(args, api, ctx)) }))],
});
```

### 从工具调用工具

工具用 `api.executeTool()` 调用另一个工具，就像代码模式脚本或 MCP 桥接那样。嵌套调用是调用方拥有的独立工具任务：它被校验、运行 `ToolTask` 钩子、保持自己的输出限制和重放策略，并把结果返回给调用方而不是转写：

```typescript
const testsPass = defineTool({
	name: "tests_pass",
	description: "Run the test suite and say whether it passed",
	parameters: Type.Object({}),
	execute: async (_args, api, context) => {
		const run = await api.executeTool("bash", { command: "npm test" }, context, { progress: false });
		// bash 没有完成时不存在，例如超时。
		const exitCode = (run.structuredOutput as { exitCode: number } | undefined)?.exitCode;
		return { output: [{ type: "text", text: exitCode === 0 ? "passed" : "failed" }] };
	},
});
```

- 调用方得到嵌套调用的 `taskId`、`structuredOutput`、`details`、`diagnostics`、`usage` 和 `isError`，而不是给模型看的 `output`。被阻止、无效、失败或中止的嵌套调用返回 `isError` 结果。`executeTool()` 本身在 `execute()` 已返回、调用方被中止或 Harness 关闭时拒绝；取消它的 `context` 只停止等待。
- 钩子能看到嵌套调用的 `call.parent`，所以守卫可以区别对待来自脚本的调用。
- 调用方运行期间，它的嵌套调用显示在 `docs["pi.live"].nestedTools` 中，带它们运行时的参数和完成后的 `summary`（错误、时长、用量），并作为带 `parentToolCallId` 和 `parentTaskId` 的工具事件。`progress: false` 让嵌套调用的运行输出不进入 `pi.live`。在调用方完成之前，它留下的运行中的嵌套调用会被中止，包括更早一次尝试发出的。调用方的结果消息不列出它的嵌套调用；它们的任务记录保留它们。
- 每个嵌套调用有一个 key，即它在调用方嵌套调用中的位置，除非调用方传入 `{ key }`。重放安全的调用方在崩溃后重跑并按相同顺序调用，或传入相同的 key，会拿回它已经发出的嵌套调用（已完成或仍在运行），而不是再次启动它们。被崩溃在其结果提交之前打断的嵌套调用遵循自己的 `replay` 策略，所以有外部效果的重放安全工具仍需要自己的幂等性。非重放安全的调用方从不重跑，所以重启后它未完成的嵌套调用被放弃，连同它们拥有的一切，然后才重新运行。
- 嵌套调用的 `usage` 计在自己的工具名下；在调用方的结果里传递它会计算两次。
- 嵌套结果不被保留：它们只存在于调用方的任务文档中（`NestedCallDoc`，每个嵌套调用一个，以 key 为键，持有 `{ taskId, result? }`），直到调用方完成。嵌套调用的任务记录只保留一个小回执。存储的结果正是 `executeTool()` 返回的内容，没有模型的 `output`，所以图片或 `bash` 尾部只存储一次。
- 没有什么限制调用的嵌套深度；带默认 `callers` 的工具甚至可以调用自己。在重要的地方限制 `callers`（见下）。

### 谁可以调用一个工具

工具上的 `callers` 说明了谁可以调用它：模型、通过 `executeTool()` 的其他工具，或两者（默认）。会话的 `modelTools` 收窄模型被提供的工具，而不把它们从工具那里拿走：

```typescript
const codemode = defineTool({ name: "codemode", callers: ["model"], ... }); // 脚本不能启动脚本
const search = defineTool({ name: "mcp__github__search", callers: ["tools"], ... }); // 从不提供给模型

// 模型只被提供 codemode；它的脚本调用 read、bash 和 MCP 工具。
await root.configure({ modelTools: [codemode] }, context);
// 模型被提供除 bash 之外的一切，脚本仍可以调用 bash。
await root.configure({ modelTools: { remove: [bash] } }, context);
```

`conversation.agent()` 解析这两个列表：`tools`（提供给模型）和 `callable`（嵌套调用在其中解析）。`tools` 仍决定什么被启用；`modelTools` 不能往里添加。

`deferred: true` 的工具在加载之前不提供给模型，但其他工具随时可以调用它。`@earendil-works/pi-durable/tool-search` 的 `tool_search` 工具（`createToolSearchExtension()`）让模型搜索这些延迟加载的工具，并用 `control.addTools` 加载匹配项，这会记录到 `modelTools` 中；已加载的工具在该分支上保持提供，压缩之后也是，而且 `codemode` section 会把延迟工具排除在外。把它用于大型工具集，例如 MCP 服务器的。

### 重启会放弃的任务

一个只在内存中被创建者 await、且创建者重启后从不 resume 的任务，可以用 `abandonOnRestart: true` 创建。当之后的 Harness 开始调度并发现它仍然存活时，它会被以 `abortReason: "restart"` 中止，连同它拥有的一切，在它们任何一个重新运行之前。非重放安全工具的嵌套调用会自动如此，这类工具用 `api.createTask()` 创建的子任务也一样。以此方式放弃、而定义缺失的任务会等到其扩展被安装，所以它的中止处理器仍能清理。它的调用方和会话与它一起等待；`harness.inspect()` 把它显示为被阻塞。那时中止它会使它变成孤儿，就像任何中止一样。

## 代码模式（Code Mode）

`@earendil-works/pi-durable/codemode` 添加一个 `codemode` 工具：模型编写 JavaScript，以 `await tools.<name>(args)` 的方式调用会话的工具，运行在 QuickJS sandbox（`@earendil-works/pi-codemode`）中。每次调用都是一个嵌套工具调用，只有脚本的输出到达模型。脚本能在重启后存活：它从停止之处恢复，不再重跑已完成的调用。

```typescript
import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode";

registry.install(createCodemodeExtension({ sandbox: new CodemodeSandbox({ memoryLimitBytes: 256 * 1024 * 1024 }) }));
```

扩展还添加一个 `codemode` 提示词 section，列出脚本可以调用的工具，以 TypeScript 声明形式呈现在 token 预算内；脚本用 `searchTools()`、`describeTool()` 和 `describeNamespace()` 找到其他的工具。用 `namespaces: [{ name, description, prefix }]` 按名称前缀给工具分组，例如 MCP 服务器的 `mcp__github__`。结果的读法与 coding agent 的一样：一个头部、脚本的输出，失败时还有已完成的调用；超过 `max_output_tokens` 的文本被截断，完整文本放在临时文件里。脚本还能得到 `models.*`：模型目录、`models.classify()` 和 `models.generateImages()`，它们作为内部工具的嵌套调用运行（`models: false` 关闭它们）。在 Cloudflare 上，改传 `RemoteCodemodeSandbox`。在脚本运行时关闭 sandbox（例如关机时）不是一种结果：脚本用下一个进程的 sandbox 恢复。失败的嵌套调用会在脚本中以错误文本拒绝，除非该工具声明了 schema 并且在出错时仍返回了自己的值：`tools.bash` 在非零退出码时也以 `{ output, exitCode, ... }` 完成，所以脚本应检查 `exitCode`。`store(key, value)` 和 `load(key)` 按会话保存 JSON 值；分叉看到的是它进入时的值。

它如何在重启后存活：sandbox 确定性地运行脚本（虚拟时钟、带种子的随机数、UTC），工具在把每个脚本得到的结果交出去之前先写入日志。重启后，工具再次运行脚本，按相同顺序把日志中的结果交给它，于是它以相同参数发出相同调用；这些调用按 key 重新附加到它们的嵌套调用，然后脚本继续。当脚本走了与之前不同的路径、sandbox 指纹或代码模式版本变化、或其 `timeout_ms` 在此期间已过，重跑会改为以错误结束该调用。重启时正在运行的嵌套调用遵循自己的重放策略。

## 系统提示词

系统提示词由选中扩展的 section 构成，在每次请求前按顺序渲染。一个 section 能看到解析后的 agent、为该请求构建的环境和已提交的文档：

```typescript
section("cwd", (input) => input.env?.cwd); // 渲染为 <cwd>\n...\n</cwd>；undefined 则省略
```

会话的 `instructions` 最后渲染，作为 section `instructions`。section 和工具变更以位置性 system 条目的形式存储在转写中。只有变化的部分会再次发送，这让 provider 提示词缓存保持有效。每次返回不同内容的 section（如当前时间）会破坏这一点。

## 每会话 Agent

每个会话把它的运行配置存在其 `pi.agent` 文档中。`configure()` 在一次提交中修改它；未设置的字段跟随宿主（host）：

```typescript
await root.configure(
	{
		model: { provider: "openai", modelId: "gpt-6-sol" },
		thinkingLevel: "high",
		extensions: { remove: [Coding] }, // 编辑宿主默认；数组则精确选中这些，按顺序
		tools: [readTool, bashTool], // 数组精确启用这些；{ remove: [...] } 去掉一些
		modelTools: [readTool], // 其中，只向模型提供 read；工具仍可以调用 bash
		instructions: "Only read; never edit files.",
		cwd: "/work/repo",
	},
	context,
);
await root.configure({ tools: null }, context); // null 把字段清回宿主默认
const agent = await root.agent(context); // 已解析：模型、扩展、工具、section、cwd
```

扩展和工具以对象传入、以名称存储，所以存储的名称比它的代码活得更久：扩展卸载后，选中它的会话只是暂时拿不到它，直到再次安装。`createConversation()`、`fork()` 和 `root()` 接受与 `agent` 相同的变更。任务所有的会话（如子 agent 的）以副本开始，复制其所有者会话的 agent。分叉以其父会话在分叉条目时的 agent 开始。请求的模型、提示词和被提供的工具在它被准备时就固定了；变更从下一次请求开始生效。工具调用和钩子使用其任务阶段解析到的 agent，环境在每次使用时从当前 `cwd` 构建，所以 `cwd` 或扩展变更可以影响模型已经发出的调用。

## 设置（Settings）

所有会话共享的运行策略以 `settings` 传入。它在每次使用时读取，从不存储，所以 getter 是活的，例如由设置文件支持：

```typescript
const harness = await Harness.open(storage, {
	models,
	registry,
	settings: {
		extensions: [CodingTools, Coding], // 默认选择；缺省：每个已安装的扩展
		stream: { timeoutMs: 120_000 },
		retry: { maxRetries: 3 },
		compaction: { reserveTokens: 16384 },
		progress: { partialIntervalMs: 100, outputIntervalMs: 100 },
		toolExecution: "parallel",
		contextRetentionMs: 600_000, // 空闲会话把上下文在内存中保留这么久（在 timer 无法被解引用的地方惰性检查）
		documentRetentionMs: 600_000, // 已加载而无人观察的文档在最后一次使用后保留这么久；被观察的始终保留
		get followUpMode() {
			return userSettings.followUpMode;
		},
	},
}, context);
```

## 环境

`env` 为每次工具调用、section 渲染和 `runtime.env()` 构建执行环境。它接收会话 ID、其 agent `cwd` 和已提交的读取，所以一个函数就能为每个会话提供一个目录或一个容器：

```typescript
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

const harness = await Harness.open(storage, {
	models,
	registry,
	env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? process.cwd() }),
}, context);
```

`env` 抛出的异常成为该调用的错误结果。没有环境时，内置工具以错误结果失败。每次调用一个全新的环境对象也没问题：`edit` 和 `write` 按环境的 `id` 和路径把变更序列化到一个文件。自定义 `ExecutionEnv` 应设置 `id`，让相同 id 在相同路径看到相同文件，例如每个容器一个 id。

宿主也可以直接使用环境，例如展示一个项目的文件。`openBinaryReader()` 读取一个已打开文件的字节范围，`openDirReader()` 分页读取一个目录，带 argv 数组的 `exec()` 不经 shell 运行程序，并报告每个输出块来自哪个流：

```typescript
const status = { stdout: "", stderr: "" };
await env.exec(["git", "status", "--porcelain=v2", "-z"], {
	onOutput: (text, _context, { stream }) => {
		status[stream] += text;
	},
}, context);
```

中止 context 即可停止一次调用；`cleanup()` 用于关闭环境。自定义环境可以用 `@earendil-works/pi-durable/testing` 的 `registerEnvConformance()` 自检，像下面的存储那样。

有些环境还实现可选的 `listFiles()`：列出某目录之下任意深度的文件和目录，如 `fd` 那样，跳过 git 忽略的内容，在边界处停止并带 `truncated`。`NodeExecutionEnv` 不实现；pi-env 的 `RemoteExecutionEnv` 和 `LocalExecutionEnv` 实现。方法缺失或以 `not_supported` 失败时，调用方回退到自己的遍历：

```typescript
const listing = await env.listFiles?.(".", { exclude: ["node_modules"], maxEntries: 50_000 }, context);
```

## 热重载

用已安装的名称安装扩展会就地替换它，一步完成：

```typescript
registry.install(await loadCodingExtension()); // 相同名称 "coding"：替换已安装的
```

`registry.uninstall(extension)` 移除该名称已安装的扩展，无论对象是什么。

已经开始的工作保留它所用的代码：运行中的工具调用在旧实现下完成，每个任务阶段只解析一次钩子和 agent，取自阶段开始时的注册表。下一个阶段、请求或调用使用新代码。重启后，再次安装相同的扩展；扩展 `tasks` 中的待处理任务在它被安装后恢复。

## 监视会话

UI 需要的一切都是已提交的状态。`viewState()` 以只读 Chord 状态返回会话的结构化视图，在每次触及它的提交之后更新：

```typescript
const view = await root.viewState(context);
view.subscribe((value) => {
	// value.entries：活动转写
	// value.docs["pi.live"]：运行中的 generation（流式部分、重试、deferred）和工具调用（output、details）
	// value.docs["pi.inbox"]、value.docs["pi.usage"]、value.docs["pi.agent"]、value.docs["pi.provider"]
	render(value);
});
// 之后：view.dispose();
```

`watch()` 投递相同的视图，并带每次提交的确切 Chord 操作，一次一个回调：

```typescript
const watch = await root.watch(context);
render(watch.value); // 附加时的状态
watch.start(async (value, ops) => {
	await send(ops); // 例如发给应用它们的远程客户端
});
// 之后：await watch.stop();
```

慢的 watch 最多保留 100 个未投递帧。之后，待处理帧被一个持有最新完整视图的帧替换。迟到或重连的客户端从当前视图开始；不重放任何东西。

部分答案和工具输出默认最多每 100 ms 提交一次，所以崩溃最多丢失这个窗口。`settings.progress` 可以修改间隔；存储是远程的宿主可以降低提交频率，例如 `{ partialIntervalMs: 500, outputIntervalMs: 500 }`。

## 忙碌会话

当运行正在处理一个输入时，会话是忙碌的。向忙碌的会话提交会把提交项排入会话的收件箱，视图中为 `docs["pi.inbox"]`：

```typescript
await root.submit({ type: "input", content: "Also run the tests" }, context); // follow-up（默认）
await root.submit({ type: "input", content: "Use pnpm, not npm", whenBusy: "steer" }, context);
await root.submit({ type: "input", content: "Only if idle", whenBusy: "reject" }, context); // 抛出 ConversationBusy
await root.submit({ type: "write", entry: { kind: "app.note", data: "user opened a file" } }, context);
```

- **Steer** 被放在当前工具轮之后，加入正在运行的工作。
- **Follow-up** 在运行回答时被放置，并启动下一次运行。
- **Write** 追加一个条目，不向模型询问任何东西。只含 `kind` 和 `data` 的 write 不改变模型看到的任何东西，所以它立即被追加，即使在运行中途，也从不排队：聊天消息一发送就出现在转写中。因此它可以出现在更早提交、仍在排队的项目之前，但会排在排队中的重置之后——那种情况下它会等待，以免重置隐藏它。带 `model`、`head` 或 `edits` 的 write 像 steer 一样等待下一个边界。
- `await submission.abort(context)` 撤回一个排队的提交项。
- [设置](#设置settings)的 `steeringMode: "all"` 和 `followUpMode: "all"` 一次性放置所有排队项，而不是每轮一个。

如果运行失败，排队项留在收件箱中，直到下一个输入或排队的 write 放置它们，最旧的优先。

输入被放置为 `pi.user` 条目。要以其他形式展示，给它一个带你的类型和数据的 `entry`；模型仍把 `content` 看作用户消息：

```typescript
await root.submit(
	{
		type: "input",
		content: "ann: can you check the build?",
		entry: { kind: "chat.mention", data: { author: "ann", text: "can you check the build?" } },
	},
	context,
);
// 放置为 { kind: "chat.mention", data: { author: "ann", ... }, model: [{ role: "user", content: "ann: can you check the build?" }] }
```

它的行为与任何其他输入一样：启动运行、steer、follow up 或拒绝，并被回答。排队期间，它的收件箱项携带该条目。类型不得以 `pi.` 开头。

## 重置与交接

`reset()` 开始一个新上下文。模型不再看到更早的条目，但它们留在存储中：

```typescript
await root.reset(undefined, context);                                  // 从零开始
await root.reset("We were fixing the flaky login test. Continue.", context); // 从交接说明开始
```

忙碌时，重置像 write 一样排队。当它在工具轮期间被放置时，当前运行结束。工具可以用 `control: { handoff: "..." }` 请求同样的事情。

## 压缩（Compaction）

压缩缩减模型看到的内容：它总结更早的条目，并追加一条 `pi.compaction` 条目，该条目持有摘要，并指向它保留的第一条条目。更早的条目留在存储中。

```typescript
const id = await root.compact("Keep the failing test names", context); // 手动，带可选指令
const { outcome } = (await harness.waitForTask(id, context)).state;
if (outcome.status === "completed" && outcome.result.submissionId !== undefined) {
	const placed = await (await harness.submission(outcome.result.submissionId, context))!.wait(context);
	console.log(placed.status); // "done"，或 "unanswered" 带原因 "stale"
}
```

摘要生成期间会话继续工作。会话空闲时摘要立即放置，否则在下一个轮次边界。Esc（`abort()`）取消手动压缩。

生成也会自行压缩，由[设置](#设置settings)控制：

```typescript
settings: {
	compaction: {
		enabled: true, // 自动压缩；手动 compact() 总是可用
		reserveTokens: 16384, // 超过 contextWindow - reserveTokens 时，下一次请求等待压缩
		keepRecentTokens: 20000, // 大致多少最近的上下文保持原样
		backgroundTokens: 32768, // 低于该值这个距离时，后台启动压缩；0 禁用
	},
}
```

当 provider 因为上下文太长而拒绝请求时，generation 压缩并重试一次。会在当前上下文开始之前就截断的摘要在放置时以 `stale` 完成，所以当多个在途时，截得最深的有效。总结的花费计入 `pi.usage`。`CompactionTask` 上的 `beforeCompact` 钩子可以拒绝或提供自己的摘要。

当 generation 在阻塞阈值处等待的压缩失败时，generation 也失败，不发送请求：其输入以 `unanswered`、`model_error` 和详情 `Compaction failed: <error>` 完成。发现没什么可压缩或被拒绝的压缩会让请求继续。

运行中的压缩列在 `docs["pi.live"].compactions` 中，带原因、尝试和重试退避。最新的失败留在 `docs["pi.live"].compactionFailure`（任务、原因、错误）中，直到某个压缩产出摘要。agent 事件添加 `compaction_start` 和 `compaction_end`（压缩失败时带 `error`），以及快照中的 `compactions` 和 `compactionFailure` 字段。

## Agent 事件（实验性）

对于想要 coding-agent 风格事件（`message_start`、`message_update`、`tool_execution_start`、...）而不是结构化状态的消费者：

```typescript
import { watchEvents } from "@earendil-works/pi-durable";

const stream = await watchEvents(harness, root.id, context);
initialize(stream.snapshot); // 条目、运行、在途 generation、工具、压缩、收件箱、agent、用量
stream.start(async (events) => {
	for (const event of events) console.log(JSON.stringify(event));
});
```

事件从提交派生，每次提交一个批次，并应用在快照之上。消息和工具更新携带增量：文本和思考追加、追加的工具调用参数文本、输出修剪和追加。当消费者落后超过 100 个批次时，它改为收到一个全新的 `snapshot` 事件。完整的一次运行流见 `test/examples/19-json.ts`。

## 钩子（Hooks）

钩子让扩展在选中它们的会话中观察或调整内置任务：

```typescript
import { GenerationTask, hook, ToolTask } from "@earendil-works/pi-durable";

const Guard = defineExtension({
	name: "guard",
	hooks: [
		hook(ToolTask, { beforeTool: (call) => (call.name === "bash" ? { block: "bash is disabled here" } : undefined) }),
		hook(GenerationTask, { onYield: (answer) => (needsMoreWork(answer) ? { continue: "Keep going." } : undefined) }),
	],
});
```

- **Generation：** `beforeRequest`（替换一次请求的消息）、`afterResponse`、`onYield`（以另一条用户消息继续运行）和 `afterTools`（一轮的工具完成后运行一次）。
- **Tools：** `beforeTool`（阻止或重写参数）和 `afterTool`（替换结果）。

要把钩子限制到某些会话，只在那些地方选中其扩展，例如用 `configure({ extensions: { add: [Guard] } })`。

## 更多会话与分叉

```typescript
const other = await harness.createConversation({ ownership: { kind: "ownerless" } }, context);
const fork = await root.fork(entryId, { ownership: { kind: "ownerless" } }, context);
```

分叉看到其父会话直到 `entryId` 的条目，并独立继续。它保留父会话在该条目时的 agent，但获得新的 provider 会话身份。两者都接受 `agent` 和 `init`，在创建提交中应用。

## 中止与子 agent

`await root.abort(context)` 停止一个会话：排队的输入被撤回（排队的 write 保留），其当前工作的每个任务被中止，调用在会话空闲时完成。

会话可以**被任务拥有**。子 agent 工具在 `api.commit()` 内以 `ownership: { kind: "task", taskId: api.taskId }` 创建其子会话，然后通过 `api.conversation(id)` 驱动它：

```typescript
const Subagent: Extension = defineExtension({
	name: "subagent",
	tools: [
		defineTool({
			name: "subagent",
			description: "Delegate a self-contained task to a subagent and get its answer back.",
			parameters: Type.Object({ task: Type.String() }),
			replay: "safe", // 崩溃后的重跑找到相同的子会话和提交
			execute: async (args, api, context) => {
				const child = await api.commit(async (tx) => {
					// 所有权索引记住该子会话，所以重跑会复用它。
					const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0];
					if (existing !== undefined) return existing.id;
					// 以本会话 agent 的副本开始：模型、扩展、工具、cwd。
					const created = await tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } });
					// 更便宜的模型，且没有自己的子 agent。
					await configure(tx, created.id, { model: haiku, extensions: { remove: [Subagent] } });
					return created.id;
				}, context);
				await api.details({ conversationId: child }, context); // 让 UI 附加到子会话
				const request = { type: "input", content: args.task, requestId: `subagent:${api.taskId}` } as const;
				const settled = await (await (await api.conversation(child, context))!.submit(request, context)).wait(context);
				return { output: [{ type: "text", text: settled.status }] };
			},
		}),
	],
});
```

被拥有的工作归属于其所有者：

- 中止该调用会中止子会话。调用失败也一样：`execute()` 抛出，或打断非重放安全调用的崩溃。
- 父会话只在子会话空闲时才空闲。
- 以 `{ background: true }` 创建的任务是一个边界：它拥有的工作在父任务中止后存活，且不让父任务保持忙碌。`root.abort(context, { background: true })` 也会中止它。

示例以产品代码的形式展示这两种模式：

- [`22-subagent-foreground.ts`](test/examples/22-subagent-foreground.ts)：上面的工具，返回子会话的答案。UI 通过调用的 `details` 找到子会话，并把子会话的事件缩进打印在调用之下。
- [`23-subagent-background.ts`](test/examples/23-subagent-background.ts)：一个 `subagent` 工具背后的持久化子 agent，可以 spawn、发消息（steer 或 follow-up）、等待、停止和列出它们。每个子会话由一个后台锚点任务拥有，所以父会话的 Esc 和空闲等待永远到不了它。每条消息由一个后台 reporter 任务投递，它一收到答案就以 follow-up 输入发回父会话；请求 ID 避免重启后重复发送消息或报告。

## 子任务

任务可以拥有子任务，以 `ownership: { kind: "task", taskId }` 创建，并通过提交一个 `waiting` 状态等待它们：

```typescript
pay: async (task, runtime, context) => {
	await runtime.commit(async (tx) => {
		const payments = [];
		for (const card of task.input.cards) {
			payments.push(await tx.createTask(Payment, { card }, { ownership: { kind: "task", taskId: task.id } }));
		}
		// 每笔支付都完成后在 `decide` 中恢复；第一个失败中止其余。
		return { status: "waiting", checkpoint: { phase: "decide", payments }, on: payments, policy: "failFast" };
	}, context);
},
decide: async (task, runtime, context) => {
	const outcomes = await runtime.outcomes(task.state.checkpoint.payments, context);
	// ...提交结账自己的结果
},
```

- **Waiting：** 任务在等待期间不运行代码。`allSettled` 下，`on` 中的每个任务都完成后恢复；`failFast` 下，第一个失败的子任务也中止其他。`allSettled` 的 `on` 也可以指定其他任务。
- **Finishing：** 一个任务在其拥有的工作仍在运行时结束，处于 `completing` 状态：其结果已决定，但它要等到那些工作完成后才变为终态，`waitForTask()` 也才返回。失败或中止的结果会先中止那些工作。
- **Aborting：** 中止自底向上运行。中止一个任务先中止它拥有的工作，它自己的中止处理器只在那些工作完成后才启动，所以每个任务撤销自己的效果。

[`24-child-tasks.ts`](test/examples/24-child-tasks.ts) 运行一个带四笔支付的结账：一张被拒的卡、一个被取消的结账，以及支付进行中的一次重启。

## 任务图

`harness.taskGraph(context)` 把 Session 的每个存活任务显示为一个 Chord 状态，用于任务面板或调试。每个节点有它的所有者边（`owner` 任务，或会话自有任务时为无）、它的状态、是否 `background` 或被标记中止，以及它拥有的会话。`harness.watchTaskGraph(context)` 以 watch 形式投递相同的值，就像会话的 `watch()`。

```typescript
const graph = await harness.taskGraph(context);
graph.subscribe((value) => {
	for (const node of Object.values(value.tasks)) {
		const status = node.state.status === "waiting" ? `waiting on ${node.state.on.join(", ")}` : node.state.status;
		console.log(`${node.id} ${node.kind} ${status}`, node.owner ?? `conversation ${node.conversationId}`);
	}
});
```

任务随创建它的提交出现，随使其终态的提交离开。状态是已提交的那些：`pending`、`running`、`waiting`（带 `on` 和 `policy`）和 `completing`（带被持有结果的状态）。重启后，之前 `running` 的任务在再次运行之前显示为 `pending`。一个 pending 任务是否因定义缺失而被阻塞不是图的一部分；`harness.inspect()` 报告它。图只列出存活任务：一旦子 agent 的所有者任务终态，其会话中之后的任务就是顶层节点，会话的 `ConversationRecord.owner`（也在其视图的 `conversation` 中）把它链接到父级。[`24-child-tasks.ts`](test/examples/24-child-tasks.ts) 在支付运行时打印结账的树。

## 自有状态

文档是与条目一起提交的类型化 JSON 对象。定义一个，然后在提交中编辑它：

```typescript
import { defineDoc } from "@earendil-works/pi-durable";

const Todos = defineDoc<{ items: string[] }>({
	kind: "app.todos",
	version: 1,
	scope: "conversation",
	history: "latest", // 或 "rewindable"，用 snapshotAsOf() 读取旧值
	fork: "initial", // 分叉以什么开始："initial"、"current" 或 "asOf"
	initial: () => ({ items: [] }),
});

await root.commit(async (tx) => {
	(await tx.doc(Todos, root.id)).items.push("write docs");
}, context);
console.log(await harness.snapshot(Todos, root.id, context));
```

`harness.watchDoc()` 和 `harness.documentState()` 观察一个文档，就像上面的视图。`HarnessOptions.conversationCreated(tx, conversation)` 在每个创建或分叉会话的提交中运行，包括工具的原始 `tx.createConversation()`，所以每个会话都得到你的文档；`createConversation()`、`fork()` 和 `root()` 中的 `init` 在同一提交中写入每次调用的数据。扩展的工具、section 和钩子通过 `api` 或 `input.read` 读取自己的文档，把缺失的文档当作其默认值（[`11-extension-state.ts`](test/examples/11-extension-state.ts)）。

## 用量与成本

每个会话把 token 和成本总计保存在 `docs["pi.usage"]` 中：模型响应按 `provider/model`，报告用量的工具结果按工具名。失败和中止的尝试也计入。对整个 Session：

```typescript
const usage = await harness.usage(context); // { models: { "openai/gpt-6-sol": Usage }, tools: {...} }
```

## 存储

| 后端 | 导入 | 说明 |
|---|---|---|
| Memory | 包根的 `MemoryStorage` | 不持久化任何东西。 |
| SQLite | `@earendil-works/pi-durable/storage/sqlite/node` 的 `openNodeSqliteStorage(file)` | 一个数据库文件。WAL 模式加 `synchronous = NORMAL`：提交能在进程崩溃后存活；断电或宿主故障时可能丢失最新提交。 |
| JSONL | `@earendil-works/pi-durable/storage/jsonl/node` 的 `openNodeJsonlStorage(directory, context)` | 一个目录下的追加式文件。传 `{ fsync: true }` 在每个提交标记前 flush。它也把全部历史保留在内存中，所以内存随它增长；长期运行的 agent 请用 SQLite。 |
| Cloudflare Durable Object | `@earendil-works/pi-durable/storage/sqlite/cloudflare` 的 `openDurableObjectSqliteStorage(ctx.storage)` | 一个 SQLite 后端 Durable Object 的 SQLite 存储；提交就是它的存储事务。 |

SQLite 存储在共享数据库时可以为表和索引加命名空间：向 `SqliteStorage.open(database, options)`、`openNodeSqliteStorage(path, options)` 或 `openDurableObjectSqliteStorage(ctx.storage, options)` 传 `{ prefix: "pi_" }`。存储把带前缀的名称渲染进 SQL，适配器无需支持。前缀必须是 SQLite 标识符，且不能以 `sqlite_` 开头；宿主可以保留更多，如 Durable Objects 的 `_cf_`。修改前缀不会迁移已有数据。

通过 Cloudflare 适配器以相同存储对象打开的多个 Pi 存储会自动共享一个操作队列。要与宿主表共享数据库，创建一个适配器并把 Pi 和所有宿主查询都用它；直接存储调用绕过队列，可能被 Pi 事务回滚：

```typescript
const database = new DurableObjectSqliteDatabase(ctx.storage);
const piStorage = await SqliteStorage.open(database, { prefix: "pi_" });
await database.exec("CREATE TABLE IF NOT EXISTS host_notes (text TEXT)");
await database.run("INSERT INTO host_notes (text) VALUES (?)", text);
```

一个进程同一时间持有一个存储；没有跨进程锁。可移植的 SQLite 和 JSONL 核心（`/storage/sqlite`、`/storage/jsonl`）不依赖 Node API，例如在 Bun 或 Cloudflare Durable Objects 上运行，只需一个异步的 `SqliteDatabase` 门面或 `@earendil-works/pi-durable/env` 的 `FileSystem`。

SQLite 适配器实现基于 promise 的 `exec`、`run`、`get`、`all`、`transaction` 和 `close`。`run`、`get` 和 `all` 接收 SQL 文本加位置绑定；适配器可以按 SQL 文本缓存预编译语句。事务回调接收一个事务句柄；事务内的所有工作都必须使用它，句柄在回调完成时过期。适配器必须把不相关的操作和其他事务排队直到事务结束，所以在回调内调用 `database` 本身永远不会完成：

```typescript
await database.transaction(async (transaction) => {
	await transaction.exec("CREATE TABLE example (value TEXT)");
	await transaction.run("INSERT INTO example (value) VALUES (?)", "stored atomically");
});
```

自定义后端可以用任何 Vitest 或 Jest 兼容的运行器运行共享一致性套件：

```typescript
import { registerStorageConformance } from "@earendil-works/pi-durable/testing";
import { describe, expect, it } from "vitest";

registerStorageConformance({ describe, expect, it }, "My Storage", async (use) => {
	const storage = await openMyStorage();
	try {
		await use(storage);
	} finally {
		await closeMyStorage(storage);
	}
});
```

包根会加载 TypeBox，因为工具任务用 pi-ai 的 `validateToolArguments()` 校验参数。未打包时约占 23 MB 峰值 RSS，tree-shaken 打包后约 4 MB。

## 错误

三条规则决定一个错误会怎样：

1. **存储错误终止 Harness。** 碰到它的调用以该错误拒绝。它之后的一切和每个待处理的等待都以 `SessionFailed` 拒绝（其 `cause` 是该错误）；watch 和事件流以 `session_failed` 结束；运行中的任务收到它们的中止信号；`onReport` 收到一次该错误。Harness 然后自行关闭。没有重试；自定义存储自行重试其暂时性故障。重新打开以恢复：提交是原子的，所以存储是一致的，用相同 `requestId` 重新提交会找到已受理的提交。
2. **无效请求只让那次调用失败：** 存储对坏游标、未知会话或文档不保留的历史抛出 `StorageRequestError`。被你取消的读取也只失败它自己。
3. **你的代码只让它自己的单元失败：** 抛出异常的任务阶段使该任务失败，抛出异常的工具得到错误结果，抛出异常的钩子被报告并跳过（`beforeTool` 阻止调用），抛出异常的提交回调回滚该提交。抛出异常或返回被拒绝 promise 的监听器被报告，其他监听器仍运行。例外是 `snapshot()` 抛出异常的宿主 `RegistryReader`：Harness 没有它无法调度，所以像存储错误那样使 Harness 失败。

`harness.closed` 在 Harness 关闭后完成，无论是因为 `close()` 还是存储错误之后，所以宿主可以像这样在失败时重启：

```typescript
harness.closed.then((end) => {
	if (end.reason === "failed") reopen(end.error);
});
```

失败会自行关闭 Harness；`closed` 在那次关闭完成后完成，即使存储无法干净关闭。关闭会等待运行中的任务代码返回，所以忽略其中止信号的代码会延迟 `closed`。

## 示例

可运行示例位于 [`test/examples`](test/examples)。在该包目录下运行一个：

```bash
node --conditions=source --experimental-strip-types test/examples/14-chat.ts
```

| 示例 | 展示 |
|---|---|
| [14-chat](test/examples/14-chat.ts) | 一次问答 |
| [16-real-model](test/examples/16-real-model.ts) | 从 OpenAI 流式输出答案 |
| [17-coding-tools](test/examples/17-coding-tools.ts) | JSONL 存储上使用工具的一轮 |
| [18-print](test/examples/18-print.ts) | Print 模式：提交提示词，打印答案 |
| [19-json](test/examples/19-json.ts) | JSON 模式：agent 事件或原始视图操作，在 SQLite、JSONL 或内存上 |

| 示例 | 展示 |
|---|---|
| [20-inbox](test/examples/20-inbox.ts) | 忙碌时的 steer、follow-up、write 和撤回 |
| [21-late-join](test/examples/21-late-join.ts) | 运行中途附加视图和事件流 |
| [22-subagent-foreground](test/examples/22-subagent-foreground.ts) | 调用拥有其子会话的重放安全子 agent 工具，子会话事件缩进显示在调用之下 |
| [23-subagent-background](test/examples/23-subagent-background.ts) | 持久化子 agent：spawn、steer、停止、列表，答案回报，重启安全 |
| [24-child-tasks](test/examples/24-child-tasks.ts) | 拥有并等待四笔支付的结账：failFast、中止、重启 |
| [25-compaction](test/examples/25-compaction.ts) | 长聊天在后台、手动以及上下文溢出后压缩 |
| [26-coding-agent](test/examples/26-coding-agent.ts) | CodingTools、来自设置对象的活设置、跟随会话目录的环境 |
| [27-plan-mode](test/examples/27-plan-mode.ts) | 只读计划模式：带自己文档的扩展，用 `configure()` 切换 |
| [28-reviewer](test/examples/28-reviewer.ts) | 带自己的模型、扩展、工具、目录和评审循环的评审会话 |
| [29-sandbox-per-conversation](test/examples/29-sandbox-per-conversation.ts) | 每会话一个环境，从应用文档查找 |
| [30-tool-override](test/examples/30-tool-override.ts) | 部分会话的同名 bash，以及给胜出 bash 计时的包装器 |
| [31-reload-and-restart](test/examples/31-reload-and-restart.ts) | 调用中途热重载扩展，以及存储的选择在重启后存活 |
| [00](test/examples/00-conversation.ts)–[13](test/examples/13-recovery.ts) | 底下的层次：会话、文档、分叉、watch、Harness、agent 配置、热重载、扩展状态、任务、恢复 |

调用 OpenAI 的示例需要 `OPENAI_API_KEY`；其他大多使用 faux provider。

## 设计文档

- [`docs/spec.md`](https://github.com/earendil-works/pi/blob/main/packages/durable/docs/spec.md)：规范性规范

基准测试：`npm run bench:storage`、`npm run bench:storage:memory`、`npm run bench:tool-output` 和 `npm run bench:nested-tools`。

## 许可证

MIT
