/**
 * CLI 运行环境初始化。
 *
 * 在进入 main() 之前完成进程级的准备工作：设置进程标题、注入环境标识、
 * 屏蔽进程警告，并预先配置全局 HTTP dispatcher。由 cli.ts（bin 入口）调用。
 */
import { APP_NAME } from "../config.ts";
import { configureHttpDispatcher } from "../core/http-dispatcher.ts";

export function setupCli(): void {
	// 在 ps / top 等工具中把进程名显示为 "pi"（而不是 "node"）。
	process.title = APP_NAME;
	// 注入环境标识，供自身代码、子进程及外部工具检测“当前运行在 pi 中”。
	process.env.PI_CODING_AGENT = "true";
	process.env.AI_AGENT = "pi";
	// 屏蔽所有 Node 进程警告（如 deprecated API 提示），避免干扰 TUI 界面输出。
	process.emitWarning = (() => {}) as typeof process.emitWarning;

	// 在 provider SDK 发起任何请求之前先配置好 undici 全局 dispatcher
	// （默认请求走 EnvHttpProxyAgent，含空闲超时、代理等）；具体设置会在
	// SettingsManager 加载完全局/项目配置后应用。
	configureHttpDispatcher();
}
