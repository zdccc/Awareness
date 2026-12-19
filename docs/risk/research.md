# 关键决策与证据

[总体方案](architecture.md) · [功能需求](requirements.md) · [原有源码实验](../research/deepseek-harness.md)

本轮研究以 感知模块 的合成数据验证范围为界。下列默认值用于实现和测量。缺少公司样本之处规定拒收、降级或人工核实行为，不假定上游具备未验证的字段。

## R1 · 宿主和界面

**决定** 以 [DeepSeek Harness 9e7a0955](https://github.com/deepseek-ai/deepseek-harness/commit/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b) 的 Web 组合派生专用 `awareness` profile。生产目标为 Linux 服务，DSH 的管理入口只在受控本地环境使用。另设受限业务入口，React 看板只调用 Awareness API。前端构建物由业务 API 插件提供。浏览器连接与 Agent 生命周期无关。

**依据** [CLI](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/apps/cli/README.md#L11) 支持命名 profile，`--from-default-profile` 会替换配置，只在新建专用环境时用一次。[base](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/bundle/base/cordis.patch.yml#L553) 组合 Agent Loop，[web-app](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/bundle/web-app/cordis.patch.yml#L129) 提供 Session Controller。选用与[上游清单](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/package.json#L7)一致的 Node 24.22.3、pnpm 11.28.5、TypeScript 6.0、Vitest 4.1 系列，锁文件固定实际依赖。升级上游先回放宿主契约。

**备选** SDK 子进程便于将推理与采集分开扩容，代价是额外管理进程、通信与重连。[SDK minimal](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/bundle/sdk-minimal/README.md#L10) 的默认权限也要单独收敛。首期接受单宿主故障域，服务中断由上游重送、游标和恢复扫描补偿。若不能在无客户端状态下保持会话控制器可用，先用相同契约验证 SDK 适配器，未通过不得宣称可上线。

## R2 · Agent 如何被唤醒

**决定** 方案记忆按方案持久化，每次尝试用独立受限会话。只把快照摘要和允许查询的引用带入会话。服务和报告之间的复用发生在证据层。只认可绑定本次尝试的结构化业务提交。

**依据** [会话创建](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/api/session-controller/src/commands.ts#L126)可指定会话和预设。[调度器](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/schedule/src/runtime.ts#L354)显式唤醒恢复的收件箱，投递、等待空闲和持久化分别处理。[来源投递](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/schedule/schedule/README.md#L190)需要活跃任务，并与手工和定时投递共享最小间隔。采用自有数据库工作队列触发，Schedule 仅可用于低频巡检。

**备选** 长期会话容易混入过期版本或撤权资料，跨方案共享会话也难以验证权限隔离。每次调用无上下文模型则缺少按需查询与工具管控。需用真实宿主和脚本模型验证两批相隔不足 60 秒的独立输入均能唤醒。

## R3 · 插件是否可用，权限由谁决定

**决定** 只强依赖平台的能力目录，来源按运行状态动态注册。使用专用评估预设，只开放受限读取和提交决定。管理插件、任意代码执行、命令行、任意网络写入不向感知模型开放。服务端对证据、派生内容、执行对象逐次验权。只接受受信的进程内插件。

**依据** [Cordis](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/user/develop/framework/service.md#L102) 的必需依赖消失会卸载依赖者，[插件管理结果](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/boot/plugin-manager/src/diagnostic.ts#L37)区分已应用和待重启等状态。[ToolGuard](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/core/tools/src/contracts.ts#L510)是同步拒绝接口，无法在此等待数据库鉴权。工具入口执行异步业务授权，动作前复查。[上游安全说明](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/SAFETY.md#L9)明确了同进程代码的权限风险。

**备选** Agent 直接注入所有来源会放大单源故障。仅靠隐藏工具或提示词不能约束直接调用。第三方不受信插件需另行隔离，首期拒绝加载。

## R4 · 接入边界与生效顺序

**决定** 首期定义清单、电子流、问题单、Wiki、知识库五种适配职责，以合成样例驱动契约。复用现有解析器的输出，要求服务稳定标识、归属、发版线、电子流标识及权威生效顺序。分离通过事实与材料解析。核心变更来自电子流，部署包仅保存受控引用。清单完整发布，查询来源有复查期限。

**依据** [需求](requirements.md)确认通过即上线。同一服务的发版、附件修订和报告适用版本是三件事。项目目录中尚无企业解析器及样本，当前不承诺其接口。仅单线样例可使用固定默认线。真实接入前用脱敏样本对齐主键、回退、同刻通过、清单完整性、修订与撤权事件。顺序不明保留最后可信记录并提示核实。

**备选** 版本字符串无法表达正式回退，按到达排序会把迟到消息误当新发版。全量替换清单容易将读取失败误判为删除。

## R5 · 持久化与并发

**决定** PostgreSQL 17 承担业务状态、待处理项和效果回执。变更投影、受影响方案的输入修订和队列更新同事务完成。对并发投影使用可串行化短事务，冲突时整体重试。按方案合并请求，租约带递增编号。只在领取工作时使用跳过锁定行，模型推理和远端查询在事务外执行。

**依据** PostgreSQL 文档说明 [SKIP LOCKED 的队列用途](https://www.postgresql.org/docs/17/sql-select.html#SQL-FOR-UPDATE-SHARE)、[唯一约束冲突处理](https://www.postgresql.org/docs/17/sql-insert.html#SQL-ON-CONFLICT)及[事务重试](https://www.postgresql.org/docs/17/transaction-iso.html#XACT-SERIALIZABLE)。跳过锁定行不能用于判断业务完整性。上线前需测共享服务大范围变更时短事务的锁等待。

**备选** SQLite 适合本地探针，不能替代目标库的并发验收。独立队列会新增数据库与消息投递的一致性问题。首期暂不引入。若单事务扇出成为瓶颈，扩展前须先证明分批期间旧动作无法提交。

## R6 · 业务研判与标签

**决定** 使用[试评稿](assessment.md)的四档风险和三档优先级作为可替换的 v0.1 领域策略。规则以稳定标签标识匹配，附加条件使用有限的结构化谓词，模型指导独立存储。新旧规则可能适用的方案取并集。命中与否、证据、分歧和变更原因可查。重评保留上轮确认，不自动重置未结事项。

**依据** 等级反映影响，期限改变只影响优先级。没有覆盖新业务的报告也可依据已知变更和业务材料暂定。无法支持判断时允许待判定。版本范围错误、同源转载和证据冲突必须进入验收。

**备选** 仅按标签加权会混淆严重程度和优先级，纯提示词不便解释规则版本与权限。采用确定性范围筛选、模型解释和结果校验分工。首期真实模型仅做只读试评，本地复核由有权限的验证流程演示。

## R7 · 处置、展示与验收

**决定** TypeScript 发布版本化流程图和节点，复杂逻辑由节点承载。首个本地效果是创建或补充复核事项，区分业务去重和步骤重试。看板以当前输入、最新已发布结果、上次确认三个独立指针展示。先按 [验证指南](quickstart.md) 的固定输入进行回放，再用真实宿主与受控模型、最后用脱敏材料试评。

**依据** 复核事项应跨报告延续，流程成功不等于风险消失。独立看板和标签需要当前读权限和并发编辑保护。现有流量、硬件与外部 SLA 均无实测，采用[计划](architecture.md)中的可重复实验目标，不把它们写成生产承诺。

**备选** 任意 TypeScript 控制流无法保证画布往返。每个报告新建任务会放大处置成本。单看模型准确率也不能说明恢复、授权和时效是否满足要求。

## 本轮实测边界

WSL 已复跑 [Cordis 探针](../research/cordis-probe.mjs)。本地 Node 24.22.1 直接载入上游源码，分发、卸载、缺失处理器、SQLite 重开和唯一效果回放通过。此 Node 版本低于上游完整构建要求。未安装上游依赖，未启动完整宿主、数据库、真实模型或内部服务。接口实现和运行结论分开验收。
