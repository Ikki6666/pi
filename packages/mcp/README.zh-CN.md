[English](./README.md) | 简体中文

# @earendil-works/pi-mcp

一个小型、独立的 Model Context Protocol 客户端。它不依赖官方 MCP SDK，也不依赖其他 pi 包。

该包提供传输中立的客户端核心、stdio 与 Streamable HTTP 两种传输层，以及一个内存测试传输层。

## 用法

```typescript
import { McpClient, StdioTransport } from "@earendil-works/pi-mcp";

const transport = new StdioTransport({
	command: "npx",
	args: ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"],
});
const client = new McpClient({
	name: "my-client",
	version: "1.0.0",
	roots: [{ uri: "file:///workspace", name: "workspace" }],
});

await client.connect(transport);
const tools = await client.listTools();
const result = await client.callTool("search", { query: "MCP" });
await client.close();
```

连接远程服务器时，使用 `new StreamableHttpTransport({ url, headers })`。可以注入 fetch 以实现代理或自定义网络。

### 供 LLM 使用的工具

`toLlmContent(result)` 将 `CallToolResult` 转换为模型可用的文本与图片内容，形状为 `@earendil-works/pi-ai` 的 `TextContent` 和 `ImageContent`。文本和图片直接透传，内嵌的文本和图片资源会被解包，音频、资源链接和二进制资源则变成简短的文本占位符。没有内容块但带 `structuredContent` 的结果会转换为其 JSON。

将 MCP 工具包装为 `pi-agent-core` 的 `AgentTool`：

```typescript
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { toLlmContent } from "@earendil-works/pi-mcp";
import { Type } from "typebox";

const tools: AgentTool[] = (await client.listTools()).map((tool) => ({
	// Provider 最多允许 64 个字符的 [A-Za-z0-9_-]。
	name: `mcp_${tool.name}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64),
	label: tool.title ?? tool.name,
	description: tool.description ?? tool.name,
	// Provider 要求 object schema，部分 provider 会拒绝没有 `properties` 的 schema。
	parameters: Type.Unsafe({ ...tool.inputSchema, type: "object", properties: tool.inputSchema.properties ?? {} }),
	execute: async (_toolCallId, params, signal) => {
		const result = await client.callTool(tool.name, params as Record<string, unknown>, { signal });
		// MCP 在结果中报告工具失败，而不是作为协议错误。
		return { content: toLlmContent(result), details: undefined, isError: result.isError === true };
	},
}));
```

[mcp-codemode 示例](https://github.com/earendil-works/pi/tree/main/packages/agent/examples/mcp-codemode)还会转发进度、透传 `structuredContent`，并让 `@earendil-works/pi-codemode` 脚本调用这些工具。

### OAuth

`@earendil-works/pi-mcp/oauth` 提供了 MCP OAuth 客户端子集，不依赖官方 SDK：

```typescript
import { McpClient, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import {
	adaptOAuthProvider,
	authorizeMcp,
	McpOAuthAuthorizationRequiredError,
	McpOAuthProvider,
	OAuthCallbackServer,
} from "@earendil-works/pi-mcp/oauth";

const serverUrl = "https://mcp.example.com/mcp";
const callback = await OAuthCallbackServer.listen();
let authorizationUrl: URL | undefined;
const oauth = new McpOAuthProvider({
	serverUrl,
	redirectUrl: callback.redirectUrl,
	clientMetadata: { client_name: "My MCP client" },
	onRedirect: (url) => {
		authorizationUrl = url;
	},
});

const connect = () => {
	const client = new McpClient({ name: "my-client", version: "1.0.0" });
	return {
		client,
		connected: client.connect(
			new StreamableHttpTransport({ url: serverUrl, authProvider: adaptOAuthProvider(oauth) }),
		),
	};
};

const first = connect();
try {
	await first.connected;
} catch (error) {
	if (!(error instanceof McpOAuthAuthorizationRequiredError)) throw error;
	const state = await oauth.state();
	const result = callback.waitForCallback(state);
	// 在这里用用户的浏览器打开 authorizationUrl。
	const { code } = await result;
	await authorizeMcp(oauth, { serverUrl, authorizationCode: code });
}

const { client, connected } = connect();
await connected;
```

把 `McpOAuthStateStore` 注入 `McpOAuthProvider` 即可获得持久化凭证。该包不会打开浏览器，也不会决定凭证存放在哪里。

OAuth 实现改编自 MIT 许可的 Model Context Protocol TypeScript SDK v1.29.0，其许可证包含在 `LICENSES/` 目录下。

MCP 传输层负责帧协议与 I/O，它把一条条 JSON-RPC 消息投递给 `McpClient`；客户端负责请求关联、初始化、超时、取消、服务器请求以及协议级辅助函数。

## 支持的协议范围

- MCP 协议版本 `2025-11-25`，同时接受协商 `2025-06-18`、`2025-03-26` 或 `2024-11-05` 的服务器
- 初始化与 `notifications/initialized`
- ping
- 分页的 `tools/list`
- `tools/call`，包括结构化内容
- 进度通知与超时续期
- 请求取消
- Streamable HTTP 会话、带重连的服务器到客户端 GET 流，以及用 `Last-Event-ID` 恢复中断的响应流
- 按规范关闭 stdio（先关 stdin，然后 SIGTERM，最后 SIGKILL），作用于服务器的整个进程组
- 服务器的 `ping` 与 `roots/list` 请求
- 通过通用通知 API 处理日志和工具列表变更通知
- OAuth 受保护资源与授权服务器发现
- PKCE 授权码流程、动态客户端注册、令牌刷新（并发 401 共享一次刷新），以及针对 `insufficient_scope` 的提权授权

批处理 JSON-RPC 消息、旧式 HTTP+SSE、sampling 和 tasks 不在初始核心范围内。

## 测试

`@earendil-works/pi-mcp/testing` 导出 `createInMemoryTransportPair()`，用于客户端和适配器测试。
