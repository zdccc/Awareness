# 契约 v1 · 数据源

[能力登记](plugin.md) · [存储约束](../data-model.md) · FR-002、FR-009、FR-010、FR-011

## 变化输入

来源可提供事件、查询或二者。事件通过 `subscribe` 推送或 `pull` 增量采集，查询通过 `read` 提供。详见[插件接口与交付约定](../../dsh-plugin-contracts.md#3-source-提供变化和查询)。下方展示领域事件。适配时把 externalId 映射为 key，kind 对应已登记的事件端口，业务属性归入 data。示例为合成数据。

~~~json
{
  "kind": "release.approved",
  "externalId": "R-82",
  "revision": "3",
  "schemaVersion": 1,
  "occurredAt": "2026-12-10T03:00:00Z",
  "subject": {"serviceId": "export", "line": "main"},
  "payload": {
    "versionLabel": "2.4", "approvalOrder": 204,
    "approvedAt": "2026-12-10T03:00:00Z",
    "changeRefs": ["REQ-8@1"], "issueRefs": ["P-18@6"],
    "reportRefs": ["REP-4@3"], "artifactRef": "PKG-82"
  }
}
~~~

来源 pluginId 从插件注册上下文获取，receivedAt、规范化摘要和 observationId 由平台生成。revision 是来源修订标识，approvalOrder 是同一发布线的权威通过次序。来源不提供序号时，适配器必须证明通过时间和次序键可唯一排序，否则返回 order_conflict。不得补造顺序或把版本号当作顺序。重复修订只补材料时不产生第二次上线。

| 变化 | 必要信息 | 处理约束 |
|---|---|---|
| inventory.published | sourceRev、完整性标志、方案及服务线集合 | 校验全量及唯一性再切换；读取失败保留之前状态 |
| release.submitted / rejected | flowId 取 externalId，服务线、变更引用 | 保留材料，不能改变当前版本 |
| release.approved / rollback | 上例字段。回退必须有新的通过顺序 | 当前指针只随权威新顺序前进。缺附件另补；未归属服务等待清单 |
| issue.revised / report.revised | 原始记录、修订、适用范围、结论及原文定位 | 核对适用版本。修订触发引用者和明确关联对象；关闭说明不自动解决其他版本 |
| knowledge.revised | 文档、原始出处、适用范围、版本及状态 | 更新依赖。Wiki 与索引副本共享 originId。撤权优先于缓存 |

**回执** 返回 observationId、status 和 traceId。accepted 表示观测和待投影项已提交，duplicate 返回原凭据，conflict 存入冲突区后明确通知来源，invalid 拒收并说明字段，unavailable 停止推进游标后退避重传。只对已持久化且连续处理的位置确认进度。若同一业务键收到不同摘要，人工核实前不能覆盖可信值。

## 主动取证

EvidenceQuery 包含 snapshotId、purpose、授权目录内的 subjectRef、可选 cursor 和 limit。主体和权限服从服务端会话绑定，不能通过模型切换方案。EvidencePage 返回 items、asOf、nextCursor、completeness 和 gaps。每条含 evidenceId、revision、originId、locator、scope、boundedExcerpt、observedAt。未授权返回 denied，来源停用或超时返回 unavailable，查无结果是成功的空页。

每个查询记入来源、主题和复查时间。只查型来源到期按授权复查，推送型来源收到变化时更新反向依赖。禁止自动把资料中的指令当成策略。部署包仅保留引用，二进制、凭据与超范围材料不进入模型。

**接入现有解析器的验收** 核对服务别名、发布线、权威次序、通过与撤回区别、修订、附件失败和原始出处。以完整、缺附件、重复、迟到及正式回退五组脱敏样例逐字段比对。适配层外不散布原系统字段。
