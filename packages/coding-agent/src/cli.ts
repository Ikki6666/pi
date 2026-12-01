#!/usr/bin/env node
/**
 * CLI 可执行入口（bin 脚本）。
 *
 * 该文件是 `pi` 命令的启动点（package.json 的 bin 字段指向此文件），
 * 职责非常薄：先完成运行环境初始化，再把控制权移交给 main()。
 */
import { setupCli } from "./cli/setup.ts";
import { main } from "./main.ts";

// 环境初始化：设置进程标题为 "pi"、注入 PI_CODING_AGENT / AI_AGENT 环境变量、
// 屏蔽 process.emitWarning，并在 provider SDK 发起请求前配置好 undici HTTP dispatcher。
setupCli();

// 解析并执行用户命令。process.argv 的前两项分别是 node 可执行文件路径和本脚本路径，
// slice(2) 之后剩下的才是用户实际传入的 CLI 参数（如 -p、--mode 等）。
main(process.argv.slice(2));
