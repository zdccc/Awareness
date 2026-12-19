# 契约 v1 · 方案看板、标签与规则

[领域示例](../domain-design.md) · [规则语义](agent.md) · FR-004、FR-007、FR-012、FR-014、FR-015、FR-016、FR-017

独立 React 页面 `/solutions` 与 `/solutions/{id}`。同源业务 API 前缀 `/awareness/v1`。服务端使用经过验证的主体身份和业务范围，逐请求授权，默认拒绝。模型工具不提供管理接口。下列均为计划中的接口。

| 方法与相对路径 | 请求及返回 | 权限 |
|---|---|---|
| GET /solutions | 可重复 tagId 按全部匹配，level、priority、status、cursor、limit，返回 items、nextCursor、asOf。以清单为全集，包含未判定方案 | solution.read |
| GET /solutions/{id} | 单方案当前状态、可见依据、服务版本、趋势和处置摘要，见下例 | solution.read |
| GET /solutions/{id}/history | 按 cursor 获取快照、标签审计、人工复核和回执，按输入修订和记录 ID 稳定排序 | solution.history |
| GET /solutions/{id}/assessments/{aid} | 当时的输入、标签与规则版本、支持和反向证据、变化理由及未决项 | assessment.read |
| GET /tags | 返回可见的稳定 tagId、名称和说明 | tag.read |
| PUT 或 DELETE /solutions/{id}/tags/{tagId} | 添加或移除一项关联，返回 changed、tagRev、inputRev、当前标签和重评状态 | solution.tag |
| GET /rules/{rid} | 返回适用标签、有限谓词、指导、版本和状态 | rule.read |
| PUT /rules/{rid} | 创建或修订并发布，返回新版本和受影响范围内的重评计数。停用作为新修订 | rule.publish |
| POST /solutions/{id}/assessments/{aid}/reviews | 提交 confirm、amend 或 request_evidence，含 reason、scope、适用期和必要的等级依据。追加复核记录 | assessment.review |

示例节选。输入已变化时，最近发布的建议和上次人工确认仍可分别查看。趋势由已授权的历史判断形成。

~~~json
{
  "id": "A", "name": "云台账", "inputRev": 18,
  "tagRev": 3, "tagIds": ["base-service", "key-business"],
  "state": "reassessing", "current": null,
  "lastPublished": {
    "id": "a17", "inputRev": 17, "tagIds": ["base-service"],
    "level": "high", "confirmation": "provisional",
    "priority": "P2", "evidenceState": "missing",
    "asOf": "2026-12-10T03:05:00Z"
  },
  "lastConfirmed": {"id": "a14", "inputRev": 14, "level": "medium"},
  "services": [{"lineId": "export.main", "versionLabel": "2.4", "flowId": "R-82"}],
  "openReviews": 1, "updatedAt": "2026-12-10T03:06:00Z"
}
~~~

## 验收约束

- 只有最新已发布输入等于当前修订且授权仍有效时才展示为 current。无材料显示待判定；重评中显示上轮时间和标签；故障显示原因和复查状态。不可读取的证据与派生内容必须先裁剪，必要时整条结论隐藏，禁止通过筛选、历史、导出或缓存推断隐藏字段。无访问权的方案不进入列表。
- 标签集合以 tagRev 为并发版本，规则以版本号、复核以当前输入和判断版本为并发版本。读取返回相应 ETag 或显式版本令牌，写入提供 If-Match，新规则用 If-None-Match: *。同一请求携带 Idempotency-Key，按当前权限核对后回放同一请求的结果。同键异参返回 409。过期版本 412，缺条件 428，前端刷新并提示重新确认，不覆盖他人修改。
- **FR-015 验收** 在当前版本重复添加、移除不存在的关联返回 changed=false，不增加修订、不触发模型。成功变更记录前后值、主体和时间。规则变更的解释保留当时标签、事实、规则版本、命中与否及实际影响。
- 未认证 401、无写权限 403、资源不可见 404、非法条件 422、服务暂不可用 503。错误含 code、traceId 与安全的提示。视图遵循 loading、empty、stale、error 独立状态，不能把加载失败表现为无风险。
