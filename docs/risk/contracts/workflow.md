# 契约 v1 · TypeScript 工作流与效果回执

[数据模型](../data-model.md) · FR-004、FR-005、FR-006、FR-008、FR-013

## 发布格式

TypeScript 插件提供节点实现、节点描述和流程定义。宿主把声明校验成规范图，运行时只按已发布版本执行。节点描述必须有 type、version、参数 Schema、输入输出端口和数据类型、权限、超时、重试策略、效果类别。复杂代码封装在一个节点中，画布仅需理解描述。示例是序列化数据。

~~~json
{
  "schemaVersion": 1,
  "workflowId": "local-review",
  "version": 1,
  "entry": "check",
  "nodes": [
    {"id": "check", "uses": "review.eligibility@1", "params": {}},
    {"id": "record", "uses": "review.upsert@1", "params": {"purpose": "review"}},
    {"id": "end", "uses": "core.end@1", "params": {}}
  ],
  "edges": [
    {"from": "check", "out": "eligible", "to": "record", "in": "request"},
    {"from": "check", "out": "skip", "to": "end", "in": "result"},
    {"from": "record", "out": "saved", "to": "end", "in": "result"}
  ]
}
~~~

每个输入端口的类型必须与相连输出兼容。v1 只运行单条分支路径，允许互斥分支汇合。起点唯一、节点可达、无环、每个必需输出连接唯一、所有叶节点显式终止、参数合法且权限不超出发布者允许范围。拒绝重复 ID、悬空端口和缺版本。按稳定标识排序节点与连接、规范化参数键顺序后生成摘要，布局单独保存。相同版本不可覆盖。在途运行固定原摘要与节点版本。

## 调用与恢复

工作流的节点可以引用 [Process 插件操作](../../dsh-plugin-contracts.md#4-process-提供可追踪的处置操作)。插件提供提交与回执，运行时负责授权、编排、重启恢复和审计。

- 意图由平台把研判建议映射到启用的流程版本，输入包含 decisionKey、评估修订、方案、业务事项、轮次、目的、有限参数和 traceId。首期支持本地复核与补资料记录、依据既有报告生成的测试关注项和审计立项建议。真实外部写入关闭。
- 执行器核实授权、当前性和参数再分派。节点读取受限输入，返回 outputPort、resultRef、effectKey 和 status。跳过要记理由。缺版本 blocked，已过时 superseded，撤权 denied，超时且结果未知 reconcile。只有必要动作有成功回执才能标记成功。
- 同一方案、同一事项轮次和目的只有一个本地跟进事项。新报告补充依据，不重复建单。每次重试复用由 runId、nodeId、invocation 确定的效果键。一次本地事务提交业务效果、回执和步骤状态。重启从未完成步骤继续，已成功的步骤不重做。
- 回执关联 causationId。仅进度变化只更新看板。新的复核证据走正常来源接入，继承关联标识，同一事实不得自己循环生成处理。人工办结与风险消除分开。
- 试评和历史回放默认禁止创建意图。隔离的集成测试可用合成数据、测试授权和专用库执行本地节点，未知外部结果通过模拟节点验证。
