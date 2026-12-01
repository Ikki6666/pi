[English](./README.md) | 简体中文

# @earendil-works/pi-ai

统一的 LLM API，带 provider 集合、自动认证解析、token 与成本跟踪，以及简单的上下文持久化和会话中途切换到其他模型的能力。

**注意**：聊天目录只包含支持工具调用（function calling）的模型，因为这对 agentic 工作流至关重要。图片和分类器目录使用各自操作特定的能力。

## 目录

- [支持的 Provider](#支持的-provider)
- [安装](#安装)
- [快速开始](#快速开始)
- [Provider 与模型](#provider-与模型)
  - [Provider 工厂](#provider-工厂)
  - [全部内置 Provider](#全部内置-provider)
  - [查询模型](#查询模型)
  - [静态目录读取](#静态目录读取)
  - [动态 Provider](#动态-provider)
- [认证（Auth）](#认证auth)
  - [认证如何解析](#认证如何解析)
  - [转换请求头](#转换请求头)
  - [凭证存储](#凭证存储)
  - [环境变量](#环境变量)
- [工具](#工具)
  - [定义工具](#定义工具)
  - [处理工具调用](#处理工具调用)
  - [用部分 JSON 流式处理工具调用](#用部分-json-流式处理工具调用)
  - [校验工具参数](#校验工具参数)
  - [完整事件参考](#完整事件参考)
- [图片输入](#图片输入)
- [图片生成](#图片生成)
- [分类](#分类)
- [思考/推理](#思考推理)
  - [统一接口（streamSimple/completeSimple）](#统一接口streamsimplecompletesimple)
  - [Provider 特定选项（stream/complete）](#provider-特定选项streamcomplete)
  - [流式思考内容](#流式思考内容)
- [停止原因](#停止原因)
- [错误处理](#错误处理)
  - [中止请求](#中止请求)
  - [中止后继续](#中止后继续)
  - [调试 provider 载荷](#调试-provider-载荷)
  - [观察 provider 流事件](#观察-provider-流事件)
- [自定义 Provider](#自定义-provider)
  - [createProvider()](#createprovider)
  - [直接调用 API 实现](#直接调用-api-实现)
  - [OpenAI 兼容性设置](#openai-兼容性设置)
- [用于测试的 Faux Provider](#用于测试的-faux-provider)
- [跨 Provider 交接](#跨-provider-交接)
- [系统消息](#系统消息)
- [上下文序列化](#上下文序列化)
- [浏览器用法](#浏览器用法)
- [打包与 Tree Shaking](#打包与-tree-shaking)
- [OAuth Provider](#oauth-provider)
  - [Vertex AI](#vertex-ai)
  - [CLI 登录](#cli-登录)
  - [编程式 OAuth](#编程式-oauth)
- [从旧的全局 API 迁移](#从旧的全局-api-迁移)
- [开发](#开发)
- [许可证](#许可证)

## 支持的 Provider

- **OpenAI**（包括 Decisions 分类器 API）
- **Ant Ling**
- **Azure OpenAI (Responses)**
- **OpenAI Codex (legacy)**（ChatGPT Plus/Pro 订阅，需要 OAuth，见下文）
- **Radius**（API key 或 OAuth，带动态刷新的网关目录）
- **TypeSafe**（System One 分类器 API）
- **DeepSeek**
- **NVIDIA NIM**
- **Anthropic**
- **Google**
- **Vertex AI**（通过 Vertex AI 的 Gemini）
- **Mistral**
- **Groq**
- **Cerebras**
- **Cloudflare AI Gateway**
- **Cloudflare Workers AI**
- **xAI**
- **OpenRouter**
- **Vercel AI Gateway**
- **ZAI Coding Plan (Global)**（另有独立的 China provider）
- **MiniMax**（另有独立的 China provider）
- **Together AI**
- **Baseten**
- **Hugging Face**
- **Moonshot AI**（另有独立的 China provider）
- **GitHub Copilot**（需要 OAuth，见下文）
- **Amazon Bedrock**
- **OpenCode Zen**
- **OpenCode Go**
- **Fireworks**（使用 OpenAI 和 Anthropic 兼容 API）
- **Kimi For Coding**（Moonshot AI 订阅端点，使用 Anthropic 兼容 API）
- **Meta**（Model API，使用 OpenAI Responses 兼容 API）
- **Qwen Token Plan**（独立的 Individual 和既有目录，另有独立的 China provider）
- **Xiaomi MiMo**（默认为 API 计费端点，`cn`/`ams`/`sgp` 区域另有独立的 Token Plan provider）
- **任何 OpenAI 兼容 API**：Ollama、vLLM、LM Studio 等。

## 安装

```bash
npm install @earendil-works/pi-ai
```

TypeBox 导出会从 `@earendil-works/pi-ai` 重新导出：`Type`、`Static` 和 `TSchema`。

## 快速开始

你构建一个由 provider 组成的 `Models` 集合并通过它流式调用。最快的开始方式是注册每个内置 provider；关心包体积的应用改为注册单独的 provider（见 [Provider 工厂](#provider-工厂)和[打包与 Tree Shaking](#打包与-tree-shaking)）。

```typescript
import { Type, type Context, type Tool } from '@earendil-works/pi-ai';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';

// 注册了每个内置 provider 的 Models 集合
const models = builtinModels();

// 同步查询集合
const model = models.getModel('openai', 'gpt-4o-mini')!;

// 用 TypeBox schema 定义工具，获得类型安全与校验
const tools: Tool[] = [{
  name: 'get_time',
  description: 'Get the current time',
  parameters: Type.Object({
    timezone: Type.Optional(Type.String({ description: 'Optional timezone (e.g., America/New_York)' }))
  })
}];

// 构建会话上下文（易于序列化，可在模型之间传递）
const context: Context = {
  systemPrompt: 'You are a helpful assistant.',
  messages: [{ role: 'user', content: 'What time is it?', timestamp: Date.now() }],
  tools
};

// 选项 1：带所有事件类型的流式调用。
// 认证通过 provider 解析（此处为环境变量中的 OPENAI_API_KEY）。
const s = models.stream(model, context);

for await (const event of s) {
  switch (event.type) {
    case 'start':
      console.log(`Starting with ${event.partial.model}`);
      break;
    case 'text_start':
      console.log('\n[Text started]');
      break;
    case 'text_delta':
      process.stdout.write(event.delta);
      break;
    case 'text_end':
      console.log('\n[Text ended]');
      break;
    case 'thinking_start':
      console.log('[Model is thinking...]');
      break;
    case 'thinking_delta':
      process.stdout.write(event.delta);
      break;
    case 'thinking_end':
      console.log('[Thinking complete]');
      break;
    case 'toolcall_start':
      console.log(`\n[Tool call started: index ${event.contentIndex}]`);
      break;
    case 'toolcall_delta':
      // 工具参数正在被流式解析
      const partialCall = event.partial.content[event.contentIndex];
      if (partialCall.type === 'toolCall') {
        console.log(`[Streaming args for ${partialCall.name}]`);
      }
      break;
    case 'toolcall_end':
      console.log(`\nTool called: ${event.toolCall.name}`);
      console.log(`Arguments: ${JSON.stringify(event.toolCall.arguments)}`);
      break;
    case 'done':
      console.log(`\nFinished: ${event.reason}`);
      break;
    case 'error':
      console.error(`Error: ${event.error.errorMessage}`);
      break;
  }
}

// 流式结束后获取最终消息，加入上下文
const finalMessage = await s.result();
context.messages.push(finalMessage);

// 如有工具调用则处理
const toolCalls = finalMessage.content.filter(b => b.type === 'toolCall');
for (const call of toolCalls) {
  const result = call.name === 'get_time'
    ? new Date().toLocaleString('en-US', {
        timeZone: call.arguments.timezone || 'UTC',
        dateStyle: 'full',
        timeStyle: 'long'
      })
    : 'Unknown tool';

  // 把工具结果加入上下文（支持文本和图片）
  context.messages.push({
    role: 'toolResult',
    toolCallId: call.id,
    toolName: call.name,
    content: [{ type: 'text', text: result }],
    isError: false,
    timestamp: Date.now()
  });
}

// 如果有工具调用则继续
if (toolCalls.length > 0) {
  const continuation = await models.complete(model, context);
  context.messages.push(continuation);
  console.log('After tool execution:', continuation.content);
}

console.log(`Total tokens: ${finalMessage.usage.input} in, ${finalMessage.usage.output} out`);
console.log(`Cost: $${finalMessage.usage.cost.total.toFixed(4)}`);

// 选项 2：不用流式，直接获取完整响应
const response = await models.complete(model, context);

for (const block of response.content) {
  if (block.type === 'text') {
    console.log(block.text);
  } else if (block.type === 'toolCall') {
    console.log(`Tool: ${block.name}(${JSON.stringify(block.arguments)})`);
  }
}
```

本 README 其余部分的片段假定有像这样（注册了相关 provider）的 `models` 集合。

## Provider 与模型

**provider** 是运行时单元：它拥有自己的模型目录、自己的认证（API key 解析、OAuth 流程）和自己的流行为。`Models` 集合持有 provider，并把每个请求路由到拥有该模型的 provider。

provider 在内部共享 **API 实现**（线上协议）：Anthropic 模型使用 `anthropic-messages`，OpenAI 使用 `openai-responses`，而 xAI、Groq、Cerebras、OpenRouter 和大多数其他 provider 共享 `openai-completions`。混合 API 的 provider（GitHub Copilot、OpenCode Zen）按模型分发。

### Provider 工厂

对于只需要特定 provider 的应用，每个内置 provider 有一个工厂，都是只拉取该 provider 目录的子路径导入：

```typescript
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { amazonBedrockProvider } from '@earendil-works/pi-ai/providers/amazon-bedrock';
// ...Supported Providers 列表中每个 provider 一个模块

const models = createModels();
models.setProvider(anthropicProvider());
models.setProvider(openrouterProvider());
```

Provider 工厂导入自己的模型目录和一个惰性 API 包装器。它们不导入其他 provider。配合打包器的代码分割，SDK 实现（`@anthropic-ai/sdk`、`openai`、`@google/genai` 等）留在惰性 chunk 中，在第一次请求该 API 的模型时才加载。

### 全部内置 Provider

对于想要一切的应用（如快速开始所示）：

```typescript
import { builtinModels } from '@earendil-works/pi-ai/providers/all';

const models = builtinModels(); // 注册了每个内置 provider 的 Models 集合
```

这会导入所有目录和每个内置 provider 工厂。它是重型的显式入口。`builtinModels()` 接受与 `createModels()` 相同的选项（`credentials`、`authContext`）；如果你想在自己的集合上注册它们，`builtinProviders()` 返回 provider 数组。

### 查询模型

读取是同步的，返回最后已知的列表：

```typescript
const providers = models.getProviders();           // 已注册的 Provider 对象
const provider = models.getProvider('anthropic');  // 单个 provider

const all = models.getModels();                    // 跨 provider 的每个聊天模型
const anthropicModels = models.getModels('anthropic');
const model = models.getModel('anthropic', 'claude-sonnet-4-5');

for (const m of anthropicModels) {
  console.log(`${m.id}: ${m.name}`);
  console.log(`  API: ${m.api}`);
  console.log(`  Context: ${m.contextWindow} tokens`);
  console.log(`  Vision: ${m.input.includes('image')}`);
  console.log(`  Reasoning: ${m.reasoning}`);
}
```

不带限定的读取 `getModels()`/`getModel()`/`getAvailable()` 返回可与 `stream()` 一起使用的聊天模型（`Model<Api>`）。`*OfType` 读取返回一种模型类型，`getAllModels()`/`getAllAvailable()` 以 `AnyModel` 返回每种类型：

```typescript
const images = models.getModelsOfType('image', 'openrouter');           // ImageModel[]
const flux = models.getModelOfType('image', 'openrouter', 'black-forest-labs/flux.2-pro');
const jev = models.getModelOfType('classifier', 'typesafe', 'jev-latest');
const availableImages = await models.getAvailableOfType('image');
const everything = models.getAllModels();                               // AnyModel[]
```

模型的 `type` 决定哪个操作接受它：聊天模型用于流式调用，`type: "image"` 模型生成图片，`type: "classifier"` 模型对结构化状态分类。`type` 在聊天模型上是可选的，所以没有 `type` 的模型就是聊天模型。不要直接比较 `type`；用 `isModelType()` 收窄混合列表，或用 `getModelType()` 读取有效类型：

```typescript
import { isModelType } from '@earendil-works/pi-ai';

for (const model of models.getAllModels()) {
  if (isModelType(model, 'image')) {
    // model: ImageModel<ImageApi>
  }
}
```

ID 在每个 provider 和类型内唯一；一个上游模型可能为不同操作有单独的条目。在 provider 上，`getModels()` 返回聊天模型，可选的 `getAllModels()` 返回每种类型；只有聊天模型的 provider 可以省略它。

动态列出的聊天模型类型为 `Model<Api>`。当你需要 API 特定的选项类型时，用 `hasApi()` 守卫收窄：

```typescript
import { hasApi } from '@earendil-works/pi-ai';

const m = models.getModel('anthropic', 'claude-sonnet-4-5');
if (m && hasApi(m, 'anthropic-messages')) {
  // m: Model<'anthropic-messages'> — 流选项完全类型化
  models.stream(m, context, { thinkingEnabled: true, thinkingBudgetTokens: 2048 });
}
```

### 静态目录读取

对于想要生成的内置目录、带完整字面量类型（provider 和模型 ID 自动补全）、且独立于任何集合的工具：

```typescript
import {
  getAllBuiltinModels,
  getBuiltinClassifierModel,
  getBuiltinClassifierModels,
  getBuiltinImageModel,
  getBuiltinImageModels,
  getBuiltinModel,
  getBuiltinModels,
  getBuiltinProviders,
} from '@earendil-works/pi-ai/providers/all';

const model = getBuiltinModel('openai', 'gpt-4o-mini'); // 类型为 Model<'openai-responses'>
const radius = getBuiltinModel('radius', 'balanced');   // 类型为 Model<'pi-messages'>
const flux = getBuiltinImageModel('openrouter', 'black-forest-labs/flux.2-pro');
const jev = getBuiltinClassifierModel('typesafe', 'jev-latest');
const providers = getBuiltinProviders();
const openrouterChat = getBuiltinModels('openrouter');        // Model[]
const openrouterImages = getBuiltinImageModels('openrouter'); // ImageModel[]
const typesafeClassifiers = getBuiltinClassifierModels('typesafe'); // ClassifierModel[]
const openrouterAll = getAllBuiltinModels('openrouter');      // AnyModel[]
```

### 动态 Provider

provider 可以有动态模型列表（llama.cpp 服务器、实时的 OpenRouter 列表）。读取保持同步；获取是一个显式的异步动词：

```typescript
// getModels() 返回最后已知的列表（首次刷新前为空）
await models.refresh({ providers: ['llamacpp'] }); // 刷新一个 provider
await models.refresh();                            // 并发刷新所有 provider，尽力而为
const fresh = models.getModel('llamacpp', 'qwen3-30b');
```

静态内置 provider 对 `refresh()` 是无操作。Radius 既是静态也是动态的：它自带公开的 `radius.pi.dev` 目录用于同步 API 查询，然后在刷新时叠加缓存的和新获取的 `/v1/config` 模型（带配置的认证）。构建动态 provider 请看 [createProvider()](#createprovider)。

## 认证（Auth）

每个 provider 拥有自己的认证：API key 如何解析（存储的凭证、环境变量、AWS profile 或 gcloud ADC 等环境来源），以及在支持的地方 OAuth 登录/刷新流程。

### 认证如何解析

当你调用 `models.stream()` 时，集合通过拥有该模型的 provider 解析认证，并把它合并进请求。显式的每请求值总是优先：

```typescript
// 通过 provider 解析（环境变量、存储的凭证、OAuth token）：
await models.complete(model, context);

// 显式 key 胜过 provider 会解析的任何东西：
await models.complete(model, context, { apiKey: 'sk-explicit' });
```

你可以在不发起请求的情况下检查解析结果。传 provider ID 获得 provider 范围的认证，或传模型以包含其静态 `model.headers`：

```typescript
const providerAuth = await models.getAuth(model.provider);
const modelAuth = await models.getAuth(model);

if (modelAuth) {
  console.log(`configured via ${modelAuth.source}`); // 例如 "ANTHROPIC_API_KEY"、"OAuth"、"stored credential"
  console.log(modelAuth.auth.headers);              // provider 认证头 + model.headers
} else {
  console.log('not configured');
}
```

两个重载都会解析凭证、在必要时刷新过期的 OAuth，并可能返回由认证得到的 `apiKey`、`headers` 或 `baseUrl`。对未配置的 provider，`getAuth()` 解析为 `undefined`；当某些东西真正坏掉时以 `ModelsError` 拒绝（`"oauth"`：token 刷新失败，凭证被保留以便重新登录；`"auth"`：key 解析或凭证存储失败）。请求路径把同样的失败表现为流错误。

`getAuth()`、`checkAuth()`、`getAvailable()`、login 和 logout 通过它们既有的选项或交互对象接受可选的调用方取消，并在没有提供信号时保持无限制。provider 的 `login`、`ApiKeyAuth.check`、`ApiKeyAuth.resolve` 和 `OAuthAuth.refresh` 实现总是收到具体的信号，并且必须为阻塞工作遵守它。

### 转换请求头

`Models.stream()`、`complete()`、`streamSimple()` 和 `completeSimple()` 接受一个仅 Models 层的 `transformHeaders` 选项。它在 provider 认证、`model.headers` 和显式 `options.headers` 合并之后、provider 分发之前运行一次：

```typescript
const response = await models.completeSimple(model, context, {
  headers: { "X-Client": "my-app" },
  transformHeaders: async (headers) => ({
    ...headers,
    "X-Request-ID": crypto.randomUUID(),
  }),
});
```

顺序是：

```text
provider 认证头 -> model.headers -> 显式 options.headers -> transformHeaders -> Provider.stream*()
```

header 名称按大小写不敏感合并。显式 header 覆盖认证/模型 header，而 transform 拥有最终控制权；对某个 header 返回 `null` 会抑制支持删除的更低层默认值。

`transformHeaders` 属于 `Models`，不属于 `Provider`。`Models` 实现必须消费它并在调用 `Provider.stream*()` 之前把它移除。Provider 实现继续接收普通的 `ApiStreamOptions` 或 `SimpleStreamOptions`，从不自行处理 transform。用这个选项代替在 `stream*()` 之前调用 `getAuth(model)`，那会把请求认证解析两次。

### 凭证存储

存储的凭证（交互输入的 API key、OAuth token）存放在 `CredentialStore` 中 —— 每个 provider 一个带类型标记的凭证。pi-ai 自带一个内存默认实现；应用注入持久化存储：

```typescript
import { createModels, type CredentialStore } from '@earendil-works/pi-ai';

const models = createModels({ credentials: myFileBackedStore });
// builtinModels() 接受相同的选项：
// const models = builtinModels({ credentials: myFileBackedStore });
```

契约很小：`read(providerId)`、用于非机密 `{ providerId, type }` 元数据的 `list()`、`modify(providerId, fn)`（唯一的写入路径 —— 串行化的读-改-写），以及 `delete(providerId)`。每个操作接受可选的取消选项。枚举不得解析机密或执行配置的 key 命令。OAuth token 刷新在 `modify` 内运行，因此并发请求和进程不能对已轮换的 token 双重刷新。存储的凭证*拥有*它的 provider：只有在没有存储任何东西时才会查询环境变量，刷新失败从不会静默回退到环境变量 key。

API key 凭证使用与 pi 的 `auth.json` 相同的判别器，可以携带 provider 范围的环境/配置值：

```typescript
const credential = {
  type: 'api_key',
  key: '...',
  env: {
    CLOUDFLARE_ACCOUNT_ID: 'account-id',
    CLOUDFLARE_GATEWAY_ID: 'gateway-id'
  }
} as const;
```

### 环境变量

内置 provider 解析这些环境变量（Node.js；浏览器中请显式传 `apiKey`）：

| Provider | 环境变量 |
|----------|------------------------|
| OpenAI | `OPENAI_API_KEY` |
| Ant Ling | `ANT_LING_API_KEY` |
| Azure OpenAI | `AZURE_OPENAI_API_KEY` + `AZURE_OPENAI_BASE_URL`（如 `https://{resource}.ai.azure.com`）或 `AZURE_OPENAI_RESOURCE_NAME`。支持 `*.openai.azure.com`、`*.cognitiveservices.azure.com` 和 `*.ai.azure.com`；根端点自动规范化为 `/openai/v1`。可选：`AZURE_OPENAI_API_VERSION`（默认 `v1`）、`AZURE_OPENAI_DEPLOYMENT_NAME_MAP`。 |
| Anthropic | `ANTHROPIC_API_KEY` 或 `ANTHROPIC_OAUTH_TOKEN` |
| Radius | `RADIUS_API_KEY` |
| TypeSafe | `TYPESAFE_API_KEY` |
| DeepSeek | `DEEPSEEK_API_KEY` |
| NVIDIA NIM | `NVIDIA_API_KEY` |
| Google | `GEMINI_API_KEY` |
| Vertex AI | `GOOGLE_CLOUD_API_KEY` 或 `GOOGLE_CLOUD_PROJECT`（或 `GCLOUD_PROJECT`）+ `GOOGLE_CLOUD_LOCATION` + ADC |
| Mistral | `MISTRAL_API_KEY` |
| Groq | `GROQ_API_KEY` |
| Cerebras | `CEREBRAS_API_KEY` |
| Cloudflare AI Gateway | `CLOUDFLARE_API_KEY` + `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_GATEWAY_ID` |
| Cloudflare Workers AI | `CLOUDFLARE_API_KEY` + `CLOUDFLARE_ACCOUNT_ID` |
| xAI | `XAI_API_KEY` |
| Fireworks | `FIREWORKS_API_KEY` |
| Together AI | `TOGETHER_API_KEY` |
| Baseten | `BASETEN_API_KEY` |
| OpenRouter | `OPENROUTER_API_KEY` |
| Vercel AI Gateway | `AI_GATEWAY_API_KEY` |
| ZAI Coding Plan (Global) | `ZAI_API_KEY` |
| ZAI Coding Plan (China) | `ZAI_CODING_CN_API_KEY` |
| MiniMax (Global) | `MINIMAX_API_KEY` |
| MiniMax (China) | `MINIMAX_CN_API_KEY` |
| Moonshot AI / Moonshot AI (China) | `MOONSHOT_API_KEY` |
| Hugging Face | `HF_TOKEN` |
| OpenCode Zen / OpenCode Go | `OPENCODE_API_KEY` |
| Kimi For Coding | `KIMI_API_KEY` |
| Meta | `META_API_KEY` |
| Qwen Token Plan (existing catalog) | `QWEN_TOKEN_PLAN_API_KEY` |
| Qwen Token Plan (Individual) | `QWEN_TOKEN_PLAN_API_KEY` |
| Qwen Token Plan (China) | `QWEN_TOKEN_PLAN_CN_API_KEY` |
| Xiaomi MiMo (API 计费) | `XIAOMI_API_KEY` |
| Xiaomi MiMo Token Plan (China) | `XIAOMI_TOKEN_PLAN_CN_API_KEY` |
| Xiaomi MiMo Token Plan (Amsterdam) | `XIAOMI_TOKEN_PLAN_AMS_API_KEY` |
| Xiaomi MiMo Token Plan (Singapore) | `XIAOMI_TOKEN_PLAN_SGP_API_KEY` |
| GitHub Copilot | `COPILOT_GITHUB_TOKEN` |

`qwen-token-plan-individual` 和 `qwen-token-plan` 共享国际端点和 `QWEN_TOKEN_PLAN_API_KEY`。Individual provider 只暴露为 Individual 订阅记录的模型，而既有 provider 为向后兼容保留其更宽的目录。存储的凭证保持 provider 范围，所以把 key 保存在你注册的 provider ID 之下。

Amazon Bedrock 解析环境 AWS 凭证（`AWS_PROFILE`、访问密钥对、`AWS_BEARER_TOKEN_BEDROCK`、ECS 任务角色、web identity token）；其 provider 自有的登录流程支持 bearer token、AWS profile 和既有凭证链。Vertex AI 解析显式 key 或 gcloud Application Default Credentials 加 project/location，并为 API key、ADC 和服务账号文件提供 provider 自有的登录流程。

## 工具

工具让 LLM 能够与外部系统交互。该库使用 TypeBox schema 进行类型安全的工具定义，并使用 TypeBox 内置校验器和值转换工具自动校验。TypeBox schema 可以作为普通 JSON 序列化和反序列化，使其非常适合分布式系统。

### 定义工具

```typescript
import { Type, type Tool, StringEnum } from '@earendil-works/pi-ai';

// 用 TypeBox 定义工具参数
const weatherTool: Tool = {
  name: 'get_weather',
  description: 'Get current weather for a location',
  parameters: Type.Object({
    location: Type.String({ description: 'City name or coordinates' }),
    units: StringEnum(['celsius', 'fahrenheit'], { default: 'celsius' })
  })
};

// 注意：为了 Google API 兼容性，使用 StringEnum 辅助函数而不是 Type.Enum
// Type.Enum 生成的 anyOf/const 模式 Google 不支持

const bookMeetingTool: Tool = {
  name: 'book_meeting',
  description: 'Schedule a meeting',
  parameters: Type.Object({
    title: Type.String({ minLength: 1 }),
    startTime: Type.String({ format: 'date-time' }),
    endTime: Type.String({ format: 'date-time' }),
    attendees: Type.Array(Type.String({ format: 'email' }), { minItems: 1 })
  })
};
```

### 工具的受限采样

工具可以选用 provider 侧的受限采样（constrained sampling）。对于 JSON-schema 工具，`strict: 'prefer'` 在受支持时使用 provider 侧的严格 schema 强制，否则回退到普通工具调用。`strict: 'require'` 在当前 provider/模型无法满足时让请求失败。设置 `constrainedSampling: false` 显式退出；其行为与省略该字段相同。

```typescript
const strictTool: Tool = {
  name: 'edit_file',
  description: 'Edit a file',
  parameters: Type.Object({
    path: Type.String(),
    content: Type.String()
  }, { additionalProperties: false }),
  constrainedSampling: { type: 'json_schema', strict: 'prefer' }
};
```

严格的 JSON-schema 受限采样受支持于 OpenAI、Anthropic、受支持的 Amazon Bedrock Converse 模型、Mistral，以及通过 Google Generative AI 和 Vertex 适配器的 Gemini 3 工具调用。Google 使用 `VALIDATED` 函数调用模式（或显式请求时的 `ANY`）；更早的 Gemini 版本对 `strict: 'prefer'` 回退并拒绝 `strict: 'require'`，因为它们不强制必填参数。Bedrock 的严格工具能力由模型结构化输出元数据生成；自定义 Bedrock 模型可以覆盖 `compat.supportsStrictMode`。OpenAI Responses 和 Chat Completions 还能用 OpenAI Lark 或 regex 语法变体发出语法约束的自定义工具。如果提供了多个 OpenAI 变体，Lark 优先于 regex。语法约束在当前模型支持语法工具时强制；否则工具回退到普通的函数/JSON-schema 处理。语法工具能力是模型元数据：生成的目录为在直通 OpenAI 自定义工具的端点上的 GPT-5+ 模型设置 `compat.supportsOpenAIGrammarTools`（OpenAI、OpenAI Codex、Azure OpenAI Responses、GitHub Copilot、opencode 和 Cloudflare AI Gateway）。OpenAI 对 GPT-5 之前的模型拒绝 `type: "custom"` 工具，而规范化工具 schema 的网关（如 OpenRouter）会破坏它们，所以该标志在其他地方保持关闭。自定义模型定义可以通过 `compat` 选用。支持语法能力的模型会拒绝没有非空受支持变体的语法配置。原生语法工具必须有一个恰好含一个必填字符串属性的 object 参数 schema：

```typescript
const patchTool: Tool = {
  name: 'apply_patch',
  description: 'Apply a patch',
  parameters: Type.Object({
    input: Type.String()
  }, { additionalProperties: false }),
  constrainedSampling: {
    type: 'grammar',
    variants: {
      openai_lark: 'start: /.+/s'
    }
  }
};
```

### 处理工具调用

工具结果使用内容块，可以同时包含文本和图片：

```typescript
import { readFileSync } from 'fs';

const context: Context = {
  messages: [{ role: 'user', content: 'What is the weather in London?', timestamp: Date.now() }],
  tools: [weatherTool]
};

const response = await models.complete(model, context);

// 检查响应中的工具调用
for (const block of response.content) {
  if (block.type === 'toolCall') {
    // 用这些参数执行你的工具
    // 校验见 "Validating Tool Arguments" 一节
    const result = await executeWeatherApi(block.arguments);

    // 添加带文本内容的工具结果
    context.messages.push({
      role: 'toolResult',
      toolCallId: block.id,
      toolName: block.name,
      content: [{ type: 'text', text: JSON.stringify(result) }],
      isError: false,
      timestamp: Date.now()
    });
  }
}

// 工具结果也可以包含图片（对支持视觉的模型）
const imageBuffer = readFileSync('chart.png');
context.messages.push({
  role: 'toolResult',
  toolCallId: 'tool_xyz',
  toolName: 'generate_chart',
  content: [
    { type: 'text', text: 'Generated chart showing temperature trends' },
    { type: 'image', data: imageBuffer.toString('base64'), mimeType: 'image/png' }
  ],
  isError: false,
  timestamp: Date.now()
});
```

### 用部分 JSON 流式处理工具调用

流式期间，工具调用参数随着到达逐步解析。这使得在完整参数可用之前就能实时更新 UI：

```typescript
const s = models.stream(model, context);

for await (const event of s) {
  if (event.type === 'toolcall_delta') {
    const toolCall = event.partial.content[event.contentIndex];

    // 流式期间 toolCall.arguments 包含部分解析的 JSON
    // 这允许渐进式 UI 更新
    if (toolCall.type === 'toolCall' && toolCall.arguments) {
      // 保持防御性：arguments 可能不完整
      // 示例：在内容完成之前就显示正在写入的文件路径
      if (toolCall.name === 'write_file' && toolCall.arguments.path) {
        console.log(`Writing to: ${toolCall.arguments.path}`);

        // 内容可能是部分的或缺失的
        if (toolCall.arguments.content) {
          console.log(`Content preview: ${toolCall.arguments.content.substring(0, 100)}...`);
        }
      }
    }
  }

  if (event.type === 'toolcall_end') {
    // 这里 toolCall.arguments 是完整的（但尚未校验）
    const toolCall = event.toolCall;
    console.log(`Tool completed: ${toolCall.name}`, toolCall.arguments);
  }
}
```

**关于部分工具参数的重要说明：**
- 在 `toolcall_delta` 事件期间，`arguments` 包含对部分 JSON 的尽力解析
- 字段可能缺失或不完整 —— 使用前务必检查存在性
- 字符串值可能在词中间被截断
- 数组可能不完整
- 嵌套对象可能只被部分填充
- 至少，`arguments` 会是空对象 `{}`，绝不会是 `undefined`
- Google provider 不支持函数调用流式。相反，你会收到一个带完整参数的单个 `toolcall_delta` 事件。

### 校验工具参数

在实现你自己的工具执行循环时，用 `validateToolCall` 在把参数传给你的工具之前校验它们：

```typescript
import { validateToolCall, type Tool } from '@earendil-works/pi-ai';

const tools: Tool[] = [weatherTool, calculatorTool];
const s = models.stream(model, { messages, tools });

for await (const event of s) {
  if (event.type === 'toolcall_end') {
    const toolCall = event.toolCall;

    try {
      // 对照工具的 schema 校验参数（参数无效时抛出）
      const validatedArgs = validateToolCall(tools, toolCall);
      const result = await executeMyTool(toolCall.name, validatedArgs);
      // ... 把工具结果加入上下文
    } catch (error) {
      // 校验失败 —— 以工具结果形式返回错误，让模型可以重试
      context.messages.push({
        role: 'toolResult',
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        content: [{ type: 'text', text: error.message }],
        isError: true,
        timestamp: Date.now()
      });
    }
  }
}
```

### 完整事件参考

成功生成遵循 `start → updates* → done`。生成开始后的失败遵循 `start → updates* → error`。请求准备可能在生成开始前失败，此时流只包含 `error`；在 `start` 之前 `done` 和更新事件无效。直接 API `streamSimple()` 调用在请求认证缺失时同步抛出。

每个非终态事件的 `partial` 是共享的“到目前为止的响应”辅助对象。它有意不是事件时刻的快照：provider 可能在生成推进时修改同一个消息和内容块，包括较旧的事件在流队列中等待时。处理事件时检查它，而不是把它保留为历史状态。文本和普通思考块在 `*_start` 事件发出时为空，只通过匹配的 `*_delta` 事件增长，直到权威的 `*_end`；被脱敏的思考可能在开始时就完整且不发出增量。`toolcall_start` 时的工具调用参数是 provider 特定的；`toolcall_delta` 携带后续的 JSON 更新。

assistant 消息生成期间发出的所有流式事件：

| 事件类型 | 描述 | 关键属性 |
|------------|-------------|----------------|
| `start` | 流开始 | `partial`：初始 assistant 消息结构 |
| `text_start` | 文本块开始 | `contentIndex`：content 数组中的位置 |
| `text_delta` | 收到文本块 | `delta`：新文本，`contentIndex`：位置 |
| `text_end` | 文本块完成 | `content`：完整文本，`contentIndex`：位置 |
| `thinking_start` | 思考块开始 | `contentIndex`：content 数组中的位置 |
| `thinking_delta` | 收到思考块 | `delta`：新文本，`contentIndex`：位置 |
| `thinking_end` | 思考块完成 | `content`：完整思考，`contentIndex`：位置 |
| `toolcall_start` | 工具调用开始 | `contentIndex`：content 数组中的位置 |
| `toolcall_delta` | 工具参数流式传输 | `delta`：JSON 块，`partial.content[contentIndex].arguments`：部分解析的参数 |
| `toolcall_end` | 工具调用完成 | `toolCall`：完整但未经 schema 校验的工具调用，带 `id`、`name`、`arguments` |
| `done` | 流完成 | `reason`：停止原因（"stop"、"length"、"toolUse"），`message`：最终 assistant 消息 |
| `error` | 发生错误 | `reason`：错误类型（"error" 或 "aborted"），`error`：带部分内容的 AssistantMessage |

不同内容块的流式事件不保证连续。provider 可能在同一个上游 chunk 中发出文本、思考和工具调用的增量，pi 可能交织呈现相应的事件，例如 `text_start`、`text_delta`、`toolcall_start`、`text_delta`、`toolcall_delta`。消费者必须用 `contentIndex` 把每个 delta/end 事件关联到它的块，并且不得假设一个块的 `*_start`/`*_delta`/`*_end` 序列不被其他块的事件打断。

## 图片输入

支持视觉的模型可以处理图片。可以通过 `input` 属性检查模型是否支持图片。把图片传给不支持视觉的模型时，它们会被静默忽略。

```typescript
import { readFileSync } from 'fs';

const model = models.getModel('openai', 'gpt-4o-mini')!;

// 检查模型是否支持图片
if (model.input.includes('image')) {
  console.log('Model supports vision');
}

const imageBuffer = readFileSync('image.png');
const base64Image = imageBuffer.toString('base64');

const response = await models.complete(model, {
  messages: [{
    role: 'user',
    content: [
      { type: 'text', text: 'What is in this image?' },
      { type: 'image', data: base64Image, mimeType: 'image/png' }
    ],
    timestamp: Date.now()
  }]
});

// 访问响应
for (const block of response.content) {
  if (block.type === 'text') {
    console.log(block.text);
  }
}
```

## 图片生成

图片模型与聊天模型在同一个 `Models` 集合和同一个 `Provider` 上，所以每个 provider 一个凭证即可覆盖两者。它们类型为带 `type: "image"` 的 `ImageModel`，通过 `generateImages()` 使用，这是一个一次性 API，等待 provider 响应并返回最终的 `AssistantImages` 结果。不要为它们使用聊天/流 API；`stream()` 会拒绝图片模型。

### 基础图片生成

```typescript
import { builtinModels } from '@earendil-works/pi-ai/providers/all';

const models = builtinModels();

const model = models.getModelOfType('image', 'openrouter', 'google/gemini-2.5-flash-image')!;

// 认证通过 provider 解析（此处为 OPENROUTER_API_KEY）；显式 apiKey 优先
const result = await models.generateImages(model, {
  input: [{ type: 'text', text: 'Generate a red circle on a plain white background.' }]
});

for (const block of result.output) {
  if (block.type === 'text') {
    console.log(block.text);
  } else if (block.type === 'image') {
    console.log(block.mimeType);
    console.log(block.data.substring(0, 32));
  }
}
```

`generateImages()` 只接受 `ImageModel` 值。如果上游模型同时支持聊天和图片生成，目录会包含同一 provider 和 ID 的单独条目：`getModel()` 返回其聊天操作，`getModelOfType('image', ...)` 返回其图片操作。失败从不拒绝；它们返回带 `stopReason: "error"` 的 `AssistantImages`，包括未知 provider、未配置的认证和没有图片实现的 provider。

provider 用 [`createProvider()`](#createprovider) 的 `images` 选项声明图片支持：从 `model.api` 到带 `generateImages()` 的实现的映射。图片模型与聊天模型进入同一个 `models` 列表。`images` 存在时 `api` 变为可选，所以纯图片 provider 就是一个没有聊天模型的 provider：

```typescript
import { createProvider, envApiKeyAuth } from '@earendil-works/pi-ai';

const pixels = createProvider({
  id: 'pixels',
  auth: { apiKey: envApiKeyAuth('Pixels API key', ['PIXELS_API_KEY']) },
  models: [{
    type: 'image',
    id: 'flux-pro',
    name: 'FLUX Pro',
    api: 'pixels-images',
    provider: 'pixels',
    baseUrl: 'https://api.pixels.test/v1',
    input: ['text'],
    output: ['image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }],
  images: {
    'pixels-images': { generateImages: async (model, context, options) => { /* ... */ } },
  },
});
models.setProvider(pixels);
```

旧的全局 API（`getImageModel()` / `getImageModels()` / `getImageProviders()` / `generateImages()`）仍在 [compat 入口](#从旧的全局-api-迁移)上可用：

```typescript
import { getImageModel, generateImages } from '@earendil-works/pi-ai/compat';

const model = getImageModel('openrouter', 'google/gemini-2.5-flash-image');
const result = await generateImages(model, {
  input: [{ type: 'text', text: 'Generate a red circle on a plain white background.' }]
}, {
  apiKey: process.env.OPENROUTER_API_KEY
});
```

有些模型还支持图片输入：

```typescript
import { readFileSync } from 'fs';

const imageBuffer = readFileSync('input.png');
const result = await models.generateImages(model, {
  input: [
    { type: 'text', text: 'Create a variation of this image with a blue background.' },
    { type: 'image', data: imageBuffer.toString('base64'), mimeType: 'image/png' }
  ]
});
```

在模型元数据上检查能力：

```typescript
console.log(model.input);  // ['text'] 或 ['text', 'image']
console.log(model.output); // ['image'] 或 ['image', 'text']
```

### 说明与限制

- 图片模型和聊天模型共享 `Models` 和 `Provider`；用 `getModelsOfType('image')` 列出它们，用 `generateImages()` 运行，绝不用聊天/流 API。
- 图片生成模型不参与工具调用。
- 输出在 `AssistantImages.output` 中返回，可以同时包括 base64 编码的 `ImageContent` 块和 `TextContent` 块。
- 有些模型只返回图片，有些返回图片加文本。检查 `model.output`。
- 有些模型接受图片输入，有些只支持文生图。检查 `model.input`。
- 像流式 API 一样，图片生成支持诸如 `apiKey`、`signal`、`headers`、`onPayload` 和 `onResponse` 的选项，结果可以包括 `stopReason`、`responseId` 和 `usage`。
- 如果你想让模型在会话中分析图片或调用工具，请用支持图片输入的模型搭配常规聊天 API。
- 目前，图片生成只通过一个 provider 可用：OpenRouter。

## 分类

分类器模型消费结构化 JSON 状态和可选的图片，回答一个或多个带类型的问题。它们不使用聊天或图片生成 API。TypeSafe 的 Jev 模型、Cloudflare 的 Clef 模型和 OpenAI 的 GPT-6 Luna 可从这些内置 provider 获得：

| Provider | 模型 ID | 认证 |
| --- | --- | --- |
| `typesafe` | `jev-latest` | `TYPESAFE_API_KEY` |
| `openrouter` | `typesafe/jev-1.13`、`~typesafe/jev-latest` | `OPENROUTER_API_KEY` 或 OpenRouter OAuth |
| `cloudflare-workers-ai` | `typesafe/jev`、`@cf/cloudflare/clef`、`@cf/cloudflare/clef-flash` | `CLOUDFLARE_API_KEY` 和 `CLOUDFLARE_ACCOUNT_ID` |
| `vercel-ai-gateway` | `typesafe-ai/jev` | `AI_GATEWAY_API_KEY` |
| `opencode` | `jev-1.13`、`jev-1.13-free` | `OPENCODE_API_KEY` |
| `openai` | `gpt-6-luna` | `OPENAI_API_KEY` |

```typescript
import { builtinModels } from '@earendil-works/pi-ai/providers/all';

const models = builtinModels();
const model = models.getModelOfType('classifier', 'typesafe', 'jev-latest')!;
const result = await models.classify(model, {
  state: { message: 'The change works perfectly, thanks.' },
  questions: {
    category: {
      type: 'choice',
      instructions: 'Classify the message.',
      criteria: {
        approval: 'The user approves of the result',
        correction: 'The user requests a correction'
      }
    },
    satisfaction: {
      type: 'score',
      instructions: 'Score user satisfaction.',
      criteria: ['dissatisfied', 'neutral', 'satisfied']
    },
    approved: {
      type: 'bool',
      instructions: 'Does the user approve?',
      criteria: { true: 'Approval', false: 'No approval' }
    }
  }
});

console.log(result.answers);
```

公开契约使用 `bool` 问题和 `{ type: "bool", probability }` 答案。TypeSafe 适配器在它与 `noul` 线上表示之间双向转换。像图片生成一样，`classify()` 对 provider、认证或响应错误不拒绝，而是解析为带 `stopReason: "error"` 的结果。

当服务报告 token 计数时，`result.usage` 携带它们，成本按模型目录价格计，与聊天消息相同的 `Usage` 形状。所有 System One 服务都报告 token 计数；被以格式错误答案回答的请求保留其用量。如 `llama-cpp-classify` 这样的本地分类器不报告用量。

`ClassifierOptions.temperature` 在归一化之前把答案 logits 除以给定值；大于 1 的值会软化分布。无法应用它的 API（如 System One 和 OpenAI Decisions）会忽略它。

`ClassifierContext.images` 持有与状态一起评判的图片块（`{ type: "image", data, mimeType }`）。只有 `input` 包含 `"image"` 的模型接受它们；`classify()` 对其他模型返回错误结果。

### OpenAI Decisions

`openai-decisions` API 调用 OpenAI 的 [Decisions API](https://developers.openai.com/api/docs/guides/decisions)（`POST /v1/decisions`）。GPT-6 Luna 是其唯一模型。状态以 JSON 文本发送；带图片时，输入是一条用户消息，状态在后，图片以 data URL 形式跟随（最多 128 张）。`choice` 和 `score` 问题映射到同名 Decisions 类型。`bool` 问题变成 `predicate` 问题；predicate 没有 criteria 字段，所以 true 和 false 的含义被追加到 instructions。如果 OpenAI 拒绝回答某个问题，整个结果就是错误。用量只报告输入 token，按目录输入价格计，带 OpenAI 的长上下文乘数。

该端点需要 OpenAI API key；Sign in with ChatGPT 凭证被拒绝，所以 `openai` provider 在使用 OAuth 时从 `getAvailableOfType('classifier')` 隐藏 `gpt-6-luna`。API 拒绝超过 922K token 的输入，但运行超过约五秒（目前约 600K 输入 token 以上）的请求会以网关超时（504）失败。

### llama.cpp 上的聊天模型

llama.cpp 还通过 `/v1/systemone` 原生服务诸如 Julia-1 或 Kev 的决策模型。自 llama.cpp 0.6.0 起，`GET /models` 在这些模型的 `architecture.output_modalities` 中列出 `decisions`。它们使用 `typesafe-system-one` API，以服务器的 `/v1` URL 作为 `baseUrl`（例如 `http://127.0.0.1:8080/v1`）；它需要 `apiKey`，llama.cpp 会忽略它，除非服务器以 `--api-key` 启动。`llama-cpp-classify` API 是聊天模型的回退。

`llama-cpp-classify` API 把 llama.cpp 的 `llama-server` 服务的聊天模型变成分类器。每个问题变成一个聊天提示：状态、请求的每个问题、状态再出现一次，以及带单 token 标签（choice 用字母、bool 用 `Yes`/`No`、score 用数字）的问题及其答案。最后一个问题之前的提示部分由请求的所有问题共享，因此服务器的提示词缓存每次请求只求值一次状态。服务器返回下一个 token 的对数概率，答案就是标签 token 上的 softmax。choice 支持最多 62 个选项，score 最多 10 个级别。模型的 `baseUrl` 是服务器 URL；尾部 `/v1` 会被忽略。路由模式下，模型 ID 选择模型。

```typescript
import { createProvider } from '@earendil-works/pi-ai';
import { llamaCppClassifyApi } from '@earendil-works/pi-ai/api/llama-cpp-classify.lazy';

const provider = createProvider({
  id: 'local-llama',
  auth: { apiKey: { name: 'llama.cpp', resolve: async () => ({ auth: {} }) } },
  models: [{
    type: 'classifier',
    id: 'qwen3-4b',
    name: 'Qwen3 4B',
    api: 'llama-cpp-classify',
    provider: 'local-llama',
    baseUrl: 'http://127.0.0.1:8080',
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 32768
  }],
  classifiers: { 'llama-cpp-classify': llamaCppClassifyApi() }
});
```

原始标签概率通常过于自信；传大于 1 的 `temperature` 以软化它们。

自定义 provider 按 API ID 注册分类器模型和实现：

```typescript
createProvider({
  id: 'classifier-service',
  auth,
  models: [model],
  classifiers: {
    'classifier-api': { classify: async (model, context, options) => result }
  }
});
```

## 思考/推理

许多模型支持思考/推理能力，可以展示它们的内部思考过程。可以通过 `reasoning` 属性检查模型是否支持推理。把推理选项传给不支持推理的模型时，它们会被静默忽略。

### 统一接口（streamSimple/completeSimple）

```typescript
// 许多跨 provider 的模型支持思考/推理
const model = models.getModel('anthropic', 'claude-sonnet-4-5')!;
// 或 models.getModel('openai', 'gpt-5-mini');
// 或 models.getModel('google', 'gemini-2.5-flash');
// 或 models.getModel('xai', 'grok-4.7');

// 检查模型是否支持推理
if (model.reasoning) {
  console.log('Model supports reasoning/thinking');
}

// 使用简化的推理选项
const response = await models.completeSimple(model, {
  messages: [{ role: 'user', content: 'Solve: 2x + 5 = 13', timestamp: Date.now() }]
}, {
  reasoning: 'medium'  // 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
});

// 访问思考和文本块
for (const block of response.content) {
  if (block.type === 'thinking') {
    console.log('Thinking:', block.thinking);
  } else if (block.type === 'text') {
    console.log('Response:', block.text);
  }
}
```

`xhigh` 和 `max` 是模型特定的、可选的级别。用 `getSupportedThinkingLevels(model)` 确定具体模型是否暴露这两个级别；GPT-5.6 等模型可以同时暴露两个。

### Provider 特定选项（stream/complete）

`models.stream()`/`complete()` 接受所属 API 的完整选项集。用 `hasApi()` 把动态查询的模型收窄到其 API，获得完整的选项类型：

```typescript
import { hasApi } from '@earendil-works/pi-ai';

// OpenAI Reasoning (o1, o3, gpt-5)
const openaiModel = models.getModel('openai', 'gpt-5-mini')!;
if (hasApi(openaiModel, 'openai-responses')) {
  await models.complete(openaiModel, context, {
    reasoningEffort: 'medium',
    reasoningSummary: 'detailed'  // 仅 OpenAI Responses API
  });
}

// Anthropic Thinking
const anthropicModel = models.getModel('anthropic', 'claude-sonnet-4-5')!;
if (hasApi(anthropicModel, 'anthropic-messages')) {
  await models.complete(anthropicModel, context, {
    thinkingEnabled: true,
    thinkingBudgetTokens: 8192  // 可选 token 限制
  });
}

// Google Gemini Thinking
const googleModel = models.getModel('google', 'gemini-2.5-flash')!;
if (hasApi(googleModel, 'google-generative-ai')) {
  await models.complete(googleModel, context, {
    thinking: {
      enabled: true,
      budgetTokens: 8192  // -1 表示动态，0 表示禁用
    }
  });
}
```

### 流式思考内容

流式时，思考内容通过特定事件投递：

```typescript
const s = models.streamSimple(model, context, { reasoning: 'high' });

for await (const event of s) {
  switch (event.type) {
    case 'thinking_start':
      console.log('[Model started thinking]');
      break;
    case 'thinking_delta':
      process.stdout.write(event.delta);  // 流式输出思考内容
      break;
    case 'thinking_end':
      console.log('\n[Thinking complete]');
      break;
  }
}
```

## 停止原因

每个 `AssistantMessage` 包含一个 `stopReason` 字段，指示生成如何结束：

- `"pending"` - 只在部分消息中出现，当我们还不知道停止原因会是什么时
- `"stop"` - 这是模型本轮将产生的最终消息
- `"length"` - 输出达到最大 token 限制
- `"toolUse"` - 模型正在调用工具并等待工具结果
- `"error"` - 生成期间发生错误
- `"aborted"` - 请求通过 abort signal 被取消

当底层 API 暴露时，`AssistantMessage` 还可以包含 `responseId`，即 provider 特定的上游响应或消息标识符。不要假设它在所有 provider 上都存在。

## 错误处理

流返回之后的请求失败从不抛出：当请求以错误结束（包括中止和工具调用校验错误）时，流式 API 发出一个 error 事件，最终消息携带详情。准备失败可能发出 `error` 而没有 `start`；生成开始之后的失败发出 `start`、观察到的更新，然后 `error`。直接 API `streamSimple()` 调用在请求认证缺失时同步抛出：

```typescript
// 流式中
for await (const event of s) {
  if (event.type === 'error') {
    // event.reason 是 "error" 或 "aborted"
    // event.error 是带部分内容的 AssistantMessage
    console.error(`Error (${event.reason}):`, event.error.errorMessage);
    console.log('Partial content:', event.error.content);
  }
}

// 最终消息会带错误详情
const message = await s.result();
if (message.stopReason === 'error' || message.stopReason === 'aborted') {
  console.error('Request failed:', message.errorMessage);
  // message.content 包含错误之前收到的任何部分内容
  // message.usage 包含部分 token 计数和成本
}
```

使用 provider 集合时，认证失败（OAuth 刷新失败、未知 provider）表现为带 `stopReason: "error"` 的流错误。直接 API `streamSimple()` 调用在所需认证缺失时改为同步抛出。

### 中止请求

abort signal 允许你取消进行中的请求。被中止的请求 `stopReason === 'aborted'`：

```typescript
const controller = new AbortController();

// 2 秒后中止
setTimeout(() => controller.abort(), 2000);

const s = models.stream(model, {
  messages: [{ role: 'user', content: 'Write a long story', timestamp: Date.now() }]
}, {
  signal: controller.signal
});

for await (const event of s) {
  if (event.type === 'text_delta') {
    process.stdout.write(event.delta);
  } else if (event.type === 'error') {
    // event.reason 告诉你是 "error" 还是 "aborted"
    console.log(`${event.reason === 'aborted' ? 'Aborted' : 'Error'}:`, event.error.errorMessage);
  }
}

// 获取结果（中止时可能是部分的）
const response = await s.result();
if (response.stopReason === 'aborted') {
  console.log('Request was aborted:', response.errorMessage);
  console.log('Partial content received:', response.content);
  console.log('Tokens used:', response.usage);
}
```

### 中止后继续

被中止的消息可以加入会话上下文，并在后续请求中继续：

```typescript
const context = {
  messages: [
    { role: 'user', content: 'Explain quantum computing in detail', timestamp: Date.now() }
  ]
};

// 第一次请求在 2 秒后被中止
const controller1 = new AbortController();
setTimeout(() => controller1.abort(), 2000);

const partial = await models.complete(model, context, { signal: controller1.signal });

// 把部分响应加入上下文
context.messages.push(partial);
context.messages.push({ role: 'user', content: 'Please continue', timestamp: Date.now() });

// 继续会话
const continuation = await models.complete(model, context);
```

### 调试 provider 载荷

用 `onPayload` 回调检查发给 provider 的请求载荷。这对调试请求格式问题或 provider 校验错误很有用。

```typescript
const response = await models.complete(model, context, {
  onPayload: (payload) => {
    console.log('Provider payload:', JSON.stringify(payload, null, 2));
  }
});
```

该回调受 `stream`、`complete`、`streamSimple` 和 `completeSimple` 支持。

### 观察 provider 流事件

用 `onProviderStreamEvent` 检查 Pi 不包含在 `AssistantMessage` 中的 provider 特定字段。回调接收适配器可用的已解析事件，在 Pi 规范化它之前。把事件当作只读，因为修改可能影响规范化。不保证这是原始的 HTTP 字节或 SSE 帧。

```typescript
const openRouterModel = models.getModel('openrouter', 'openrouter/auto')!;
const response = await models.complete(openRouterModel, context, {
  headers: { "X-OpenRouter-Metadata": "enabled" },
  onProviderStreamEvent: (data) => {
    const chunk = data as Record<string, unknown>;
    if (chunk.openrouter_metadata) {
      console.log(chunk.openrouter_metadata);
    }
  },
});
```

回调按流顺序被 await，所以慢的回调会延迟流的消费，抛出的错误会让请求失败。基于 SDK 的适配器只能暴露其 SDK 保留的字段。

## 自定义 Provider

### createProvider()

`createProvider()` 从部件构建 provider：身份、认证、模型列表和 API 实现（聊天模型用 `api`，图片生成用 `images`，分类用 `classifiers`；至少需要一个，见[图片生成](#图片生成)）。把它用于本地推理服务器、代理或任何 OpenAI/Anthropic 兼容端点：

```typescript
import { createModels, createProvider, envApiKeyAuth, type Model } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';

const ollamaModel: Model<'openai-completions'> = {
  id: 'llama-3.1-8b',
  name: 'Llama 3.1 8B (Ollama)',
  api: 'openai-completions',
  provider: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128000,
  maxTokens: 32000
};

const ollama = createProvider({
  id: 'ollama',
  name: 'Ollama',
  baseUrl: 'http://localhost:11434/v1',
  // 每个 provider 都声明认证；无 key 的本地服务器解析为已配置但无 key。
  auth: { apiKey: { name: 'Ollama', resolve: async () => ({ auth: {} }) } },
  models: [ollamaModel],
  api: openAICompletionsApi(),
});

const models = createModels();
models.setProvider(ollama);

await models.complete(models.getModel('ollama', 'llama-3.1-8b')!, context);
```

对于有真实 key 的 provider，`envApiKeyAuth(displayName, envVars)` 提供标准行为（存储的凭证优先，然后是第一个已设置的环境变量）：

```typescript
const proxy = createProvider({
  id: 'my-proxy',
  auth: { apiKey: envApiKeyAuth('My proxy API key', ['MY_PROXY_API_KEY']) },
  models: [/* ... */],
  api: openAICompletionsApi(),
});
```

混合 API 的 provider 传入以 `model.api` 为键的映射；每个模型分发到其 API 的实现：

```typescript
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy';
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy';

const gateway = createProvider({
  id: 'my-gateway',
  auth: { apiKey: envApiKeyAuth('Gateway key', ['GATEWAY_API_KEY']) },
  models: [/* api: 'anthropic-messages' 或 'openai-responses' 的模型 */],
  api: {
    'anthropic-messages': anthropicMessagesApi(),
    'openai-responses': openAIResponsesApi(),
  },
});
```

provider 范围的端点或请求转换属于 provider 的 API 实现：包装你作为 `api` 传入的 `ProviderStreams`，让每个请求在分发前经过转换。Cloudflare provider 就是这样从已解析的 provider 环境变量物化 account/gateway 端点占位符的：

```typescript
function tenantStreams(streams: ProviderStreams): ProviderStreams {
  const withTenant = (model: Model<Api>) => ({ ...model, baseUrl: model.baseUrl.replace('{tenant}', tenantId) });
  return {
    stream: (model, context, options) => streams.stream(withTenant(model), context, options),
    streamSimple: (model, context, options) => streams.streamSimple(withTenant(model), context, options),
  };
}

const tenantGateway = createProvider({
  id: 'tenant-gateway',
  auth: { apiKey: envApiKeyAuth('Gateway key', ['GATEWAY_API_KEY']) },
  models: [/* ... */],
  api: tenantStreams(openAICompletionsApi()),
});
```

动态模型列表使用 `fetchModels`，它可以返回每种类型的模型。`Models.refresh()` 刷新每个配置的动态 provider，传入其有效的 API key 或刷新后的 OAuth 凭证。`ModelsStore` 持久化动态目录；两个 store 默认都是内存实现。它的 `read`、`write` 和 `delete` 操作接受可选取消，`Models` 把这些等待绑定到 provider 刷新信号。

```typescript
const models = createModels({ credentials, modelsStore });
const llamacpp = createProvider({
  id: 'llamacpp',
  auth: { apiKey: { name: 'llama.cpp', resolve: async () => ({ auth: {} }) } },
  models: [],
  fetchModels: async ({ signal }) => fetchModelsFromServer('http://localhost:8080', signal),
  api: openAICompletionsApi(),
});

models.setProvider(llamacpp);
const result = await models.refresh({ signal });
if (result.aborted) console.log('refresh cancelled');
for (const [provider, error] of result.errors) console.error(provider, error);
```

省略可选信号时 `Models.refresh()` 无限制。Provider 总是收到具体的 `RefreshModelsContext.signal`，并且必须为网络请求和其他阻塞工作遵守它。当调用方提供信号时，即使自定义 provider 不配合，`Models.refresh()` 在取消后也会立即以 `aborted: true` 返回；provider 仍必须遵守信号来停止其底层工作。

用 `models.refresh({ providers: ['openrouter'] })` 把工作限制到选中的 provider，用 `models.refresh({ allowNetwork: false })` 在无网络访问时恢复持久化目录，或用 `models.refresh({ force: true })` 绕过 provider 新鲜度检查。模型读取保持同步，返回最后恢复或刷新的列表。

`createProvider()` 自动处理动态发布和持久化。手写的 `Provider.refreshModels()` 实现接收只读的 `context.stored` 快照，并通过 `context.publish({ persist?, update? })` 发布。省略 `persist` 保持存储不变，传一个 `ModelsStoreEntry` 写入它，或传 `persist: null` 删除它。`ModelsStoreEntry.models` 包含每种类型的模型。发布是生成检查的；把同步的内存目录变更放在 `update` 中，而不是在发布前修改状态。

自定义模型可以携带 `headers`（如带反爬检测的代理）和 `compat` 标志。`Models.getAuth(model)` 包含那些模型 header，流方法在显式请求头和 `transformHeaders` 之前合并它们。见 [OpenAI 兼容性设置](#openai-兼容性设置)。

有些 OpenAI 兼容服务器不理解用于支持推理模型的 `developer` 角色。对那些 provider，把 `compat.supportsDeveloperRole` 设为 `false`，这样系统提示词以 `system` 消息发送。如果服务器也不支持 `reasoning_effort`，把 `compat.supportsReasoningEffort` 也设为 `false`。这通常适用于 Ollama、vLLM、SGLang 和类似的 OpenAI 兼容服务器。

用模型级 `thinkingLevelMap` 描述模型特定的思考控制。键是 pi 思考级别（`off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`）。通过 `high` 的缺失标准级别使用 provider 默认；`xhigh` 和 `max` 是可选的，需要非空的映射条目。字符串值发送给 provider，`null` 标记级别不受支持，映射可以跳过级别。

```typescript
const ollamaReasoningModel: Model<'openai-completions'> = {
  id: 'gpt-oss:20b',
  name: 'GPT-OSS 20B (Ollama)',
  api: 'openai-completions',
  provider: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  reasoning: true,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 131072,
  maxTokens: 32000,
  thinkingLevelMap: {
    minimal: null,
    low: null,
    medium: null,
    high: 'high',
    xhigh: null,
  },
  compat: {
    supportsDeveloperRole: false,
    supportsReasoningEffort: false,
  }
};
```

### 直接调用 API 实现

API 实现可以单独导入。每个模块精确导出 `stream` 和 `streamSimple`，带该 API 的完整选项类型。直接调用绕过 provider 认证和上下文规范化 —— 显式传 `apiKey` 并用 `normalizeContext()` 包装上下文：

```typescript
import { normalizeContext } from '@earendil-works/pi-ai';
import { stream } from '@earendil-works/pi-ai/api/anthropic-messages';

const s = stream(claudeModel, normalizeContext(context), {
  apiKey: process.env.ANTHROPIC_API_KEY,
  thinkingEnabled: true,
  thinkingBudgetTokens: 2048,
});
```

内置 API 实现位于 `./api/<api-id>` 之下：

| API id | 选项类型 |
|--------|--------------|
| `anthropic-messages` | `AnthropicOptions` |
| `openai-completions` | `OpenAICompletionsOptions` |
| `openai-responses` | `OpenAIResponsesOptions` |
| `openai-codex-responses` | `OpenAICodexResponsesOptions` |
| `azure-openai-responses` | `AzureOpenAIResponsesOptions` |
| `google-generative-ai` | `GoogleOptions` |
| `google-vertex` | `GoogleVertexOptions` |
| `mistral-conversations` | `MistralOptions` |
| `bedrock-converse-stream` | `BedrockOptions` |

导入实现模块会加载其 SDK。`./api/<id>.lazy` 包装器（provider 工厂使用）在运行时或打包器支持动态 import 分块时把该加载延迟到第一次请求。旧版本的旧式原始 API 子路径（`./anthropic`、`./google`、`./mistral`、`./openai-completions` 等）已被移除；请用 `@earendil-works/pi-ai/api/<api-id>`。

### OpenAI 兼容性设置

`openai-completions` API 被许多 provider 实现，存在细微差异。默认情况下，库基于 `baseUrl` 为一小组已知的 OpenAI 兼容 provider（Cerebras、xAI、Chutes、DeepSeek、NVIDIA NIM、Together AI、zAi、OpenCode、Cloudflare Workers AI 等）自动检测兼容性设置。对于自定义代理或未知端点，你可以通过 `compat` 字段覆盖这些设置。对于 `openai-responses` 模型，compat 字段支持 Responses 特定的标志。

```typescript
interface OpenAICompletionsCompat {
  supportsStore?: boolean;           // provider 是否支持 `store` 字段（默认：true）
  supportsDeveloperRole?: boolean;   // provider 是否支持 `developer` 角色而非 `system`（默认：true）
  supportsReasoningEffort?: boolean; // provider 是否支持 `reasoning_effort`（默认：true）
  supportsUsageInStreaming?: boolean; // provider 是否支持 `stream_options: { include_usage: true }`（默认：true）
  supportsStrictMode?: boolean;      // provider 是否支持工具定义中的 `strict`（默认：false；有能力的内置模型在元数据中启用）
  supportsOpenAIGrammarTools?: boolean; // 是否发出 OpenAI 自定义 Lark/regex 语法工具；false 回退到普通函数工具（默认：false；生成的目录为有能力的模型启用）
  supportsMidConvoSystemMessages?: boolean; // 模型是否接受会话开始后的 system 消息；false 把它们折叠进开头提示词（默认：false；生成的目录为已验证模型启用）
  supportsMidConvoToolAdditions?: boolean; // system 消息是否可以通过 Kimi 风格的 `tools` system 消息在会话中途添加工具；需要 supportsMidConvoSystemMessages（默认：false）
  sendSessionAffinityHeaders?: boolean; // 从 `sessionId` 发送会话亲和数据（默认：OpenRouter 为 true，其他为 false）
  sessionAffinityFormat?: 'openai' | 'openai-nosession' | 'openrouter'; // 会话亲和格式：'openai' 使用 `prompt_cache_key`、`session_id`、`x-client-request-id` 和 `x-session-affinity`；'openai-nosession' 使用 `prompt_cache_key`、`x-client-request-id` 和 `x-session-affinity`；'openrouter' 使用 `x-session-id`（默认：自动检测）
  maxTokensField?: 'max_completion_tokens' | 'max_tokens';  // 用哪个字段名（默认：max_completion_tokens）
  requiresToolResultName?: boolean;  // 工具结果是否需要 `name` 字段（默认：false）
  requiresAssistantAfterToolResult?: boolean; // 工具结果之后是否必须跟一条 assistant 消息（默认：false）
  requiresThinkingAsText?: boolean;  // 思考块是否必须转换为文本（默认：false）
  requiresReasoningContentOnAssistantMessages?: boolean; // 启用推理时，所有回放的 assistant 消息是否必须包含空 reasoning_content（默认：DeepSeek 自动检测）
  thinkingFormat?: 'openai' | 'openrouter' | 'deepseek' | 'together' | 'baseten' | 'zai' | 'qwen' | 'chat-template' | 'qwen-chat-template' | 'string-thinking' | 'ant-ling'; // 推理参数格式：'openai' 使用 reasoning_effort，'openrouter' 使用 reasoning: { effort }，'deepseek' 使用 thinking: { type } 加受支持时的 reasoning_effort，'together' 使用 reasoning: { enabled } 加受支持时的 reasoning_effort，'baseten' 使用可配置的 chat_template_args 加受支持时的 reasoning_effort，'zai' 使用 thinking: { type }，'qwen' 使用 enable_thinking，'chat-template' 使用可配置的 chat_template_kwargs，'qwen-chat-template' 使用 chat_template_kwargs.enable_thinking 和 preserve_thinking，'string-thinking' 使用顶层 thinking，'ant-ling' 仅对映射的 effort 使用 reasoning: { effort }（默认：openai）
  chatTemplateKwargs?: Record<string, string | number | boolean | null | { '$var': 'thinking.enabled' | 'thinking.effort' | 'thinking.budget'; omitWhenOff?: boolean }>; // chat_template_kwargs 值；用 $var 表示 pi 控制的思考值
  chatTemplateArgs?: Record<string, string | number | boolean | null | { '$var': 'thinking.enabled' | 'thinking.effort' | 'thinking.budget'; omitWhenOff?: boolean }>; // thinkingFormat: 'baseten' 的 chat_template_args 值；用 $var 表示 pi 控制的思考值
  thinkingTokenBudgetField?: 'thinking_token_budget' | 'thinking_budget' | 'thinking_budget_tokens'; // 用 thinkingBudgets 限制推理 token 的顶层字段（vLLM / Qwen / llama.cpp）。默认关闭。
  supportsThinkingTokenBudget?: boolean; // thinkingTokenBudgetField: 'thinking_token_budget'（vLLM）的别名。优先用 thinkingTokenBudgetField。默认：false。
  cacheControlFormat?: 'anthropic';  // 系统提示词、最后一个工具和最后一个 user/assistant 文本内容上的 Anthropic 风格 cache_control
  openRouterRouting?: OpenRouterRouting; // OpenRouter 路由偏好（默认：{}）
  vercelGatewayRouting?: VercelGatewayRouting; // Vercel AI Gateway 路由偏好（默认：{}）
}

interface OpenAIResponsesCompat {
  supportsDeveloperRole?: boolean;   // provider 是否支持 `developer` 角色而非 `system`（默认：true）
  sessionAffinityFormat?: 'openai' | 'openai-nosession' | 'openrouter'; // 会话亲和 header 格式：'openai' 发送 `session_id` 和 `x-client-request-id`；'openai-nosession' 发送 `x-client-request-id`；'openrouter' 发送 `x-session-id`。不影响 `prompt_cache_key` body 参数（默认：自动检测）
  supportsLongCacheRetention?: boolean; // provider 是否支持 `prompt_cache_retention: "24h"`（默认：true）
  supportsStrictMode?: boolean;      // provider 是否支持严格 JSON-schema 函数工具（默认：false；内置 OpenAI 模型在元数据中启用）
  supportsOpenAIGrammarTools?: boolean; // 是否发出 OpenAI 自定义 Lark/regex 语法工具；false 回退到普通函数工具（默认：false；生成的目录为有能力的模型启用）
}
```

启用提示词缓存时，OpenRouter 请求从 `sessionId` 发送 `x-session-id`。除非显式设置 `sendSessionAffinityHeaders` 为 false，Chat Completions 和 Anthropic Messages 都会自动检测 OpenRouter 端点。在 Anthropic 兼容模型上，`sessionAffinityFormat: "openrouter"` 选择 `x-session-id`；未设置时使用既有的 `x-session-affinity` 格式。显式请求头优先于生成的 header。

如果未设置 `compat`，库回退到基于 URL 的检测。如果 `compat` 部分设置，未指定的字段使用检测到的默认值。这适用于：

- **LiteLLM 代理**：可能不支持 `store` 字段
- **自定义推理服务器**：可能使用非标准字段名
- **自托管端点**：可能有不同的特性支持

## 用于测试的 Faux Provider

`fauxProvider()` 为测试和演示构建一个带脚本化响应的内存 provider：

```typescript
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from '@earendil-works/pi-ai';

const faux = fauxProvider({
  tokensPerSecond: 50 // 可选
});

const models = createModels();
models.setProvider(faux.provider);

const model = faux.getModel();
const context = {
  messages: [{ role: 'user', content: 'Summarize package.json and then call echo', timestamp: Date.now() }]
};

faux.setResponses([
  fauxAssistantMessage([
    fauxThinking('Need to inspect package metadata first.'),
    fauxToolCall('echo', { text: 'package.json' })
  ], { stopReason: 'toolUse' })
]);

const first = await models.complete(model, context, {
  sessionId: 'session-1',
  cacheRetention: 'short'
});
context.messages.push(first);

context.messages.push({
  role: 'toolResult',
  toolCallId: first.content.find((block) => block.type === 'toolCall')!.id,
  toolName: 'echo',
  content: [{ type: 'text', text: 'package.json contents here' }],
  isError: false,
  timestamp: Date.now()
});

faux.setResponses([
  fauxAssistantMessage([
    fauxThinking('Now I can summarize the tool output.'),
    fauxText('Here is the summary.')
  ])
]);

const s = models.stream(model, context);
for await (const event of s) {
  console.log(event.type);
}

// 可选：多个 faux 模型用于模型切换测试
const multiModel = fauxProvider({
  provider: 'faux-multi',
  models: [
    { id: 'faux-fast', reasoning: false },
    { id: 'faux-thinker', reasoning: true }
  ]
});
models.setProvider(multiModel.provider);
const thinker = multiModel.getModel('faux-thinker');

console.log(thinker?.reasoning);
console.log(faux.getPendingResponseCount());
console.log(faux.state.callCount);
```

说明：
- 响应按请求开始顺序从队列中消费。
- 如果队列为空，faux provider 返回带 `errorMessage: "No more faux responses queued"` 的 assistant 错误消息。
- 用 `faux.setResponses([...])` 替换剩余队列，`faux.appendResponses([...])` 添加更多响应。
- `faux.models` 暴露所有 faux 模型。`faux.getModel()` 返回第一个，`faux.getModel(id)` 返回指定的。
- 用 `fauxAssistantMessage(...)` 编写脚本化 assistant 回复。用 `fauxText(...)`、`fauxThinking(...)` 和 `fauxToolCall(...)` 构建内容块，无需手动填写低层字段。
- 用量按大约每 4 字符 1 token 估算。当 `sessionId` 存在且 `cacheRetention` 不是 `"none"` 时，提示词缓存读取和写入会自动模拟。
- 工具调用参数通过 `toolcall_delta` 块增量流式输出。
- 默认情况下，每个流式块在各自的微任务上发出。设置 `tokensPerSecond` 以实时控制块的投递节奏。
- 预期用法是每个句柄一个确定性的脚本流。如果需要独立的并发流，创建带不同 `provider` id 的单独 faux provider。

## 跨 Provider 交接

该库支持同一会话内不同 LLM provider 之间的无缝交接。这让你可以在会话中途切换模型同时保留上下文，包括文本、工具调用和工具结果。

当一个 provider 的消息发给另一个 provider 时，库自动转换它们以保持兼容：

- **用户和工具结果消息**原样传递
- **来自相同 provider、API 和模型的 assistant 消息**原样保留，包括思考块
- **来自不同模型的 assistant 消息**其思考块被丢弃。签名和加密推理只对产生它们的模型有效，而以纯文本发送的可读思考会让新模型把它当作回复的一部分
- **工具调用和普通文本**原样保留

```typescript
import { createModels, type Context } from '@earendil-works/pi-ai';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { googleProvider } from '@earendil-works/pi-ai/providers/google';

const models = createModels();
models.setProvider(anthropicProvider());
models.setProvider(openaiProvider());
models.setProvider(googleProvider());

const context: Context = { messages: [] };

// 从 Claude 开始
const claude = models.getModel('anthropic', 'claude-sonnet-4-5')!;
context.messages.push({ role: 'user', content: 'What is 25 * 18?', timestamp: Date.now() });
context.messages.push(await models.completeSimple(claude, context, { reasoning: 'medium' }));

// 切换到 GPT-5 —— 它看到 Claude 的答案，但看不到 Claude 的思考
const gpt5 = models.getModel('openai', 'gpt-5-mini')!;
context.messages.push({ role: 'user', content: 'Is that calculation correct?', timestamp: Date.now() });
context.messages.push(await models.complete(gpt5, context));

// 切换到 Gemini
const gemini = models.getModel('google', 'gemini-2.5-flash')!;
context.messages.push({ role: 'user', content: 'What was the original question?', timestamp: Date.now() });
const geminiResponse = await models.complete(gemini, context);
```

所有 provider 都能处理来自其他 provider 的消息 —— 文本、工具调用和结果（包括图片）、思考块（模型变化时丢弃）、以及带部分内容的中止消息。这支持灵活的工作流：从快速模型开始，为复杂推理切换到更强模型，或在 provider 故障期间保持连续性。

## 系统消息

`Context.systemPrompt` 和 `Context.tools` 是开头 system 消息的简写。公开入口（`Models.stream()`、`streamSimple()`、`complete()`、`completeSimple()`）接受一个 `Context` 并调用一次 `normalizeContext()`；它们之下的所有内容，包括 `Provider.stream()`、`ProviderStreams` 和 API 实现模块，接收产生的 `TranscriptContext`，它只有 `messages`。转写还可以在会话稍后携带 system 消息，以便不重写历史就能修改提示词或工具集：

```typescript
interface SystemMessage {
  role: "system";
  content: string | TextContent[];             // 开头：基础提示词；之后：新增指令
  sections?: Record<string, string | null>;    // 命名的提示词 section；之后的消息按名称打补丁，null 移除
  toolsAdded?: Tool[];                         // 从此可用的工具
  toolsRemoved?: ToolReference[];              // 从此不可用的工具
  timestamp: number;
}
```

Section 是不透明的文本，在 `content` 之后逐字渲染，以空行连接。让每个都自带界定（一个 tag、一个标题），以便模型把更新关联到原文。按顺序回放每条 system 消息得到当前提示词和工具；回放辅助函数接收消息列表：

```typescript
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai";

const messages: Message[] = [
  { role: "system", content: "You are helpful.", sections: { rules: "<rules>Be brief.</rules>" }, toolsAdded: [readTool], timestamp: 1 },
  { role: "user", content: "hi", timestamp: 2 },
  { role: "system", content: "", sections: { rules: "<rules>Be thorough.</rules>" }, toolsRemoved: [{ name: "read" }], timestamp: 3 },
];
getCurrentSystemPrompt(messages); // "You are helpful.\n\n<rules>Be thorough.</rules>"
getCurrentTools(messages);        // []
```

自定义 `Provider` 或 `ProviderStreams` 实现从 `context.messages` 以同样的方式读取提示词和工具；`context.systemPrompt` 和 `context.tools` 在该层不存在。

接受会话中途 system 消息的模型（模型的 compat 设置中的 `supportsMidConvoSystemMessages`，由生成的目录为已验证模型设置）会在原位收到每条后来的 system 消息，所以缓存的前缀保持不变；section 变更按名称为模型加框。其他每个模型收到 `collapseSystemMessages(transcript)`：回放的提示词和当前工具作为开头 system 消息，后来的 system 消息被丢弃。还设置了 `supportsMidConvoToolChanges` 的 Anthropic 模型把工具变更作为原生块发送（`inline-tools-2026-09-15` beta）：顶层工具列表持有初始工具加一个稳定的 deferred 占位符且从不变化，后来的工具在 `tool_addition` 块中按值定义（现有名称下的新定义替换旧定义），移除是 `tool_removal` 引用，因此工具变更不会使提示词缓存失效。这需要至少一个初始工具；否则当前工具列表以顶层发送，只带 system 文本。带 `supportsAdditionalTools` 或 `supportsToolSearch` 的 OpenAI Responses 模型把增量工具变更锚定在它们的消息上；其他都发送顶层当前工具列表。

## 上下文序列化

`Context` 对象可以用标准 JSON 方法轻松序列化和反序列化，使持久化会话、实现聊天历史或在服务之间传递上下文变得简单：

```typescript
const context: Context = {
  systemPrompt: 'You are a helpful assistant.',
  messages: [
    { role: 'user', content: 'What is TypeScript?', timestamp: Date.now() }
  ]
};

const model = models.getModel('openai', 'gpt-4o-mini')!;
const response = await models.complete(model, context);
context.messages.push(response);

// 序列化整个上下文
const serialized = JSON.stringify(context);

// 保存到数据库、localStorage、文件等
localStorage.setItem('conversation', serialized);

// 之后：反序列化并继续会话
const restored: Context = JSON.parse(localStorage.getItem('conversation')!);
restored.messages.push({ role: 'user', content: 'Tell me more about its type system', timestamp: Date.now() });

// 用任何模型继续
const newModel = models.getModel('anthropic', 'claude-3-5-haiku-20241022')!;
const continuation = await models.complete(newModel, restored);
```

模型也是普通的可序列化数据 —— 不带函数或实现 —— 所以持久化“这个会话在用哪个模型”只需一次 `JSON.stringify`。

> **注意**：如果上下文包含图片（如图片输入一节所示以 base64 编码），它们也会被序列化。

## 浏览器用法

该库支持浏览器环境。核心入口和 provider 工厂无副作用，可以干净打包。浏览器中环境变量不可用，所以请显式传 API key —— 或注入一个 `CredentialStore`（如 localStorage 后端），让 provider 认证从存储的凭证解析：

```typescript
import { createModels } from '@earendil-works/pi-ai';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';

const models = createModels();
models.setProvider(anthropicProvider());

const model = models.getModel('anthropic', 'claude-3-5-haiku-20241022')!;
const response = await models.complete(model, {
  messages: [{ role: 'user', content: 'Hello!', timestamp: Date.now() }]
}, {
  apiKey: 'your-api-key'
});
```

> **安全警告**：在前端代码中暴露 API key 是危险的。任何人都可以提取并滥用你的 key。只对内部工具或演示使用这种方式。生产应用请使用保持 API key 安全的后端代理。

浏览器兼容性说明：

- Amazon Bedrock（`bedrock-converse-stream`）在浏览器环境中不受支持。它仍可出现在模型列表中；调用在运行时失败。
- OAuth 登录流程仅在 Node 可用。它们通过打包器不透明的导入惰性加载，因此注册一个支持 OAuth 的 provider 不会把 Node 专属代码拉进浏览器包 —— 只有真正登录才会。
- 如果你需要从 web 应用使用 Bedrock 或基于 OAuth 的认证，请用服务端代理或后端服务。

## 打包与 Tree Shaking

对于小体积的包和低开销的未打包脚本，导入模型运行时和只需要的 provider：

```typescript
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';

const models = createModels();
models.setProvider(openaiProvider());
```

规则：

- `@earendil-works/pi-ai/models` 导出模型运行时（`createModels`、`createProvider`、模型辅助函数及其类型），不带 TypeBox、内置目录或 SDK 实现。其他类型仍可以从根用 `import type`。
- `@earendil-works/pi-ai` 是核心入口，不导入内置目录、真实 provider 工厂或 SDK 实现，但它会急切地导入 TypeBox 和 schema 校验。未打包的 Node 脚本不会 tree-shake 其未使用的导出；当那些是你需要的全部时，优先用 `./models`、`./providers/faux` 和特定的 `./utils/*` 子路径。
- `@earendil-works/pi-ai/providers/<provider>` 只导入该 provider 的目录和惰性 API 包装器。
- `@earendil-works/pi-ai/providers/all` 导入每个内置 provider 工厂和所有目录。只有当你想要完整的内置集合时才使用它。
- 配合代码分割，provider SDK 留在惰性 chunk 中，在第一次请求时加载。
- 没有代码分割时，打包器把可达的惰性 API 实现折叠进单个包。单 provider 包于是包含该 provider 的 SDK；`providers/all` 包含所有静态可见的 SDK。Bedrock 是例外：其 AWS SDK 实现通过打包器不透明的 Node 专属导入加载。
- 直接导入 `@earendil-works/pi-ai/api/<api-id>` 会立即加载该 API 实现及其 SDK。

新的打包应用避免使用 `@earendil-works/pi-ai/compat`；它保留旧的全局 API 并导入完整的内置目录面。

对于单文件 Node ESM 包，一些 SDK 依赖可能仍在内部使用动态 CommonJS `require()`。如果看到诸如 `Dynamic require of "child_process" is not supported` 的错误，给包加一个 Node `require` shim。用 esbuild：

```bash
esbuild app.js --bundle --platform=node --format=esm \
  --banner:js='import { createRequire } from "module";const require = createRequire(import.meta.url);' \
  --outfile=app.bundle.js
```

这仅用于 Node 包；它不是浏览器或 Cloudflare Workers 的变通方法。

Bedrock 仅在 Node 可用。像其他 provider 一样添加它：

```typescript
import { createModels } from '@earendil-works/pi-ai';
import { amazonBedrockProvider } from '@earendil-works/pi-ai/providers/amazon-bedrock';

const models = createModels();
models.setProvider(amazonBedrockProvider());
```

在正常的 Node 包用法和代码分割包中，Bedrock 惰性加载其 AWS SDK 实现。对于必须包含 Bedrock 支持的独立单文件包，显式注册实现模块：

```typescript
import { setBedrockProviderModule } from '@earendil-works/pi-ai/api/bedrock-converse-stream.lazy';
import { bedrockProviderModule } from '@earendil-works/pi-ai/bedrock-provider';

setBedrockProviderModule(bedrockProviderModule);
```

这个显式覆盖会把 AWS SDK 打包进去。没有它，Bedrock 的不透明运行时导入期望该包的 Bedrock 实现文件在运行时可用。

### Provider 范围的环境覆盖

在流选项中传 `env` 可以把 provider 配置限定到一次请求。`env` 中的值在进程环境变量之前使用，用于 provider 认证和配置，如 Cloudflare 账号 ID、Azure OpenAI 设置、Vertex project/location、Bedrock 设置、`PI_CACHE_RETENTION` 和 `HTTP_PROXY`/`HTTPS_PROXY`。

```typescript
const models = builtinModels();
const model = models.getModel('cloudflare-ai-gateway', 'workers-ai/@cf/moonshotai/kimi-k2.6')!;

const response = await models.complete(model, context, {
  env: {
    CLOUDFLARE_API_KEY: '...',
    CLOUDFLARE_ACCOUNT_ID: 'account-id',
    CLOUDFLARE_GATEWAY_ID: 'gateway-id'
  }
});
```

当一个进程需要每次请求不同的 provider 设置，或不希望环境环境变量泄漏进 provider 调用时使用它。

## OAuth Provider

几个 provider 支持 OAuth 认证而不是静态 API key：

- **Anthropic**（Claude Pro/Max 订阅）
- **OpenAI**（Sign in with ChatGPT：用 ChatGPT 订阅访问 OpenAI API）
- **OpenAI Codex (legacy)**（ChatGPT Plus/Pro 订阅，访问 GPT-5.x Codex 模型）
- **GitHub Copilot**（Copilot 订阅）
- **OpenRouter**（OAuth PKCE，铸出一个用户控制的 API key）

每个这样的 provider 在 `provider.auth.oauth` 上携带一个 `OAuthAuth`，有三个操作：`login(interaction)` 使用 provider 中立的 `AuthInteraction.prompt()`/`notify()` 协议并返回凭证，`refresh(credential, signal)` 在适用时刷新过期凭证，`toAuth(credential)` 推导请求认证（GitHub Copilot 的按账号 base URL 来自这里）。provider 登录交互和刷新调用总是携带具体的中止信号。刷新是自动的：`models.getAuth(providerId)` 和请求路径在凭证存储锁下刷新过期 token，因此并发请求和进程不能双重刷新。OpenRouter 的 OAuth 流程返回永久 API key，所以它的刷新操作是无操作。

```typescript
import { createModels } from '@earendil-works/pi-ai';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';

const models = createModels({ credentials: myStore }); // 持久化 CredentialStore
models.setProvider(anthropicProvider());

// 登录：Models 驱动流程并持久化凭证
await models.login('anthropic', 'oauth', {
  prompt: async (p) => {
    // p.type: 'text' | 'secret' | 'select' | 'manual_code'
    // manual_code 提示与本地回调服务器竞速；p.signal 在服务器赢时中止它们
    return await askUser(p.message);
  },
  notify: (event) => {
    // event.type: 'info' | 'auth_url' | 'device_code' | 'progress'
    if (event.type === 'info') {
      console.log(event.message);
      for (const link of event.links ?? []) console.log(`${link.label ?? 'More information'}: ${link.url}`);
    }
    if (event.type === 'auth_url') console.log(`Open: ${event.url}`);
    if (event.type === 'device_code') console.log(`Code: ${event.userCode} at ${event.verificationUri}`);
    if (event.type === 'progress') console.log(event.message);
  },
});

// 从此以后，请求自动解析并刷新 token
const model = models.getModel('anthropic', 'claude-sonnet-4-5')!;
await models.complete(model, context);

// 登出
await models.logout('anthropic');
```

### Vertex AI

Vertex AI 模型支持 Google Cloud API key 或 Application Default Credentials（ADC）。其 provider 自有的 API key 登录流程可以配置任一方式：

- **API key**：设置 `GOOGLE_CLOUD_API_KEY` 或在调用选项中传 `apiKey`。
- **本地开发（ADC）**：运行 `gcloud auth application-default login`
- **CI/生产（ADC）**：设置 `GOOGLE_APPLICATION_CREDENTIALS` 指向服务账号 JSON key 文件

使用 ADC 时，还要设置 `GOOGLE_CLOUD_PROJECT`（或 `GCLOUD_PROJECT`）和 `GOOGLE_CLOUD_LOCATION`。你也可以在调用选项中传 `project`/`location`。使用 `GOOGLE_CLOUD_API_KEY` 时，`project` 和 `location` 不是必需的。

```bash
# 本地（使用你的用户凭证）
gcloud auth application-default login
export GOOGLE_CLOUD_PROJECT="my-project"
export GOOGLE_CLOUD_LOCATION="us-central1"

# CI/生产（服务账号 key 文件）
export GOOGLE_APPLICATION_CREDENTIALS="/path/to/service-account.json"
```

官方文档：[Application Default Credentials](https://cloud.google.com/docs/authentication/application-default-credentials)

### CLI 登录

最快的认证方式：

```bash
npx @earendil-works/pi-ai login              # 交互式 provider 选择
npx @earendil-works/pi-ai login anthropic    # 登录特定 provider
npx @earendil-works/pi-ai list               # 列出可用 provider
```

凭证保存到当前目录的 `auth.json`。

### 编程式 OAuth

内置的登录和刷新流程是私有的 provider 实现。使用 provider 自有的 `OAuthAuth`，它与 `CredentialStore` 组合，并通过 `Models` 获得锁定的自动刷新。`@earendil-works/pi-ai/oauth` 入口只保留 coding-agent 扩展 OAuth 兼容所需的类型声明。

Provider 说明：

**OpenAI Codex (legacy)**：被 OpenAI provider 上的 Sign in with ChatGPT 取代。需要 ChatGPT Plus 或 Pro 订阅。提供对带扩展上下文窗口和推理能力的 GPT-5.x Codex 模型的访问。当流选项中提供 `sessionId` 时，库自动处理基于会话的提示词缓存，除非 `cacheRetention` 是 `"none"`。你可以在流选项中设置 `transport` 为 `"sse"`、`"websocket"` 或 `"auto"` 来选择 Codex Responses 传输。使用 WebSocket 且带 `sessionId` 并启用缓存保留时，连接按会话复用，并在 5 分钟不活动后过期。完成时调用 `cleanupSessionResources(sessionId)`，以免池化连接让进程保持存活。

**Azure OpenAI (Responses)**：只使用 Responses API。设置 `AZURE_OPENAI_API_KEY` 和 `AZURE_OPENAI_BASE_URL` 或 `AZURE_OPENAI_RESOURCE_NAME` 之一。`AZURE_OPENAI_BASE_URL` 同时支持 `https://<resource>.openai.azure.com` 和 `https://<resource>.cognitiveservices.azure.com`；根端点自动规范化为 `.../openai/v1`。需要时用 `AZURE_OPENAI_API_VERSION`（默认 `v1`）覆盖 API 版本。部署名称默认当作模型 ID，用 `azureDeploymentName` 或 `AZURE_OPENAI_DEPLOYMENT_NAME_MAP`（以逗号分隔的 `model-id=deployment` 对，例如 `gpt-4o-mini=my-deployment,gpt-4o=prod`）覆盖。旧式的基于部署的 URL 有意不受支持。

**GitHub Copilot**：如果收到 "The requested model is not supported" 错误，请在 VS Code 中手动启用该模型：打开 Copilot Chat，点击模型选择器，选择该模型（警告图标），然后点击 "Enable"。

## 从旧的全局 API 迁移

旧版本暴露一个全局 API：通过全局注册表在 `model.api` 上分发的 `stream()`/`complete()`、同步的 `getModel()`/`getModels()`/`getProviders()` 目录读取、`registerApiProvider()`、`getEnvApiKey()` 和每个 API 的惰性流函数。那个面在 **compat 入口**上原样保留：

```typescript
// 之前
import { getModel, complete } from '@earendil-works/pi-ai';

// 之后（行为逐字相同，只改一个导入路径）
import { getModel, complete } from '@earendil-works/pi-ai/compat';
```

Compat 是根入口的严格超集，所以一个文件可以整体切换它的导入路径。它将在未来的 release 中移除；迁移到 `createModels()` + provider 工厂：

| 旧 | 新 |
|-----|-----|
| `getModel('openai', 'gpt-4o-mini')` | `models.getModel('openai', 'gpt-4o-mini')` 或 `providers/all` 的 `getBuiltinModel()` |
| `getModels('anthropic')` / `getProviders()` | `models.getModels('anthropic')` / `models.getProviders()` 或 `getBuiltin*` |
| `stream(model, ctx, opts)`（env key 注入） | `models.stream(model, ctx, opts)`（provider 认证解析） |
| `registerApiProvider({ api, stream, streamSimple })` | `createProvider({ id, auth, models, api })` + `models.setProvider()` |
| `getEnvApiKey('openai')` | `await models.getAuth(model.provider)` |
| `streamAnthropic(model, ctx, opts)` | `@earendil-works/pi-ai/api/anthropic-messages` 的 `stream`，或集合中的一个 provider |
| `registerFauxProvider()` | `fauxProvider()` + `models.setProvider()` |
| `getImageModel('openrouter', id)` / `generateImages(model, ctx, { apiKey })` | `models.getModelOfType('image', 'openrouter', id)` / `models.generateImages(model, ctx)` |

短暂存在过的独立 `ImagesModels`/`ImagesProvider` 集合（`createImagesModels()`、`createImagesProvider()`、`openrouterImagesProvider()`、`builtinImagesModels()`）已移除：图片模型现在住在常规 provider 上。把 `builtinImagesModels()` 替换为 `builtinModels()`，`imagesModels.getModel()` 替换为 `models.getModelOfType('image', ...)`，`createImagesProvider({ models, api })` 替换为 `createProvider({ models, images })`。旧的复数图片类型名已移除；使用 `ImageModel` 和 `ImageApi`，并给图片模型字面量加 `type: "image"`。

## 开发

### 添加新 Provider

添加新的 LLM provider 需要跨多个文件修改。分层布局：API 实现在 `src/api/`，provider 工厂在 `src/providers/`，稳定的生成目录包装器在 `src/providers/<id>.models.ts`，`src/models.generated.ts` 注册它们。这个清单涵盖所有必要步骤：

#### 1. 核心类型（`src/types.ts`）

- 如果是新的 API，把 API 标识符加到 `KnownApi`（例如 `"bedrock-converse-stream"`）
- 把 provider 名称加到 `KnownProvider`（例如 `"amazon-bedrock"`）
- 把选项类型加到 `ApiOptionsMap`

#### 2. API 实现（`src/api/<api-id>.ts`，仅新 API）

创建一个新的 API 实现文件（例如 `bedrock-converse-stream.ts`），精确导出 `stream` 和 `streamSimple`，加上：

- 一个扩展 `StreamOptions` 的选项接口（例如 `BedrockOptions`）
- 把 `TranscriptContext` 消息转换为 provider 格式的消息转换函数；用 `getInitialSystemMessage()`、`getCurrentTools()` 和 `resolveTranscript()` 从转写读取提示词和工具
- 如果 provider 支持工具，则做工具转换
- 发出标准化事件（`text`、`tool_call`、`thinking`、`usage`、`stop`）的响应解析

添加一个惰性包装器 `src/api/<api-id>.lazy.ts`（通过 `lazyApi()` 的 `<name>Api()`），让 provider 可以引用实现而不导入其 SDK。在 `src/index.ts` 中添加任何应继续从 `@earendil-works/pi-ai` 可用的根级 `export type` 重导出。

#### 3. 模型生成（`scripts/generate-models.ts`）

- 添加从 provider 来源（如 models.dev API）获取和解析模型的逻辑
- 把聊天/工具能力的 provider 数据映射到 `Model`，图片生成数据映射到 `ImageModel`，models.dev 的 `type: "decision"` 条目映射到 `ClassifierModel`；水合（hydration）按 API 分组被忽略的 `src/providers/data/<id>.json` 值，而稳定的 `src/providers/<id>.models.ts` 包装器直接从那些 JSON 键推导精确的模型/API 类型
- 保持模型 id 在每个 provider 和模型类型内唯一；当上游模型支持多个操作时发出单独条目
- 处理 provider 特定的怪癖（定价格式、能力标志、模型 ID 转换）

#### 4. Provider 工厂（`src/providers/<id>.ts`）

- `createProvider()` 接线目录 + 认证 + 惰性 API 包装器
- 认证：标准 key provider 用 `envApiKeyAuth`，环境认证（AWS profile、ADC）用自定义 `ApiKeyAuth`，存在 OAuth 流程时用 `lazyOAuth`
- 在 `src/providers/all.ts` 注册工厂
- 如果是新 API：在 `src/compat.ts` 的内置列表注册它，并在 `package.json` 添加包子路径导出

#### 5. 测试（`test/`）

创建或更新测试文件以覆盖新 provider：

- `stream.test.ts` - 基础流式和工具使用
- `tokens.test.ts` - token 用量报告
- `abort.test.ts` - 请求取消
- `empty.test.ts` - 空消息处理
- `context-overflow.test.ts` - 上下文限制错误
- `image-limits.test.ts` - 图片支持（如适用）
- `unicode-surrogate.test.ts` - Unicode 处理
- `tool-call-without-result.test.ts` - 孤儿工具调用
- `image-tool-result.test.ts` - 工具结果中的图片
- `total-tokens.test.ts` - token 计数准确性
- `cross-provider-handoff.test.ts` - 跨 provider 上下文回放
- `providers.test.ts` - provider 列表和认证解析

对于 `cross-provider-handoff.test.ts`，至少添加一个 provider/模型对。如果 provider 暴露多个模型家族（例如 GPT 和 Claude），每个家族至少添加一对。

对于非标准认证的 provider（AWS、Google Vertex），创建一个像 `bedrock-utils.ts` 的工具文件，带凭证检测辅助函数。

#### 6. Coding Agent 集成（`../coding-agent/`）

更新 `src/core/model-resolver.ts`：

- 在 `DEFAULT_MODELS` 中为该 provider 添加默认模型 ID

更新 `src/cli/args.ts`：

- 在帮助文本中添加环境变量文档

更新 `README.md`：

- 在 providers 一节添加该 provider 及设置说明

#### 7. 文档

更新 `packages/ai/README.md`：

- 加入 Supported Providers 表格
- 记录任何 provider 特定的选项或认证要求
- 在 Environment Variables 一节添加环境变量

#### 8. 变更日志

在 `packages/ai/CHANGELOG.md` 的 `## [Unreleased]` 下添加条目：

```markdown
### Added
- Added support for [Provider Name] provider ([#PR](link) by [@author](link))
```

## 许可证

MIT
