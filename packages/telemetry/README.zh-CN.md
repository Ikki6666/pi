[English](./README.md) | 简体中文

# @earendil-works/pi-telemetry

面向 pi 包的厂商中立遥测契约（telemetry contracts）与类型化 schema 工具。

该包提供：

- 一套显式的、基于回调的 `TelemetryContext` / `TelemetrySpan` 契约；
- 一个共享的 `NOOP_TELEMETRY_CONTEXT`；
- 一个参考实现 `InMemoryTelemetryContext`；
- 带推断 TypeScript 类型的可序列化 schema 定义；
- 没有 exporter、没有全局 current-span 状态、不依赖任何遥测后端。

应用可以直接使用内存参考实现，或为 OpenTelemetry、Sentry、日志或其他后端提供适配器。Pi 包显式传递 telemetry context，并单独定义自己的领域 schema。

## 目录

- [安装](#安装)
- [Telemetry 概念](#telemetry-概念)
- [核心 Context API](#核心-context-api)
- [适配器契约](#适配器契约)
- [No-op Context](#no-op-context)
- [内存引用适配器](#内存引用适配器)
- [适配器一致性](#适配器一致性)
- [类型化 Schema](#类型化-schema)
  - [开始与完成属性](#开始与完成属性)
- [Schema 元数据](#schema-元数据)
- [Pi 包集成](#pi-包集成)
- [安全与可移植性](#安全与可移植性)
- [API 参考](#api-参考)
- [开发](#开发)
- [许可证](#许可证)

## 安装

```bash
npm install @earendil-works/pi-telemetry
```

## Telemetry 概念

遥测描述的是程序在运行期间做了什么。该包用 span、attribute、event、status 和显式 context 来对这种工作建模：

| 概念 | 通俗含义 |
|---|---|
| **Span** | 一次操作的带时间记录，例如加载一个账号或发起一次 AI 请求。它在工作开始前开始，在工作结束时结束。 |
| **父 span 与子 span** | 操作可以包含更小的操作。一个请求 span 可能包含一次缓存查找和一次数据库查询。它们共同构成一棵树，显示时间花在了哪里。 |
| **Attribute** | 挂在 span 上的具名事实，例如 `provider: "openai"`、`cache.hit: true` 或 `item_count: 12`。attribute 描述操作及其结果。 |
| **Event** | span 期间某个时点上的具名事件，例如 `retry.scheduled` 或 `cache.lookup`。event 没有时长，可以携带自己的 attribute。 |
| **Status** | 操作的结果：`ok` 或 `error`。错误 status 可以包含错误名称和消息。 |
| **Context** | 一个句柄，标识新工作在 span 树中归属于哪里。从某个 context 启动 span，会让它成为该 context 的子 span。 |

例如，加载一个账号可能产生这样的遥测：

```text
example.account.load                         span
├─ attributes: account.id=123, found=true   该 span 的事实
├─ event: example.cache.lookup              span 期间的事件
│  └─ attribute: cache.hit=false            该 event 的事实
└─ status: ok                               最终结果
```

span 是诊断数据，不是业务状态。记录它不得改变账号加载是否运行、成功、失败或被持久化。适配器把这些通用概念翻译为 OpenTelemetry、Sentry、日志或其他后端使用的对应概念。

## 核心 Context API

`TelemetryContext` 围绕一个回调启动 span。回调接收一个 `TelemetrySpan`，它同时也是子 span 的显式父 context。

```typescript
import {
  NOOP_TELEMETRY_CONTEXT,
  type TelemetryContext,
} from '@earendil-works/pi-telemetry';

async function loadAccount(
  accountId: string,
  telemetryContext: TelemetryContext = NOOP_TELEMETRY_CONTEXT,
) {
  return telemetryContext.startSpan(
    {
      name: 'example.account.load',
      attributes: { 'example.account.id': accountId },
    },
    async (span) => {
      const account = await readAccount(accountId);
      span.setAttributes({ 'example.account.found': account !== undefined });
      return account;
    },
  );
}
```

把回调的 span 传给更低层的工作，即可形成显式嵌套：

```typescript
return telemetryContext.startSpan({ name: 'example.parent' }, async (parentSpan) => {
  return parentSpan.startSpan({ name: 'example.child' }, async (childSpan) => {
    childSpan.addEvent('example.cache.lookup', { 'example.cache.hit': true });
    return performWork();
  });
});
```

没有公开的 `end()` 方法。`startSpan()` 持有完成（settlement）逻辑，在回调的值或 promise 完成之前保持 span 打开。对于以正常返回值表示的预期失败，请显式设置 status：

```typescript
return telemetryContext.startSpan({ name: 'example.save' }, async (span) => {
  const result = await save();
  if (!result.ok) {
    span.setStatus({
      status: 'error',
      error: { name: 'SaveError', message: result.reason },
    });
  }
  return result;
});
```

## 适配器契约

适配器实现 `TelemetryContext`，把通用 API 桥接到它的后端。它必须：

- 同步地、恰好一次地创建子 span 并调用回调；
- 保留回调的返回值和拒绝值，同步抛出后返回一个以相同值拒绝的 promise；
- 在返回的 promise 完成之前保持原生 span 打开；
- 把正常完成视为 `ok`，把抛出/拒绝视为错误，除非已显式设置 status；
- 让重复的 `setStatus()` 调用后写优先（last-write-wins）；
- 合并 `setAttributes()` 调用，后定义的值替换先定义的值，`undefined` 被忽略；
- 让记录方法同步、被动且不抛出异常；
- 忽略完成（settlement）之后的调用；
- 原子地忽略失败的记录调用，抑制后端失败，并且仍然恰好一次地执行业务回调。

适配器可以在内部激活后端原生的环境上下文（ambient context）以实现自动埋点，但 pi 代码始终通过 `TelemetryContext` 参数传播父级。Exporter 的缓冲、flush、采样、后端 ID 和后端特定的 context 对象都属于适配器。请用[适配器一致性套件](#适配器一致性)检查这些可观察语义。

## No-op Context

遥测可选时使用 `NOOP_TELEMETRY_CONTEXT`：

```typescript
import { NOOP_TELEMETRY_CONTEXT } from '@earendil-works/pi-telemetry';

const result = await NOOP_TELEMETRY_CONTEXT.startSpan(
  { name: 'example.operation' },
  () => runOperation(),
);
```

no-op context：

- 同步调用回调；
- 保留返回值和异步拒绝，并把同步抛出转换为以相同值拒绝的 promise；
- 使用一个共享的冻结惰性 span，包括嵌套 span；
- 不检查也不保留名称、attribute、event 或 status。

## 内存引用适配器

`InMemoryTelemetryContext` 是后端中立的参考实现。它适用于测试、本地诊断，以及有意想要进程内捕获而不带 exporter 的应用：

```typescript
import { InMemoryTelemetryContext } from '@earendil-works/pi-telemetry';

const telemetry = new InMemoryTelemetryContext();

await telemetry.startSpan(
  { name: 'example.operation', attributes: { input: 'demo' } },
  async (span) => {
    span.addEvent('example.started');
    span.setAttributes({ output_count: 3 });
  },
);

console.log(telemetry.getSpans());
```

`getSpans()` 按 span 启动顺序返回脱离的快照。每个 `RecordedTelemetrySpan` 包含一个确定性的数字 ID、父 ID、合并后的 attribute、有序 event、最终 status、完成状态和确定性的结束序列。它不记录时间戳。

该适配器可以安全地当作普通 `TelemetryContext` 使用，但它的存储是无界的且仅限进程内。创建新实例可以隔离测试或记录范围，除非调用方的数据策略允许，否则不要捕获敏感 attribute。

## 适配器一致性

`@earendil-works/pi-telemetry/testing` 导出一个与运行器无关的一致性套件，建模为分组用例。fixture 提供一个全新的 context，并把其后端已完成的 span 转换为规范化的 `RecordedTelemetrySpan` 快照：

```typescript
import {
  createTelemetryAdapterConformance,
  type TelemetryAdapterFixture,
} from '@earendil-works/pi-telemetry/testing';
import { describe, it } from 'vitest';

const conformance = createTelemetryAdapterConformance(async () => {
  const adapter = createMyTelemetryAdapter();
  return {
    context: adapter.context,
    getSpans: async () => adapter.normalizedSpans(),
    async [Symbol.asyncDispose]() {
      await adapter.close();
    },
  } satisfies TelemetryAdapterFixture;
});

for (const group of new Set(conformance.map((testCase) => testCase.group))) {
  describe(group, () => {
    for (const testCase of conformance.filter((candidate) => candidate.group === group)) {
      it(testCase.name, () => testCase.run());
    }
  });
}
```

该套件检查同步的单一准入、结果与拒绝的同一性、自动与显式 status、attribute 合并、event 排序、完成之后的惰性调用、嵌套与并发的父子关系，以及对不可读遥测负载失败的抑制。`getSpans()` 可以在返回前 flush 异步 exporter。testing 子路径使用 Node 的断言 API；根 telemetry 包保持运行时中立。

## 类型化 Schema

底层 span API 有意接受开放的名称和 attribute 包，以保持适配器的通用性。领域包可以定义封闭的、可序列化的 schema，并从中推断精确的 TypeScript 类型。

```typescript
import {
  createTypedSpanStarter,
  defineTelemetrySchema,
} from '@earendil-works/pi-telemetry';

export const EXAMPLE_TELEMETRY_SCHEMA = defineTelemetrySchema({
  version: 1,
  spans: {
    'example.read': {
      description: 'Read one resource',
      parents: { kind: 'any' },
      startAttributes: {
        'example.resource': {
          type: 'string',
          required: true,
          values: ['account', 'project'],
          description: 'Resource kind',
        },
      },
      endAttributes: {
        'example.item_count': {
          type: 'number',
          description: 'Number of returned items',
        },
      },
      events: {
        'example.cache': {
          description: 'Cache lookup result',
          attributes: {
            'example.cache.hit': {
              type: 'boolean',
              required: true,
              description: 'Whether the cache contained the resource',
            },
          },
        },
      },
      status: {
        default: 'ok',
        errorWhen: 'The read throws or returns an error result',
      },
    },
  },
} as const);

const startSpan = createTypedSpanStarter(
  telemetryContext,
  [EXAMPLE_TELEMETRY_SCHEMA],
);
```

starter 为每个 span 暴露一个重载，并在编译期检查名称和 attribute。联合值名称必须在调用前收窄（narrow），以保持每个运行时名称与其 attribute schema 之间的关系。它的回调接收一个绑定在相同 schema 上的子 starter，并且已绑定到回调 span：

```typescript
await startSpan(
  'example.read',
  { 'example.resource': 'account' },
  async (span, startChildSpan) => {
    span.addEvent('example.cache', { 'example.cache.hit': true });
    const accounts = await readAccounts();
    span.setAttributes({ 'example.item_count': accounts.length });

    await startChildSpan(
      'example.read',
      { 'example.resource': 'project' },
      async (childSpan) => {
        const projects = await readProjects();
        childSpan.setAttributes({ 'example.item_count': projects.length });
      },
    );

    return accounts;
  },
);
```

### 开始与完成属性

`startAttributes` 和 `endAttributes` 描述的是一个 attribute 何时正常可知，而不是单独的运行时存储：

| Schema 字段 | 值如何被记录 | 必填性 |
|---|---|---|
| `startAttributes` | 创建 span 时通过类型化 starter 的 `attributes` 参数传入 | 每个定义显式设置 `required: true` 或 `false` |
| `endAttributes` | 之后通过 schema 限定的 span 的 `setAttributes()` 方法添加 | 始终可选 |

两组都会成为同一个后端 span 上的普通 attribute。没有单独的 end-attribute 载荷或结束回调。在前面的例子中，`example.resource` 在 `example.read` 启动时已知，而 `example.item_count` 只在 `readAccounts()` 返回之后已知：

```typescript
await startSpan(
  'example.read',
  { 'example.resource': 'account' }, // 必填的开始属性
  async (span) => {
    const accounts = await readAccounts();
    span.setAttributes({
      'example.item_count': accounts.length, // 可选的完成属性
    });
    return accounts;
  },
); // 回调 resolve 即完成该 span
```

"End" 的含义是完成时的补充（enrichment）：end attribute 可以在回调存续期间的任何时点设置，不可用时也可以省略。调用 `setAttributes()` 零次也是合法的。这对早期失败、取消，以及并非每条路径都存在的 provider 特定数据很重要。

重复的 `setAttributes()` 调用会合并到同一个 attribute 包中。同一个 key，后定义的值替换先定义的值，而 `undefined` 被忽略。schema 限定的方法只接受当前 span 声明的 end attributes。

attribute 不会结束 span。从回调返回、resolve、抛出或拒绝控制完成；`startSpan()` 执行实际的结束操作。完成之后的适配器调用是惰性的。

starter 可以组合多个独立版本化的 schema：

```typescript
import { AGENT_TELEMETRY_SCHEMAS } from '@earendil-works/pi-agent-core';

const startAgentSpan = createTypedSpanStarter(
  telemetryContext,
  AGENT_TELEMETRY_SCHEMAS,
);
```

内联 schema 数组会自动保留其元组类型。单独声明的数组应使用 `as const`。数组中字面量重复的 span 名称会在编译期被拒绝；schema 在运行时不会被合并、检查或保留。

由 schema 推导的类型会拒绝缺失的必填 attribute、未知 key、无效的封闭集合值、未声明的 event，以及空 schema 上的 attribute。end attributes 始终是可选的补充；类型系统不要求调用 `setAttributes()`。

`defineTelemetrySchema()` 是一个类型化恒等函数。它返回普通的可 JSON 序列化数据，不做任何运行时校验或父级规则强制。

## Schema 元数据

支持的 attribute 类型：

- `string`、`number` 和 `boolean`；
- `string[]`、`number[]` 和 `boolean[]`。

attribute 定义支持：

- `values`：标量值的封闭集合；
- `elementValues`：数组元素的封闭集合；
- `examples`：文档示例；
- `sensitive`：标记需要特殊处理的数据；
- `cardinality`：记录预期的 `low` 或 `high` 基数。

开始与 event attribute 声明 `required`。end attributes 不声明；参见[开始与完成属性](#开始与完成属性)。

父级元数据是描述性的 schema 数据：

- `{ kind: 'any' }`：root 或任何调用方 span；
- `{ kind: 'root_or_external' }`：root 或 schema 之外的调用方自有 span；
- `{ kind: 'spans', spans: [...] }`：仅限列出的 schema span。

适配器不需要理解 schema 对象。埋点辅助函数和测试用它们来保持发出的名称和 attribute 一致。

## Pi 包集成

包的所有权有意拆分：

- `@earendil-works/pi-telemetry` 拥有厂商中立契约、no-op 与内存参考 context、schema 工具和适配器一致性套件；
- `@earendil-works/pi-ai` 在 provider 请求选项中接受并传播 `telemetryContext`，但不拥有任何遥测 schema；
- `@earendil-works/pi-agent-core` 拥有并导出 pi AI 请求和 harness schema、它们组合后的只读 schema 元组，以及类型化 span 辅助函数。

```typescript
import {
  AGENT_TELEMETRY_SCHEMAS,
  AI_TELEMETRY_SCHEMA,
  HARNESS_TELEMETRY_SCHEMA,
  startAiSpan,
  startHarnessSpan,
} from '@earendil-works/pi-agent-core';
```

pi schema 使用 pi 自有的 `pi.ai.*`、`pi.harness.*` 和 `pi.session.*` 命名。适配器可以把它们翻译为后端约定，而不改变发出的 pi 词汇。

## 安全与可移植性

遥测是进程内诊断，不是持久化应用状态。不要把 `TelemetryContext`、`TelemetrySpan` 或后端原生的 trace 对象持久化到记录、消息、快照或延迟句柄中。

attribute 值有意限制为原始标量和数组。领域埋点应避免提示词、补全、工具参数或输出、文件内容、provider 载荷、header、凭证和自由格式的错误细节，除非其 schema 和数据策略明确允许。

该包不使用 `AsyncLocalStorage` 或其他运行时特定的环境上下文 API。它适用于 Node.js、Bun、浏览器和 worker；后端适配器自行负责各自的运行时兼容性。

## API 参考

### 核心类型与值

| 导出 | 用途 |
|---|---|
| `TelemetryContext` | 启动回调管理的子 span |
| `TelemetrySpan` | 记录 attribute、event 和 status；同时充当子 context |
| `SpanOptions` | span 名称和可选的开始 attribute |
| `SpanAttributes` / `AttributeValue` | 开放的适配器级 attribute 包和支持的值 |
| `SpanStatus` | 显式的 `ok` 或 `error` status |
| `NOOP_TELEMETRY_CONTEXT` | 禁用遥测时的共享被动 context |
| `InMemoryTelemetryContext` | 具有确定性进程内记录的参考适配器 |
| `RecordedTelemetrySpan` | 规范化的捕获 span 快照 |
| `RecordedTelemetryEvent` | 规范化的捕获 event 快照 |

### Schema 定义与类型推断

| 导出 | 用途 |
|---|---|
| `defineTelemetrySchema()` | 可序列化 schema 数据的类型化恒等辅助函数 |
| `createTypedSpanStarter()` | 把父 context 绑定到一个或多个 schema 词汇 |
| `TypedSpanStarter` | 精确的 starter 类型，回调递归绑定子级 |
| `TelemetrySchemaDefinition` | 顶层 schema 形状 |
| `TelemetrySpanDefinition` | span 元数据、父级、attribute、event 和 status 规则 |
| `TelemetryAttributeType` | 支持的标量与数组类型名 |
| `TelemetryAttributeMetadata` | 描述、敏感性和基数元数据 |
| `TelemetryAttributeDefinition` | attribute 类型、允许值、示例和元数据 |
| `TelemetryStartAttributeDefinition` | 带必填性的开始 attribute 定义 |
| `TelemetryEventAttributeDefinition` | 带必填性的 event attribute 定义 |
| `TelemetryEventDefinition` | event 描述和 attribute 定义 |
| `TelemetryParentDefinition` | 开放、外部 root 或有限 schema 父级规则 |
| `TelemetrySchemaSpanName` | 已声明 span 名称的联合 |
| `TelemetrySchemaSpanStartAttributes` | 单个 span 的精确推断开始 attribute |
| `TelemetrySchemaSpanEndAttributes` | 单个 span 的可选推断结束 attribute |
| `TelemetrySchemaSpanEventName` | 单个 span 声明的 event 联合 |
| `TelemetrySchemaSpanEventAttributes` | 单个 event 的精确推断 attribute |
| `SchemaTelemetrySpan` | 限定到单个 schema span 的 span 视图 |
| `TelemetrySchemaSpanUnion` | schema 中所有 span 的可辨识联合 |
| `InferStartAttributes` | 从开始定义推断的必填与可选值 |
| `InferOptionalAttributes` | 从结束定义推断的可选值 |
| `InferEventAttributes` | 从 event 定义推断的必填与可选值 |
| `InferRequiredAndOptionalAttributes` | 针对带必填性定义的共享推断工具 |
| `ExactTelemetryAttributes` | 拒绝预期 attribute 集合之外的 key |

### Testing 子路径

| 导出 | 用途 |
|---|---|
| `createTelemetryAdapterConformance()` | 创建与运行器无关的适配器一致性用例 |
| `TelemetryAdapterFixture` | 单个用例的新鲜 context 和规范化快照读取器 |
| `TelemetryAdapterFixtureFactory` | 创建隔离的 fixture |
| `TelemetryAdapterConformanceCase` | 测试运行器执行的分组用例 |

## 开发

在该包目录下：

```bash
npm test
npm run build
```

仓库范围的类型检查、格式化、lint 和 smoke 检查：

```bash
npm run check
```

## 许可证

MIT
