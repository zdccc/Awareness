# 契约 v1 · 研判与规则

[数据模型](../data-model.md) · [试评稿](../assessment.md) · FR-003、FR-004、FR-007、FR-011、FR-012、FR-016、FR-017

## 会话及成功条件

宿主将 attemptId、snapshotId、inputRev、epoch、权限范围、模式、截止时间绑定到一次会话。不得从模型提交参数接受主体、目标或权限。输入含变更摘要、上次可用判断、未结事项、已知证据、缺口、适用标签、规则版本、可选查询能力和允许建议的流程。

1. 预留独立 sessionId，指定受限预设创建会话。核对返回 ID，resolveAgent 有错误时显式失败。与上游类型对齐的消息只携带当前授权内容。
2. 调用 followup，随即捕获 whenIdle，检查 sessions.flush 的布尔结果。flush 失败或会话异常先查询业务提交状态；若已提交则按已提交结果恢复。空闲但无有效提交记为 incomplete。
3. 工具仅开放 list_evidence、read_evidence、query_context 和 submit_assessment。读取前检查实时权限、来源和预算。过期会话立即停止，禁止把旧消息自动带入新会话。
4. 一个 attemptId 最多接受一份有效提交。相同摘要重传返回原回执，不同摘要返回 conflict。格式、引用、版本、授权、租约检查均通过后才发布。过时返回 stale，只读模式返回 shadow。故障恢复以业务记录为准。

## 规则选择

领域规则版本固定 ruleId、version、allTags、anyTags、excludeTags、facts、guidance 和 effect。空的 allTags 与 anyTags 均不限制，排除条件优先。先匹配稳定的 tagId，再对已登记的事实做有限比较或集合判断，多个事实条件同时成立才命中。禁止执行任意文本表达式。未知条件记录缺口，不能当作满足。没有标签时仍应用无标签要求的通用规则。

例如 `priority-review@2` 要求 `key-business` 且当前核心变更缺适用报告，建议优先复核。模型解释影响，不能单凭标签提高严重程度。多条规则的相同建议合并，取最紧急适用优先级。相互矛盾的强制要求保留双方依据并转人工。仅期限变化时沿用原等级，重算优先级。

## 提交示例

~~~json
{
  "level": "high",
  "confirmation": "provisional",
  "evidenceState": "missing",
  "priority": "P1",
  "change": "主要交付新增合作方使用场景，旧报告只覆盖内部使用。",
  "claims": [
    {"text": "变更涉及主营交付", "supports": ["REQ-8@1", "W-7@2"], "against": []},
    {"text": "现有复核范围有限", "supports": ["REP-4@3"], "against": []}
  ],
  "gaps": ["补充覆盖合作方流程的复核记录"],
  "rules": [{"ref": "priority-review@2", "effect": "优先核对适用范围"}],
  "recommendations": [{"purpose": "review", "issueRef": "P-18"}]
}
~~~

- 等级由领域配置定义，首版为 critical、high、medium、low 或 null。null 对应待判定。证据状态为 sufficient、missing、conflict；优先级为 P1、P2、P3。处理进度来自流程。模型只能提交 provisional 或未定的 pending，已确认由有权人员单独签署。已知新变更可暂定，须有变更、业务依据和缺口。关键材料不足不能默认低。
- 每个影响等级的判断必须引用当前可读且确实检索过的证据版本，原文定位由证据目录提供。按 originId 去重。存在反证须说明适用性，跨版本问题单不能消除当前事项。校验器能查出处、范围和结构，语义是否成立由回放与人工评审另验。
- 允许无建议。建议目的只取注册目录，issueRef 须属于当前方案。无稳定事项标识时进入人工关联，禁止自动建重复事项。业务决定和建议由执行方再验权。正式模式仅表示该结果可发布至看板，其确认状态仍可为暂定。首期自动执行仅限已授权的本地复核，外部写入保持关闭。
- 初始测试预算每次最多 6 次取证、120 秒、每方案 1 个有效正式尝试。超过预算停止，保留缺口和上一可信结论；临时失败最多重试 2 次，仍失败转人工。记录模型版本、提示版本、耗时、用量和可见证据。试评与正式队列、结果均分离。
