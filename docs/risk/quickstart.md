# 验证指南 · 解决方案看护

[设计与验收边界](architecture.md) · [业务预期](assessment.md) · [全部成功标准](requirements.md)

## A. 当前仓库可运行的离线检查

WSL Ubuntu，在同一父目录放置 Awareness 和固定修订的 deepseek-harness。使用本机已有的 Node 24.22.1 仅运行既有探针，无需公司凭据，也不会发起模型调用。

~~~bash
set -eu
cd /home/teamwork/Awareness
test "$(git -C /home/teamwork/deepseek-harness rev-parse HEAD)" = 9e7a0955611d0ce6ad198b8b750cbb90ee1d120b
"$HOME/.nvm/versions/node/v24.22.1/bin/node" --experimental-transform-types /home/teamwork/Awareness/docs/research/cordis-probe.mjs
~~~

预期为`PASS: Cordis dispatch, disposal, missing handler, SQLite reopen, replay and unique local effects`。实验性类型转换警告可以出现。探针验证 Cordis 分发与本地重开，不能证明下表已经通过。

## B. 实现阶段要提供的验证入口

**以下命令是交付约定，当前尚无业务 package.json、测试数据或这些脚本。** 在隔离的 Linux/WSL 测试环境使用 Node 24.22.3、pnpm 11.28.5、PostgreSQL 17，以及固定修订的 DSH 源码。仅用独立测试库、测试用户、独立 DSH_HOME 和合成数据。提供测试库连接变量 AWARENESS_TEST_DATABASE_URL；脚本必须拒绝指向非测试库。禁止向公司系统发送写请求。

~~~bash
set -eu
cd /home/teamwork/Awareness
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm run test:prepare
pnpm run test:contracts
pnpm run test:replay
pnpm run test:recovery
pnpm run test:dashboard
pnpm run test:harness
~~~

- prepare 创建隔离的测试空间，检查数据库版本并装入当次样例。重复运行使用新的 runId，不能重置外部 profile。contracts 校验[清单](contracts/plugin.md)、[输入](contracts/source.md)、[规则](contracts/agent.md)及[图](contracts/workflow.md)的正反样例。
- replay 使用真实 PostgreSQL、固定时钟和可控结果，不依赖外部模型。recovery 在独立子进程上模拟三处中断并重启。dashboard 使用浏览器访问[业务入口](contracts/dashboard.md)，按角色核对可见内容、筛选与编辑冲突。
- harness 要求先从固定提交构建 DSH。使用专用测试 profile，在独立目录一次性派生 Web 组合并挂载平台 bundle 和脚本模型。由脚本以 `pnpm dsh --profile awareness-test --no-open` 从上游目录启动配置完成的宿主。正常启动不得重置 profile。确认无浏览器连接时可连续接收两次间隔小于 60 秒、采用不同方案的变更。检查预约会话、工具调用、有效提交及回执；另测仅 flush、空闲无提交和恢复收件箱三种情况均不得误报业务成功。
- 每条命令失败返回非零并保留脱敏运行报告。缺库、缺宿主或缺配置应说明未执行，不能报告通过。

## C. 固定回放与断言

每个用例从全新快照开始。甲包含导出、计费；乙包含导出、通知；丙只有对账服务且暂无发版。甲乙共享导出 2.3。甲有独立计费事项。导出 2.4 电子流 R-82，问题 P-18。资料与时钟固定，原始输入与期待结果分开保存。

| 编号与验证入口 | 操作 | 必须核实的结果 |
|---|---|---|
| SC-001 · replay、harness | 依次投递申请、通过、同修订重投、迟到旧通过，再按新通过顺序回退至 2.3 | 前四步只有甲乙切换一次。回退再切换一次，丙无重评。无浏览器也成立 |
| SC-002 · recovery、dashboard | 未授权、授权过期、决策后撤权分别尝试动作，再撤销已读资料权限 | 受限动作总计零次；审计有拒绝记录。旧摘要不可见，后续模型上下文不含原文 |
| SC-003 · recovery | 在接收提交后未应答、判断提交后、效果提交后未应答分别终止并重启；另模拟缺插件和外部效果未知 | 每组已接收记录可查，本地预期事项和效果各一次。受阻和待对账不计成功 |
| SC-004 · contracts | 新增报告源，停用 Wiki，替换只读 Agent，挂载复核流程；规范图序列化后读回 | 核心代码不改，其他来源可用，试评零外部写入，图摘要、端口、连接及参数一致。缺版本或有环拒绝发布 |
| SC-005 · replay | 输入 2.5 的关闭说明、报告转载和关键证据缺失 | 2.4 未被判已解决，同源只计一次；无凭据判低次数为零。核对原文位置和修订 |
| SC-006 · replay | 暂停旧研判，分别更新问题单、补报告、移除乙的导出关系后释放旧任务 | 旧判断不覆盖或发起处置，旧快照可查。移除后再更新导出仅影响甲 |
| SC-007 · replay、recovery | 只改期限，再重述同一事项；两个执行者尝试创建复核，最后只回送办结回执 | 等级不变，优先级可变，活动事项唯一，无新证据不降级、不循环派单 |
| SC-008 · replay、harness | 提供新合作方交付变更、业务说明和仅覆盖旧流程的报告，再补新复核依据 | 首轮暂定、可核实两类依据和缺口，第二轮保留差异说明，计费事项仍在 |
| SC-009 · dashboard | 打开三张独立看板，只给甲添加两个标签，重复添加及只读移除，按任一标签筛选 | 只返回甲，丙待判定，标签不传播，无效操作不增加修订或模型调用 |
| SC-010 · replay、dashboard | 固定材料，依次增标签、发布新规则、移除标签；另做无覆盖缺口对照组 | 甲各次可追溯，乙无关重评为零。移除不关闭原事项。对照组不新增该建议 |

**并发与故障加测** 对照[事务设计](data-model.md)，测试清单部分读取失败不删关系、同键异内容隔离、附件失败仍切版本、标签并发编辑返回 412、规则从覆盖甲改成覆盖乙时双方重评。模拟模型超时、迟到租约、读权限服务不可用和来源重新激活。核对数据库回执与看板，不能只检查队列为空。

## D. 试评与部署前检查

实现后用 `pnpm run test:load` 按[实验负载](architecture.md)回放，报告输入到确认、确认到看板、研判耗时、积压年龄、合并比、重试、过期结果与重复效果。记录硬件、锁文件、模型替身延时和运行时长。持续高频更新停止后必须追上最后修订。

部署前在独立测试环境记录重启前后的已确认观测、活跃租约、待办与回执数，演练从备份恢复并重新投递同一批输入。任何丢失、重复效果或撤权数据泄露均阻止上线。

真实模型用单独授权的脱敏样例，时间截断并按产品留出验证集。比较结构化规则、模型读材料、模型按需补查三组；人工评审严重程度与优先级，统计错误降级、遗漏、误升级、引用正确率、转人工率、重复研判一致性、成本与延迟。模型未校准前只做影子评估。实际流量压测、备份恢复演练和持续运行记录另交生产验收。
