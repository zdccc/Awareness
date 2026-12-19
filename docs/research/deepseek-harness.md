# Awareness 如何接入 DeepSeek Harness

研究基线为 [master 上的 9e7a0955](https://github.com/deepseek-ai/deepseek-harness/commit/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b)，2026-12-17，根包 0.3.0-rc.4。下文源码链接固定在此提交。本文是设计提案和离线实验记录。产品约束为领域由插件定义、服务器常驻、授权内自治、TypeScript 与可视化编排共存。

## 落地状态

当前启动入口为 [Awareness 独立 profile](../../profiles/awareness/cordis.patch.yml)。为保留现有工作台并限制模型能调用的能力，首版按需装配官方 Agent Loop、Agent、Tools、Session 及 SQLite 插件，使用 `ctx.agents.create` 创建每次研判的短会话。以下从 Web profile 派生和复用会话控制器的方案保留作早期研究记录。实际操作见 [运行与验证](../../README.md)。

## 1. 先做单机，一个宿主，两条处理路径

在独立的 awareness profile 中组合 Host 插件。首版从 Web profile 派生，保留 Session Controller 和 Agent Loop，服务由 systemd 管理，管理界面只对受控网络开放。运行时不依赖浏览器保持连接，必须以关闭所有浏览器后的实测为验收条件。初始化与正常启动分开，常规重启不要带会覆盖配置的 --from-default-profile。暂不 fork 上游。

~~~text
数据源插件 → 事务写入事件与待处理项 → 按实体分组、去重、聚合
                                   ├─ 已授权确定性规则 → 工作流
                                   └─ 需要判断 → 感知插件 → DSH Agent → 提交决策工具
                                                        ↓
工作流定义版本 → 服务端授权 → 持久化运行与步骤 → 动作插件 → 回执与态势更新
~~~

例如连续三次设备读数超限，同一设备生成一个异常实例。规则可立即写入本地记录，Agent 结合历史决定是否再启动复核流程。恢复正常时关闭该实例。切换为订单延迟领域时，替换事件结构、关联规则、Agent 预设和动作，平台不认识设备或订单。执行回执带因果链，默认不再触发原流程。

## 2. 源码给出的边界

| 依据 | 对实现的影响 |
|---|---|
| [启动器](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/apps/cli/src/profile-boot.ts#L316) 和 [profile 命令](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/apps/cli/README.md) | SIGTERM 有正常退出路径。插件停止接收输入、限时排空、释放租约，异常退出由恢复扫描兜底。 |
| [Cordis 事件分发](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/vendor/cordis/src/events.ts#L224) | parallel 等待当前监听器，serial 取首个有效结果。没有订阅者也可正常返回。事件只作唤醒提示，命令要求匹配回执。 |
| [Source 示例](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/schedule/README.md#L190) 和 [输入格式](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/schedule/src/source-types.ts) | 本地 ctx.schedule.submit(id, { text }) 投递给已存在且活跃的定时任务。上游 Source 是接收回调的普通类，原始观察状态由生产者负责。只传批次 ID 和有界摘要。 |
| [投递测试](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/schedule/tests/source-delivery.spec.ts#L123) 和 [配置](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/schedule/README.md#L59) | 同一任务的手工、定时和来源投递共享间隔，至少 60 秒。复用 Session 还受执行槽限制。new 每次新建，会重叠运行。来源投递保留原有定时计划。只在确实需要定期巡检且允许合并时使用。 |
| [解析 Agent](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/schedule/src/index.ts#L332)、[创建 Session](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/schedule/src/runtime.ts#L503)、[投递和恢复](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/schedule/src/runtime.ts#L354) | 低延迟或纯事件触发走自有队列，在适配插件内创建或解析 Session，检查 resolveAgent 的错误分支，followup 后立即捕获 whenIdle，再 await sessions.flush 并检查布尔值。空闲、落盘、业务完成分别跟踪。 |
| [SDK](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/sdk/README.md)、[SDK 调度接入](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/sdk/server/src/server.ts#L203) | 若需进程隔离，可让独立 worker 通过 SDK 驱动 dsh 子进程。stdio 生命周期、断线和恢复由父进程管理。首版不同时维护两条宿主集成。 |
| [Jobs](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/jobs/README.md) | jobs-local 为进程内存储，不能承担可恢复的业务步骤账本。 |
| [工具注册](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/tool-schedule/src/index.ts#L372)、[最终限制](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/core/tools/src/index.ts#L583)、[安全说明](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/SAFETY.md) | 工具管道可追加拒绝规则。同进程插件可直接访问宿主资源，只加载受信代码。 |
| [React 客户端扩展](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/client/ui-agent-preset/src/client/index.ts#L233) | 可注册 UI 插槽。已有示例能证明插槽扩展，完整画布的导航和空间需要单独验证。 |

## 3. 最小插件契约

以下为拟建的 Awareness 接口，独立于上游 API。TypeScript 类型之外，注册时提供运行时输入输出 schema、版本和声明的权限。平台唯一入口校验配置与依赖，标识冲突拒绝启动。

~~~ts
type Observation = {
  sourceInstance: string
  externalId: string
  type: string
  schemaVersion: number
  subject: string
  occurredAt: string
  payload: unknown
}
type Decision =
  | { kind: 'ignore' | 'review'; reason: string }
  | { kind: 'run'; workflow: string; input: unknown; reason: string }

interface Source {
  start(emit: (event: Observation) => Promise<void>, signal: AbortSignal): Promise<void>
}
interface Perception {
  analyze(batchId: string, signal: AbortSignal): Promise<Decision>
}
interface Step<I, O> {
  run(input: I, context: { effectKey: string; signal: AbortSignal }): Promise<O>
}
~~~

- Source 的 emit 只在入库事务提交后确认。批次和原始证据独立保存。源游标与事件尽可能同事务推进，外部 ACK 在提交之后。
- Perception 是配置和驱动 DSH 的插件。每批生成 analysisId，先写入关联的 Session ID，再投递。只开放按范围读取证据和 submit_decision 等工具。调用者身份、批次、授权范围由服务端绑定，工具入参不接受身份覆盖。工具提交校验后的 Decision 并持久化，同一 analysisId 只接受一次有效决定。analyze 等待该记录或超时。模型空闲但未提交时重试或转人工。重启从记录恢复，无需依赖内存 Promise。
- 工作流插件注册可复用 Step 和命名流程。业务动作是叶节点。工具不直接获得任意 HTTP、Shell、文件或发布插件的能力。外部文本只作为数据，模型选择范围限于服务端提供的工作流清单。

## 4. TypeScript 和画布共用一个执行器

任意 TypeScript 控制流难以无损转换为图。首版约定两种编写方式都生成同一种带版本的 JSON 图。复杂代码保留在节点实现内，画布展示其参数、端口和说明。一个纯代码工作流可包装成单节点，内部逻辑不承诺可视化编辑。

~~~json
{
  "id": "review",
  "version": 1,
  "start": "check",
  "nodes": [
    {"id": "check", "uses": "demo.classify@1"},
    {"id": "record", "uses": "core.record@1"},
    {"id": "manual", "uses": "core.review@1"}
  ],
  "edges": [
    {"from": "check", "port": "normal", "to": "record"},
    {"from": "check", "port": "uncertain", "to": "manual"}
  ]
}
~~~

节点目录由 TypeScript 插件提供，包含参数 schema、输出端口、超时、重试和副作用说明。使用 React Flow 作为待验证的画布候选。布局另存，拖动节点不影响执行。发布端校验起点、端口、可达性、无环、节点版本、权限和输入映射。首版只支持串行、分支、等待审批和终止。审批落库后释放执行槽，恢复时重验权限。发布后冻结图和插件版本，在途实例继续原版本，缺版本则暂停。禁止画布直接上传或求值任意代码。

## 5. 持续运行与授权

单机原型可用 SQLite，服务器首选 PostgreSQL，暂不引入独立消息中间件。

| 业务记录 | 关键约束与恢复 |
|---|---|
| events / pending | 唯一键 (sourceInstance, externalId)。同键异内容保留冲突告警。事务写入后发唤醒信号，启动和定时扫描兜底。 |
| analyses | 按实体分区，单分区有序，全局限制并发与模型预算。忙时保留待处理项，带退避重试。任务失效暂停并告警，过大输入精简后重投。 |
| decisions / runs | 决策与运行创建同事务，按决策和流程版本去重。拒绝、忽略、人工复核也落状态。 |
| steps / receipts | 短租约和递增持有者版本阻止过期 worker 回写。effectKey 由运行 ID、节点 ID 和逻辑调用序号确定，重试不变。外部系统不支持幂等且结果未知时先对账或人工复核。 |
| audit | 关联原事件、模型决策、策略版本、执行身份、资源、参数摘要和回执，敏感数据脱敏。 |

默认拒绝。策略按身份、工作流版本、动作、资源范围、频率和有效期判断。发布时校验权限上限，每个动作执行前按最新策略再次校验，撤权后停止未执行步骤。审批绑定具体参数摘要和时效。工具 guard 与执行器都检查，覆盖非模型调用。凭据只交给授权的动作执行方。非受信插件独立受限进程运行。

运维至少观察最老待处理项年龄、积压量、Agent 超时率、决策缺失率、失败步骤、重复抑制次数、模型费用和数据源最后成功时间。数据库不可写时停止确认输入。配置自动拉起、备份恢复演练和告警，避免把进程存活等同于业务健康。

## 6. 实验与下一步验收

[离线探针](./cordis-probe.mjs) 从相邻 checkout 直接加载 vendored Cordis 和 Cosmokit，使用 Node 24.22.1 的类型转换和临时 SQLite。仅用于研究，正式构建遵循 [根包](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/package.json) 的 Node ^24.22.3 或 >=26.13.1 及 pnpm 11.28.5。

~~~sh
cd /home/teamwork/Awareness
node --experimental-transform-types docs/research/cordis-probe.mjs
~~~

已通过：两次投递 A 只留一条本地记录，卸载模拟消费者后 B 留在库中，重建 Context 并重新打开数据库，工作流缺失时保持待处理，恢复后回放 A 和 B 各有一条记录。通过手工重置 A 的完成标志模拟写入后未确认。未启动完整 Harness、未请求模型、未模拟操作系统强杀。没有验证远端副作用恰好一次。

下一轮按风险顺序验证：

1. 在受支持的 Node 上构建固定版本并创建专用 profile。用假模型跑真实 Session 和工具回路，关闭浏览器后仍能处理两批间隔小于 60 秒的独立输入。对照 Schedule 路径验证忙时保留与合并。
2. 在入库后、投递后、动作返回前分别强杀并恢复，核对无丢失、无重复本地效果、未知外部结果转复核。验证权限撤销、伪造指令、缺少回执和工作流卸载。
3. 用相同样例分别由 TypeScript 和画布发布图，比较规范化图和执行记录。升级节点时在途实例保持旧版本。
4. 再接真实模型与第一个领域，测量延迟、成本、吞吐和长时间积压趋势。未完成前不宣称已满足生产常驻要求。
