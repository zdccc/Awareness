# 在 DSH 中选择工作流编排器

## 建议先验证一个组合

画布选仓库已有的 **React Flow**。让它在单独的 DSH 插件中提供编排入口。执行端优先试用 **LangGraph.js**，把它封在另一个仅需 Host 的插件内。保留现有规则、能力目录、审批和查单契约。只让一种引擎拥有同一次运行的进度。

选型结果已落地。[运行指南](../workflow-runtime.md)列出正式插件、审批恢复和测试。管理面使用 React Flow，后端工作流与原风险处置图使用 LangGraph.js。下文记录选型过程，保留当时的验证范围。

## 为什么要把编辑和运行拆开

应用插件部署在服务器上，即使无人登录或管理面升级，它仍要能接收事件和继续原来的审批。编辑器可以单独停用。运行中的应用只依赖宿主、执行服务和发布清单列出的能力。

| 建议的 DSH 插件 | 装在哪里 | 负责什么 |
| --- | --- | --- |
| `@awareness/core` | 管理与运行环境 | 注册和校验能力，提供受控查询与授权入口 |
| `@awareness/workflow-studio` | 管理环境，Host 与 Web | 读取能力，绘制节点，检查连接，试跑，输出版本化 JSON |
| `@awareness/workflow-runtime` | 运行环境，Host | 将发布定义转成执行图，管理等待、恢复与进度，调用有权使用的能力 |
| `@awareness/app-*` | 运行环境 | 注册固定版本的应用、订阅、页面与工作流，依赖运行服务 |
| 数据源、处置和模型插件 | 按发布清单配置 | 交付事实、只读查询、执行已授权任务或判断明确指定的问题 |

DSH 的 Web 模块通过 [dsh.client](../../../deepseek-harness/packages/client/modules/README.zh.md) 加载。沿用[宿主提供的 React](../../../deepseek-harness/packages/client/ui-react/README.zh.md) 和 [UI slots](../../../deepseek-harness/packages/client/ui-slots/README.zh.md)。本次实验用独立面板验证，正式管理面可以声明一个子插槽容纳编辑器。宿主服务按 Cordis 依赖注入，卸载时释放自己的监听和资源。

DSH 的 [jobs](../../../deepseek-harness/packages/jobs/README.zh.md) 有会话归属，[schedule](../../../deepseek-harness/packages/schedule/README.zh.md) 将到期消息投递到会话。它们适合提供进度或提醒。业务工作流的运行编号、审批和外部回执仍需跨会话保存。

## 对比候选

