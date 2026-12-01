[English](./README.md) | 简体中文

# Pi evals

Pi 编码 agent 的行为评估（evals），基于 `vitest-evals` 构建。

## 文件约定

评估定义平铺在 `evals/` 下：

- `*.docs.eval.ts` 是文档提升（documentation-lift）评估。`eval:docs` 会在隔离的 `without_docs` 和 `with_docs` 容器中运行每个用例，并报告提升幅度。
- 其他 `*.eval.ts` 文件是宿主（host）评估。`eval:host` 在本机用 Vitest 运行它们。它们是普通的 vitest-evals 套件，不是成对比较。

运行器代码位于 `src/`：

- `cli.ts` 编排一次比较
- `docker.ts` 构建两个镜像、发现用例，并运行一个隔离的分组（arm）
- `plan.ts` 把用例展开为 `(case, variant, repetition)` 任务
- `report.ts` 读取 Vitest JSON、配对分组并计算提升
- `harness.ts` 是 vitest-evals 适配器

评估套件及其 fixture 位于 `evals/` 下。镜像构建文件位于 `docker/`。

## 运行评估

宿主评估（smoke、文档审计）和文档提升评估需要 `PI_PROVIDER` 和 `PI_MODEL`。

```bash
PI_PROVIDER=openai-codex PI_MODEL=gpt-5.6-sol npm run eval -w packages/evals
```

这会先运行宿主评估，然后运行文档比较。`--` 之后的额外 CLI 参数仅传给 `eval:docs`。

仅运行宿主评估：

```bash
PI_PROVIDER=openai-codex PI_MODEL=gpt-5.6-sol npm run eval:host -w packages/evals
```

运行单个宿主套件：

```bash
PI_PROVIDER=openai-codex PI_MODEL=gpt-5.6-sol \
  npm run eval:host -w packages/evals -- evals/documentation-audit.eval.ts
```

## 运行文档比较

在仓库根目录：

```bash
npm run eval:docs -w packages/evals -- \
  --provider openai-codex \
  --model gpt-5.6-sol
```

`PI_PROVIDER` 和 `PI_MODEL` 提供相同的默认值，两个值都是必填的。

默认每个变体运行一次。测量稳定性时请显式增加重复次数：

```bash
npm run eval:docs -w packages/evals -- \
  evals/extensions.docs.eval.ts \
  --runs-per-variant 5
```

`PI_EVAL_RUNS_PER_VARIANT=5` 是等价写法。Vitest 过滤器在发现阶段生效：

```bash
npm run eval:docs -w packages/evals -- -t "adds the model"
```

运行器流程：

1. 为 Docker 构建临时挂载仓库，用仓库的消费者安装机制打包当前 workspace 包，然后从暂存的运行时创建独立的 `without_docs` 和 `with_docs` 镜像。
2. 在两个镜像中发现所选用例，并要求分组完全一致。
3. 在执行前规划好每个 `(case, variant, model, runNumber)` 分组。
4. 在全新容器中运行每个分组。失败或缺失的分组会被记录，规划的分组继续推进。
5. 存在报告时，通过 `@vitest-evals/core/node` 读取原生 Vitest JSON。
6. 精确配对分组并写出比较报告。被阻塞的配对会扣留头条提升数字；进程以非零码退出。

重复顺序按运行编号交替排列，以减少顺序偏差。

## 文档变体

`without_docs` 会省略 coding-agent 的 `README.md`、`CHANGELOG.md`、`docs/` 和 `examples/`，然后从默认系统提示词中移除 Pi 文档路由部分。

`with_docs` 包含这些文件并使用未修改的默认提示词。

两个变体安装相同的本地 workspace tarball。现有的 npm overrides 确保 coding-agent 内部的 Pi 依赖同样来自当前仓库而不是 registry。内部依赖包中的文档和源码文件会被对称移除，以免它们成为替代指令来源。启动时会校验镜像白名单，并验证安装的 coding-agent 包从 `dist/` 解析。评估定义、评估辅助函数、fixture 和 Vitest 配置都是 root 所有，且在 harness 永久降权到非特权 UID 之后不可读。每次运行都会获得新的 home、agent 目录、workspace、会话目录和容器文件系统。

文档评估默认只允许 `read`、`write`、`edit`、`grep`、`find` 和 `ls`。它们不暴露 shell 或 web-search 工具。但 provider 流量仍然需要容器网络访问，因此仅凭 Docker 无法证明 agent 写下的任意代码从不使用网络。

## 结果

每次调用都会创建一个被忽略的 `.eval/<timestamp>_<id>/` 目录，包含：

- `protocol.json`：模型、镜像 ID、用例、任务和协议摘要。
- `expected-runs.json`：完整的规划分组。
- `observations.jsonl`：规范化结果与遥测。
- `tasks/*/vitest.json`：每个隔离分组的原生 JSON。
- `<variant>/sessions/*/session.jsonl`：原生 Pi 会话。
- `report.json` 和 `report.txt`：成对比较结果。

只有当两个分组各自产生恰好一个分数时，该配对才计入通过率提升。缺失、重复、跳过、待定、未评分或出错的分组都会阻塞该配对。如果某个评估集合中任何配对被阻塞，头条通过率将被扣留。缺失的遥测保持不可用状态，而不是按零处理。

报告会标记无提升、负向增量、饱和的对照组或实验组，以及观察到的抖动（flakiness）。单次重复无法确立稳定性。

产物可能包含提示词、响应、生成的代码和工具输出。

## 编写评估

每个用例使用一个普通 `describeEval(...)` 套件和一次显式 `run(...)` 调用：

```ts
import { describeEval, StructuredOutputJudge } from "vitest-evals";
import { createPiDocumentationEvalHarness } from "../src/harness.ts";

const harness = createPiDocumentationEvalHarness();
const judge = StructuredOutputJudge({ expected: { ok: true }, match: "strict", allowExtras: false });

describeEval("Target workflow", { harness, judges: [judge], judgeThreshold: null }, (it) => {
  it("completes the task", async ({ run }) => {
    await run("Complete the target task.");
  });
});
```

外层运行器负责变体、重复、隔离、身份、持久化和报告。评估文件应只包含场景设置、模型任务和确定性评分。

比较性评分请使用 `judgeThreshold: null`。低分是数据，不是基础设施故障。Vitest 断言只用于套件不变量被破坏的情况。
