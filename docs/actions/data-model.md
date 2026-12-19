# 数据模型 · 从建议到外部任务

[计划](architecture.md) · [感知模块数据模型](../risk/data-model.md)

所有引用均按业务空间隔离，时间使用 UTC。稳定主键不可复用。模型中的版本引用指向不可变记录。感知模块继续拥有方案、服务发布线、研判、事项、证据和现行权限。处置模块引用这些对象，不能反向改写历史等级。

## 1. 关系

~~~mermaid
erDiagram
  ASSESSMENT ||--o{ PLAN_REV : motivates
  PLAN_REV ||--o{ PLAN_ITEM : proposes
  PLAN_ITEM }o--o| APPLICATION : selects
  APPLICATION ||--|{ APPLICATION_REV : versions
  APPLICATION_REV ||--o{ APPROVAL : requires
  APPLICATION_REV ||--o{ LINK : follows
  LINK }o--|| DISPATCH : refers
  DISPATCH ||--o{ SEND_ATTEMPT : records
  DISPATCH }o--o| EXTERNAL_TASK : identifies
  EXTERNAL_TASK ||--o{ PROGRESS : reports
  EXTERNAL_TASK ||--o{ RESULT : delivers
  RESULT ||--o{ COVERAGE : applies
~~~

**一个例子** 甲的申请 A1 和乙的申请 B1 经过独立审批，可经两条 LINK 指向同一个补资料请求 D1。受理后 D1 指向外部单 W-87。甲乙各自拥有可见的结果关系。甲不再需要资料时可解除自己的关联，乙仍然跟踪 W-87。直接关联的已有任务允许创建只读关联记录，无发送尝试。

## 2. 业务实体与约束

| 记录 | 关键内容 | 必须保持的约束 |
|---|---|---|
| flow_listing | flowId、version、graphDigest、purpose、allowedInputs、receiverRole、defaultPolicy、capabilities、enabled | 关联感知模块已发布流程。禁用后阻止新分派，历史执行仍可查 |
| plan_rev | planId、rev、solutionId、assessmentId、inputRev、previousRev、reason、author、mode | 对同一计划比较上一修订再写入。最多一个当前修订；保留相邻版本差异 |
| plan_item / dependency | itemId、flowRef、issueRef、episode、purpose、owner、prerequisites、condition、stopWhen、applicationId | 每版内节点唯一、依赖无环。不同修订可引用同一未结申请。无法确定事项时先人工核实 |
| application | applicationId、solutionId、issueId、episode、purpose、currentRev、state、owner、dueAt | (solutionId, issueId, episode, purpose) 唯一。相同事项轮次用修订承载更新，不靠替换计划生成新单 |
| application_rev | rev、targetRelease、assessmentId、scopeRefs、receiverId、flowRef、policyRefs、contentDigest、priorRev | 目标、受理方、材料或要求变化生成新修订；已发送版本冻结。新版本补充范围必须与原任务覆盖集合可区分 |
| approval | approvalId、applicationRev、contentDigest、policyDigest、assignee、turn、dueAt、validUntil、decision、actor、reason | 每轮至多一个有效决定。改派产生新轮，批准期限和等待期限互不替代 |
| dispatch / link | dispatchId、connectorId、shareKey、requestRef、payloadDigest、effectState、externalTaskId；linkId、applicationRev、dispatchId、scope、state、accessRev | 一个有效共享键最多一个开放的提交位置。每份申请修订与同一请求只能关联一次。扣除专属资料后仍须满足每份需求 |
| send_attempt | dispatchId、attemptNo、operation、requestRef、epoch、decisionRef、issuedAt、outcome、receiptRef | 尝试先存档，未知期间禁止再发同一操作。重提需保留原未受理证明及新批准。取消单独编号 |
| external_task | connectorId、externalId、receiver、acceptedAt、externalState、externalRev、lastVerifiedAt、sourceMode | (connectorId, externalId) 唯一。外部受理事实与本地进度分开。只读类型无发送或取消动作 |
| progress / follow_up | providerEventId、externalRevision、observedAt、evidenceRef；health、nextCheck、owner、handoffReason | 同来源同事件不重复；无法排序时保留事件并核实。失联不得改写受理方状态 |
| result / coverage | originId、revision、locator、scope、digest；solutionId、lineId、releaseId、coverageUnit、classification、reviewRef、assessmentId | 原始修订只记一次。每条应用关系只对其获准的方案有效，覆盖状态为 covered、gap、unknown |
| work / audit | kind、objectRef、dueAt、epoch、leaseUntil、status；traceId、causationId、actor、decision、beforeRef、afterRef、time | 复用感知模块待办与审计机制，增加审批轮、查单、跟踪、转交和反馈的工作类型。历史查看执行当前权限检查 |

## 3. 互相独立的状态

| 维度 | 正常推进 | 例外与恢复 |
|---|---|---|
| 计划项 | proposed → waiting → ready → active → done | skipped / blocked / superseded。多个分支部分成功时显示每项结果，不能用完成数掩盖失败 |
| 申请 | draft → pending_approval（按需）→ ready → submitting → accepted | denied / withdrawn / failed / reconcile。发送后只能申请取消，不能回退到“未提交” |
| 审批 | waiting → approved 或 rejected | transferred / expired / invalidated / manual。截止边界由审批规则规定 |
| 提交效果 | reserved → possibly_sent → accepted | 未知进入 reconcile；明确 not_accepted 后仍需新授权才能重提。仅关联时为 linked_only |
| 外部办理 | accepted → processing → completed 或 cancelled | 可直接办结；rejected 保留理由。只有明确重开凭据能恢复办理，重开记录原轮次 |
| 取消 | requested → confirmed 或 refused | unsupported / reconcile / overtaken。等待期间展示取消中，若办结先获确认则取消未生效 |
| 跟踪健康 | current、overdue、unreachable、manual | 独立于办理进度，保留最后核对时间和接手人 |
| 结果 | received → verified → forwarded → reassessed | 无材料待补、范围冲突待核实、重复不派发。跟踪结束不代表风险消除 |

## 4. 事务与失效边界

1. **采纳计划**。锁定当前计划和感知模块方案输入修订；只有有效判断可进入正式执行。校验计划及依赖，按业务键关联或新建申请，登记待办和审计后提交。旧计划的已受理项保留。试评仅保存对照结果。
2. **决定与改派**。在同一事务内锁定当前审批轮、核查权限和时间、记录决定或到期转交，并写入提醒待办。以审批轮次、接收人和提醒类型去重。事务外投递提醒，不因提醒投递失败恢复旧审批权。
3. **预留外部请求**。按共享键及稳定申请顺序进行短事务协商。并发冲突重读最新关联与材料，禁止在事务重试时访问外部系统。发送前再检查每个关联的有效授权；不合格的退出，必要时重新形成摘要并重审。
4. **提交与恢复**。有效执行者先记录 possibly_sent、关联号和请求摘要，再对外调用。进程退出或租约失效，接替者只能核实。若记录后尚未调用就中断，也按未知处理。晚到回执可作为证据入账，过期执行者无权直接修改业务状态。外部服务与本地库之间不存在原子提交保证。
5. **通知与新证据**。处理回执时同时持久化原始引用、状态变化、后续待办和审计。独立证据交付键为 (solutionId, originId, revision, applicableScope)，不随通知通道变化。感知模块确认接收后关联其证据编号，最终关联重评结果。重复确认只更新同一关联。多个结果可合并到同一次有效重评。
6. **停用与撤权**。在途授权变更使未发工作失效，已发生效果交人工复查，撤权不能撤回既有传输。停用流程保留跟踪；若跟踪能力也不可用，明确转人工。待恢复后核实既有单号，不能另开一张单。