| 候选 | 可直接复用的部分 | 对 Awareness 的影响 |
| --- | --- | --- |
| [React Flow](https://reactflow.dev/learn/customization/custom-nodes) | 自定义节点、端口、连线和[画布保存](https://reactflow.dev/examples/interaction/save-and-restore) | 已验证独立 DSH 客户端插件。参数表单、作用域和执行语义需要对接现有契约。[官方编辑器模板](https://reactflow.dev/ui/templates/workflow-editor)基于 Next.js，适合参考交互 |
| [FlowGram.AI](https://github.com/bytedance/flowgram.ai) | [节点注册](https://flowgram.ai/en/guide/free-layout/node.html)、表单、[变量](https://flowgram.ai/guide/variable/variable-output.html)和[图文档](https://flowgram.ai/en/guide/free-layout/load.html) | 如果复杂变量和嵌套表单占开发大头，值得用同一份样例再测。需要核对宿主 React、样式和卸载行为。官方将其[运行时](https://flowgram.ai/guide/runtime/introduction.html)定位为早期参考实现 |
| [LangGraph.js](https://docs.langchain.com/oss/javascript/langgraph/graph-api) | 普通函数节点、条件边、共享状态、[检查点](https://docs.langchain.com/oss/javascript/langgraph/persistence)和[中断恢复](https://docs.langchain.com/oss/javascript/langgraph/interrupts) | 可以让 DSH 保持模型和工具的控制权。要接入持久化存储、启动恢复、超时唤醒和授权。优先验证这一项 |
| [Mastra Workflows](https://mastra.ai/docs/workflows/control-flow) | TypeScript 分支、并行、[挂起恢复](https://mastra.ai/docs/workflows/suspend-and-resume)和[存储](https://mastra.ai/docs/storage) | 纯工作流也值得试用。当前偏好直接按图构建节点和边，避免引入另一套 Agent 管理接口 |
| [DBOS TypeScript](https://docs.dbos.dev/typescript/integrating-dbos) | 进程内持久工作流、[等待审批消息](https://docs.dbos.dev/typescript/tutorials/workflow-communication) | 需要 PostgreSQL，工作流要在 launch 前登记，SDK 与工作流代码有打包约束。可以预注册通用解释器，动态加载版本化应用数据 |
| [Temporal TypeScript](https://docs.temporal.io/develop/typescript) | 长时间运行、[信号与更新](https://docs.temporal.io/develop/typescript/workflows/message-passing)、故障恢复 | 需要 [Temporal Service](https://docs.temporal.io/production-deployment) 和 Worker。若已有服务或需多机接管，优先重评。把访问插件与模型的调用放在 Activity 中，避免[工作流重放](https://docs.temporal.io/develop/typescript/workflows/versioning)读取实时目录 |

## 应用和插件之间交换什么

以[版本复核](../examples/release-watch.json)为例，画布维护位置、缩放和分组，发布物只携带可执行定义。应用引用形如 `devops@1.0.0 / approved / devops.approved.v1`。继续用[能力清单](../examples/capabilities.json)生成节点选择器和参数表单。新增一个数据源或处置插件后，基础编辑器通过清单发现能力，不要求每个插件附带一套 React 组件。

1. 新事件由来源插件投递。按应用版本、工作流、来源、事件键和修订识别运行，同一次投递重试时沿用原运行编号。
2. 静态条件直接求值，命中强制复核或跳过时调用模型零次。只有明确的模型节点可调用 DSH 中配置的判断服务。将模型选择与理由保存成单独结果。
3. 审批节点只负责等待。LangGraph 恢复时会重新进入中断节点，不能把模型调用或建单放在同一个节点的等待之前。[参见官方中断语义](https://docs.langchain.com/oss/javascript/langgraph/interrupts)并将外部写入拆为后续节点。
4. 提交节点重新核对授权和依赖版本。写入前持久化意图与幂等键。回执不明确时先查原单。检查点本身无法保证外部系统只建一张单。
5. 停用编辑器不影响上述过程。停用依赖的处置插件时暂停相关步骤，等兼容版本返回。停用运行插件时停止接收新任务，恢复后按原应用版本继续，不能自动套用最新草稿。

现有[编排样例](../capability-routing.md)支持规则分支和参数映射，尚未定义任意有向图。第一阶段只开放可无损保存的节点。引入并行、汇合和跨步查询前，需明确节点编号、边、输出引用和失败语义，升级应用协议。不能将编辑器的图形 JSON 直接当成可执行程序。

## 实测结果与复现

环境为 WSL、Node 24.24.0、DSH 0.3.0-rc.4、React Flow 12.12.1。相邻 DSH 源码版本为 `9e7a0955`。

- [独立画布测试](../../tests/workflow-editor-probe.mjs)在临时 profile 中额外装载 `@awareness/editor-probe`。浏览器验证 5 个节点、6 条边、拖动、切回原管理页及再次进入画布，未捕获页面或控制台错误。[画布样例](../../tests/fixtures/workflow-editor-probe.jsx)使用固定布局和导出的 JSON，只验证独立挂载与交互。没有测试实时插件发现、完整图形编辑发布或插件热卸载。
- [独立应用测试](../../tests/native-profile.test.ts)在另一个没有管理面的 DSH profile 里加载已编译应用。静态分支调用模拟模型 0 次，语义分支调用 1 次，均保留审批要求。它使用现有原型规划器。
- 选型实验时 npm 下载超时。后续已安装并锁定 LangGraph.js，完成 [DSH 重启及独立运行验收](../../tests/graph-profile.mjs)。

在安装好项目依赖和 Playwright Chromium 后，从仓库根目录执行。若已有当前版本构建产物，可省略构建命令。

```bash
npm run build
node tests/workflow-editor-probe.mjs
node --import tsx --test tests/native-*.test.ts
```

### 执行引擎切换前的验收

同一份应用先只用 Mock 做对照。分别运行强制复核、跳过、模型选分支和失败转人工四种情况。进入待审批后终止 DSH，重新启动且不加载编辑器，再批准原申请。要求保留原模型结果、只收到一次模拟建单、重复批准不重复提交。最后在提交后丢失回执、撤回授权、替换插件版本和应用升级时逐项验证。全部通过后再考虑切换单个应用的唯一事件订阅。
