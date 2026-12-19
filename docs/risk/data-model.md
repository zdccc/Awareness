# 数据模型 · 从观测到处置回执

[总体方案](architecture.md) · [输入契约](contracts/source.md) · [研判契约](contracts/agent.md) · [看板契约](contracts/dashboard.md)

本文定义逻辑关系与约束，不包含建表脚本。PostgreSQL 中核心表维护插件、通用工作、授权与回执，产品安全领域插件维护解决方案、服务、证据语义、标签规则和分级。下文使用领域名展开。标识是不可重用的字符串，时间统一为 UTC，源时间与平台记录时间分别保存。未注明的外键均按同一业务空间约束，任何跨空间查询均拒绝。

## 1. 关系总览

~~~mermaid
erDiagram
  SOLUTION ||--o{ MEMBERSHIP : contains
  SERVICE_LINE ||--o{ MEMBERSHIP : belongs
  SERVICE_LINE ||--o{ RELEASE : publishes
  SOLUTION ||--o{ TAG_CHANGE : records
  SOLUTION ||--o{ SNAPSHOT : freezes
  SNAPSHOT ||--o{ ATTEMPT : starts
  ATTEMPT ||--o{ EVIDENCE_USE : reads
  EVIDENCE ||--o{ EVIDENCE_USE : supports
  ATTEMPT ||--o| ASSESSMENT : submits
  ASSESSMENT ||--o{ FINDING : explains
  ISSUE ||--o{ FINDING : persists
  ISSUE ||--o{ REVIEW : tracks
  REVIEW ||--o{ RUN : processes
  RUN ||--o{ STEP : executes
~~~

### 来源、版本与证据

| 记录 | 关键字段和约束 |
|---|---|
| plugin_registration | pluginId、version、contractMajor、configRev、state、capabilities、lastHealthyAt。每个上游系统使用独立的插件 ID，升级时保留该 ID 并记录激活代次 |
| observation / cursor | (pluginId, kind, externalId, revision) 唯一，另存 digest、occurredAt、receivedAt、payloadRef、schemaVersion、status。cursor 按来源插件、事件类型与分区记录连续已接收位置。冲突另存原键与两个摘要 |
| solution / service_line | solutionId、productId、name、active；lineId 唯一对应 (服务权威标识, 发布线)。同名不合并。无发布记录也可存在 |
| inventory / membership | 清单 sourceRev、完整标志、生效时间、记录时间。关系 (solutionId, lineId, 起始修订) 唯一，结束修订开区间。同一修订至多一条有效关系。历史不级联删除 |
| release | flowId、lineId、approvalOrder、approvedAt、versionLabel、observationId、kind、materialState。只对明确生效记录持有顺序，(lineId, approvalOrder) 唯一。line 当前指针指向最后可信通过记录 |
| evidence | evidenceId、revision、originId、sourceRef、locator、validScope、validAt、observedAt、classification、digest、supersedes。主键 (evidenceId, revision)。原始主张与转述共享 originId，定位信息单独保留 |
| dependency | (solutionId, keyType, keyId, reason)，记录当前成员关系、事项、固定文档、检索主题、来源及需复查时间；按 keyType、keyId 反查。保留无结果查询的依赖，便于首次补证唤醒 |

来源明确撤回时追加撤回修订。历史只读，内容按当前权限裁剪。对只提供查询的来源，先登记主题、最近检索时间和到期时间。返回的新材料若改变已冻结的业务输入，走同一接入路径使旧尝试失效；不可在旧修订上悄悄替换证据。相同内容和来源修订不触发新一轮。

### 标签、快照与判断

| 记录 | 关键字段和约束 |
|---|---|
| tag / tag_change | tagId、label、meaningRev、active。方案当前标签唯一键 (solutionId, tagId)。变更记录含 actor、time、before、after、tagRev、reason、requestId。重命名保留 tagId |
| rule | (ruleId, version) 不可变。适用标签、事实谓词、指导文本、评估口径、发布时间、发布人、启停状态。记录当前有效版本指针和停用历史 |
| solution_head | solutionId、inputRev、tagRev、currentSnapshotId、lastPublishedId、lastConfirmedId、status。三个指针相互独立，允许为空，均须属于同一方案 |
| snapshot | (solutionId, inputRev) 唯一。快照固定当时有效的关系、各线 releaseId、核心变更引用、相关证据版本、未结事项、标签及含义、适用规则版本、模型策略版本、访问范围修订、变更原因和截止时间。存不可变引用集合，不复制包体 |
| work / attempt | 每方案一条目标工作，含 wantedRev、firstDirtyAt、dueAt、leaseUntil、epoch。attemptId、snapshotId、epoch、sessionId、执行模式、模型与提示版本、deadline、状态、预算消耗、错误。各尝试使用独立 sessionId |
| evidence_use | attemptId、引用及修订、originId、定位、用途、派生范围。包含补查、支持与反证。保存所有实际进入上下文的资料依赖，不能仅记最终引用 |
| assessment / review_decision | assessmentId、attemptId 唯一、resultDigest、等级或空、确认状态、证据状态、优先级、依据、反证、变化、缺口、命中规则与影响、建议、发布时间。人工复核按序追加 actor、reason、scope、expiry、被修订的 assessmentId，不覆盖原判断 |
| issue / finding | 方案内稳定的 issueId、业务轮次 episode、状态和关联来源键。finding 连接判断与事项，记录版本适用性、影响和引用。仅凭近似标题不能自动合并，无法确认同一性时先人工归并 |

### 工作流与授权

| 记录 | 关键字段和约束 |
|---|---|
| intent / review | intentId、assessmentId、decisionKey、state。复核事项的业务键是 (solutionId, issueId, episode, purpose)，唯一；记录负责人、期限、状态和依据。每次补证追加关联 |
| workflow / run | (workflowId, version) 唯一，保存规范图、节点版本、摘要。运行含 runId、intentId、reviewId（创建前可空）、graphDigest、inputRev、state、epoch、startedAt、finishedAt |
| step / receipt | (runId, nodeId, invocation) 唯一，重试复用 effectKey。attemptCount、leaseUntil、state、errorCode。回执 effectKey 唯一，附 businessKey、resultRef、committedAt |
| access_policy / audit | 主体、资源、权限、有效期、policyRev。追加记录关联 traceId、actor、operation、target、修订、allow/deny、理由、结果、时刻。敏感原文与凭据不进入操作日志 |

## 2. 写入边界与并发

1. **接收**。同事务写观测、待投影记录与已连续接收的游标，提交后确认。提交后应答前断线由来源重投。重复同摘要返回原回执，同键异内容隔离并告警。不可解析的材料独立补采，不能阻止已确认的发版元数据生效。
2. **投影**。按权威顺序更新生效记录。清单只有完整、可信且更新的修订才可替换，比较新旧关系。并发发版与清单更新在可串行化事务中重算，冲突重试整笔短事务。按固定方案 ID 顺序更新涉及的 head，生成不可变快照，推进 wantedRev。回补未归属服务时读取最后可信的生效指针。
3. **重评范围**。按成员、证据、检索依赖反查。标签只改变本方案；规则发布取旧、新标签候选并集，再比较两版适用性及指导内容。补充条件未知时允许补证，不能当作已命中。移除关系也要重评原方案。重复标签、同源重放、仅显示名变化不重评。规则变化时命中过的历史版本保持原样。
4. **领取**。只对到期工作使用短事务行锁，跳过正被领取的行。递增 epoch，冻结 attempt，事务提交后才调用模型。每方案最多一个持有效租约的正式尝试。新变化只推进 wantedRev，不重置最早等待时间。续期及回写必须同时匹配 epoch 和有效期。租约过期重新领取，旧执行者不能再写当前结果。
5. **发布**。锁定 head，比较 inputRev、有效授权、依赖版本和租约。合格提交同事务保存判断、更新可见指针、写入执行意图。过时结果只归档或按撤权策略丢弃正文，保留新工作。若仍有更新等待，立即排下一轮。只读试评单独保存，不移动正式指针或创建意图。
6. **执行**。复查原判断是否仍适用、动作权限和版本。一个本地事务完成事项创建或补证、效果回执与步骤状态更新。崩溃后先查回执，唯一键防重复。无可靠回执且外部效果未知的步骤转对账，不自动重发。
7. **撤权**。调整访问策略时推进相应访问修订，取消相关在途尝试，失效旧上下文及派生缓存，按剩余资料重新评估。读取、展示或再次发给模型时检查当前权限；无法安全分离时整段隐藏。撤权不能追回已经完成的传输。

## 3. 生命周期和不变量

| 对象 | 正常路径 | 非正常路径 |
|---|---|---|
| 观测 | accepted → projected | duplicate、conflict、unmapped、retry、quarantined 可观测 |
| 研判尝试 | queued → running → published 或 shadow | stale、denied、retry、needs_review。模型空闲无提交不能算成功 |
| 事项 | open → in_review → verified → closed | 复核不充分则保持 open。只有明确新一轮依据才增加 episode |
| 流程 | queued → running → succeeded | blocked、denied、retry、reconcile、failed、superseded。恢复前复查权限和当前性 |

**时间语义** 按当时已知的修订展示历史，迟到证据不改写旧快照。对“当前”只接受与 head 相符的结果。上轮确认的等级与时间可单独展示。没有结论返回待判定，绝不默认低。处置办结不自动清除事项，标签移除不关闭跟进，优先级与等级分开存取。
