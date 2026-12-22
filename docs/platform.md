# 管理面与应用面使用指南

从 [DeepSeek Harness 首页](http://localhost:4317/) 的侧栏选择 **Awareness**。默认打开[我的应用](http://localhost:4317/#/apps)，顶部「管理面」打开[构建首页](http://localhost:4317/#/studio/start)。首次登录见 [启动说明](../README.md#启动平台)。两个面使用同一个 `dsh --profile awareness`，关闭浏览器后服务端继续调度。

## 从空白开始搭建一个应用

1. 在服务器上[启用业务插件](#让-dsh-加载业务插件)。每个上游系统用自己的 DSH 插件，访问配置由插件维护。空白工作区没有预装的业务插件。
2. 打开[插件管理](http://localhost:4317/#/studio/plugins)，可按类型筛选数据源与处置流程，也可以搜索插件名称、编号或能力。这里仅展示 DSH 已加载并向 Awareness 声明能力的插件，无需在管理面创建实例。
3. 在[应用构建](http://localhost:4317/#/studio/start)选择事件、兼容的处理流程和无必填参数的查询，生成工作流、页面与应用草稿。有多个兼容流程时手动选择。只提供查询的插件也可直接用于页面，无需先定义事件。
4. 在「应用发布」核对订阅与权限后发布。收到新的上游事件后，到「我的应用」查看已授权的数据和处理结果。

## 自行编排工作流和页面

1. 进入[工作流编排](http://localhost:4317/#/studio/flows)，或在「插件管理 → 处置流程 → 查看契约」点「用此流程开始编排」。从数据源套用输入，排列处理节点，映射字段、条件及执行方式。处理流程和插件动作都能作为节点。保存模板后可供多个应用使用。
2. 在[页面设计](http://localhost:4317/#/studio/pages)新建页面。选择「一键生成」或描述想看的指标、明细和流程，核对预览后保存到页面库。模板更新不会直接替换线上版本。
3. 在[应用发布](http://localhost:4317/#/studio/manage)新建、复制或编辑应用。「页面与菜单」决定页面顺序和首页。「事件与流程」可添加多条直接触发，按同名同类型字段传递输入。不同名的字段在工作流节点中映射。需由模型选择流程时，在「工作流编排 → 智能体」配置模板，再到「智能体订阅」选用。避免同一事件重复触发同一流程。依赖插件自动勾选，复制应用后需重新选择订阅。
4. 保存草稿或「同步配置库」将所选模板的当前内容复制到草稿。预览可读实时数据，无法提交任务。检查通过后确认发布。要回退时，将历史版本恢复为草稿，在「检查与发布」直接确认新版本，避免用「同步配置库」覆盖历史定义。
5. 通过右上角「平台设置」检查插件、限制和运行诊断。全局开关立即生效，停用前请核对受影响的应用。应用任务在各自的「我的待办」中办理。

**版本边界**　应用保存页面定义、智能体与事件订阅、工作流节点、按钮绑定、页面操作权限和插件版本。数据与审批记录独立保留。在途任务继续按原版本执行，下一步仍检查有效授权。撤销授权、关闭插件和应用停用会阻止相关操作。采集计划和全局限制单独管理，立即生效。升级插件代码需在服务器端部署，版本回退不会自动恢复旧代码。

**权限边界**　应用面的 `POST /api/apps` 只允许读取已发布内容和办理指定操作。办理前校验应用版本，按钮由服务器解析。页面只读会禁止人工办理，后台订阅仍可在自身授权范围内处理事件。当前使用单一 DSH owner，两面均可进入。范围筛选和只读选项不提供企业账号隔离。

## 用 AI 绘制工作流

在[流程设计器](http://localhost:4317/#/studio/flows/new)点「用 AI 生成流程」或右侧「AI 绘图」。在下方选择 DSH 文本模型。空白画布可点「一键生成」，已有节点时可点「一键优化」。也可以先在画布选中一个节点，再切回「AI 绘图」提出修改要求。Enter 发送，Shift+Enter 换行。

1. 在「上下文」勾选要参考的业务插件和子流程。默认提供已启用插件的事件字段、查询参数、处置接口、审批策略、回执和可用模板摘要。要继续使用已有节点的接口，请保留对应勾选。
2. 描述流程，例如“以订单事件为输入，查询库存，用规则判断是否缺货。让模型根据允许读取的字段写处理建议，缺货时走补货流程，否则走加急拣货流程”。模型可以画分支、汇合、条件和后续步骤，还能给连线设置标签、颜色和动画。只想了解逻辑时，可要求“解释当前分支，不改图”。
3. 校验通过的结果直接绘入画布。点节点检查连线、条件和参数映射，可继续对话或手动编辑。每轮改图可整体撤销、重做。生成期间如果手工修改了画布，会保留手工修改并提示重新发送。
4. 确认后再试跑、保存。绘图不会执行节点、订阅事件或发布应用。事件订阅仍在「应用发布」配置。

每轮会把当前图的字段定义、规则代码、模型提示词、分支条件、连线、选中节点及最近对话发给所选模型。处置参数的固定值会隐藏。不会自动附带插件源码、事件样本或试跑数据。请勿在需求、规则和提示词中填写密钥。新模型节点沿用绘图时选择的模型，Bash 和文件读写等工作区工具需手动授权。

## 用对话设计页面

打开[页面设计器](http://localhost:4317/#/studio/pages/new)，在「上下文」核对要使用的工作流模板和业务插件。默认包含可用工作流和已启用的业务插件。每轮由服务端整理所选工作流的输入、节点和处置步骤，以及插件的事件、查询字段、处置接口和回执。工作流草稿需先保存为模板，才能作为页面按钮的目标。

- 默认跟随 DSH 的模型选择，也可以在输入框下方指定模型。点「一键生成」按当前能力推荐布局。也可以直接输入“顶部放订单数和补货单数，下方列出加急拣货记录”。按 Enter 发送，Shift + Enter 换行。
- 右侧预览读取实际查询。工作流按钮在预览中禁用。表格仅展示记录，不会把某一行传给工作流。可继续要求“保留指标，把明细改成按库区分组的柱状图”。模型返回无效配置时原页面保留。
- 选择「恢复此版」可回到本次设计中的早期方案。「手动编辑」可精调字段、筛选与按钮入参，切回「对话设计」后继续修改。没有模型时也可手动编辑。
- 模型会收到页面结构、标题、静态文案和最近对话（最多 10 条）。设计请求不附带查询结果、已有按钮的固定入参、查询参数值、筛选值、节点代码或模型提示词。主动输入到对话中的内容会发送给所选模型。请勿填写密钥。
- 生成结果只在当前编辑器中预览。离开前请点「存草稿」或「保存到页面库」。已发布应用需要同步配置库并再次发布才能看到更新。

## 模型接入

1. 在本机 [DeepSeek Harness](http://localhost:4317/) 左下角打开「设置 → 模型」。配置 DeepSeek API，或通过「添加模型提供商」配置其他兼容服务，保存后等待目录更新。当前工作区使用 `$AWARENESS_DATA/harness` 下的 DSH 配置与凭据，不读取其他实例的密钥。
2. 进入[工作流编排 → 智能体](http://localhost:4317/#/studio/agents)，点「新建智能体」或「编辑授权」。在「模型」里选择「跟随 DSH 默认」或固定提供商下的模型。默认选项只在 DSH 当前默认模型可用时出现。不同会话临时选用的模型不影响后台任务。
3. 选择订阅事件、允许查询的数据及可启动的流程，保存智能体。在应用中选用或同步该模板，检查权限后发布。已发布应用固定所选策略。跟随模式每次决策都会读取当前默认选择，固定模式在指定模型不可用时会停止调用。
4. 在[流程设计器](http://localhost:4317/#/studio/flows/new)点击「规则」，使用「规则优先 · 模型补充」或「模型驱动工作流」也可以指定模型。需要独立处理内容时，添加「模型处理」，为该节点设置提示词、输入变量和只读工具。试跑会执行查询、规则代码和模型处理，可能产生费用，不会提交处置任务。

[模型适配](../server/platform/harness-models.ts) 通过 DSH 的 `ctx.llm` 获取可用的文本模型并调用。模型目录只传递标识和显示名，凭据保留在 DSH。默认选择来自 `agentDefaultModel.currentSelection()`，基础默认值可用 `AWARENESS_CHAT_PROVIDER` 与 `AWARENESS_CHAT_MODEL` 指定。DSH 保存的配置覆盖项在重启后保留。管理面每隔约 5 秒刷新目录。

无可用模型时仍可运行固定规则。模型只能从授权候选中选择，运行时重新验证结果和审批要求。发送给模型的内容包括指令、候选编号及名称、允许读取的输入与查询字段，以及模型模式下的步骤记录和允许读取的结果字段。接入外部提供商前请核对数据范围与费用。

兼容已有 `awarenessModel` 服务。独立的 AI 页面和流程草稿生成、摘要功能仍使用该服务。基于 DSH 的智能体与工作流决策无需另写模型插件。

## 编排与执行

| 功能 | 行为 |
| --- | --- |
| 页面库 | 拖入或点击添加组件，选择查询、参数、筛选、字段和列宽。可以绑定页面跳转或工作流按钮。预览使用当前查询结果，执行按钮仅在发布后可用。保存草稿保留上一发布版。 |
| 业务应用 | 已发布页面按约 5 秒的间隔刷新。一个查询失败时，相关组件单独提示。指标卡默认计数，指定数值字段时求和。 |
| 工作流 | [LangGraph Builder 画布](workflow-runtime.md)支持拖动、前序依赖连线、字段条件、数据查询、规则代码、模型处理、工具选择和草稿试跑。高影响表示 severity 或 impact 大于等于 2。应用发布后，由独立的 LangGraph.js 插件执行。 |
| 智能体 | 事件按同名字段传入顶层流程，必填字段和类型必须匹配。模型只能选择已授权的流程。模型模式在每轮接收最近结果和轨迹，能选下一节点或停止。节点在单进程内串行执行。 |
| 插件与授权 | 查看插件提供的能力，启停插件，给动作或流程设置额外限制。禁止优先于审批，审批优先于自动。批准时重新校验节点定义和有效权限。 |

## 让 DSH 加载业务插件

DSH 负责加载和卸载模块。具名插件在 `apply(ctx)` 中调用 [awarenessPlugins 服务](../server/platform/discovery.ts)，声明插件类型和可执行能力。宿主从调用上下文取得 DSH 插件名，插件卸载时自动移除对应能力。管理面每 5 秒刷新目录，也可手动刷新。刷新不会安装插件或重新加载配置。

### 编写插件

下面的两个独立模块只说明接口，不随平台启动。按实际环境配置上游订阅和凭证。插件代码运行在 DSH 进程内，只部署受信代码。

**orders-source.mjs**

```js
export const name = '@team/orders-source'
export const inject = ['awarenessPlugins']

export function apply(ctx) {
  const fields = {
    order: { title: '订单编号', type: 'string' },
    status: { title: '进度', type: 'string' },
  }
  const source = ctx.awarenessPlugins.register({
    kind: 'source', id: 'orders', title: '订单系统',
    version: '1.0.0', description: '接收订单进度变化并查询历史',
    sources: [{ id: 'orders.update', title: '订单变更', topic: 'orders.changed', fields }],
    queries: [{
      id: 'orders.history', title: '变更记录', fields,
      read: (_, { records }) => records('orders.update').map(event => event.data),
    }],
  })
  // 在上游订阅回调中调用。使用上游的唯一事件编号，卸载时同时释放订阅。
  // source.publish('orders.update', eventId, { order, status })
}
```

`source` 可只提供事件、只提供查询，或同时提供两者。事件可实现 `poll(time)` 以启用定时采集。上报句柄只能发布当前插件声明的事件，卸载后失效。查询通过 `input` 描述参数、`fields` 描述每行结果，读取函数返回记录数组。

**orders-process.mjs**

```js
export const name = '@team/orders-process'
export const inject = ['awarenessPlugins']

export function apply(ctx) {
  ctx.awarenessPlugins.register({
    kind: 'process', id: 'orderNotes', title: '订单摘要',
    version: '1.0.0', description: '生成订单变更摘要',
    workflows: [{
      id: 'orderNotes.summary', title: '生成摘要',
      fields: {
        order: { title: '订单编号', type: 'string' },
        status: { title: '进度', type: 'string' },
      },
      output: { summary: { title: '摘要', type: 'string' } },
      policy: 'auto', effect: 'none',
      execute({ order, status }) {
        return { summary: order + ' 的进度为' + status }
      },
    }],
  })
}
```

`process` 可声明 `workflows` 或 `actions`。执行函数 `execute(input, { key, signal, app })` 接收幂等键、中止信号和应用上下文。向外部系统提交任务时应按 `key` 去重，按实际效果声明 `effect: 'write'`，根据授权要求选用 `auto`、`review` 或 `deny`。如需查回执，在同一个插件内声明 `queries` 并将操作的 `receiptQuery` 指向对应查询编号。回执随流程展示，不会多出一个数据源插件。

能力编号在工作区内唯一。字段支持字符串、数值、布尔值和可选标记。具体类型见[共享协议](../shared/platform.ts)和[执行接口](../server/platform/registry.ts)。

### 加载与核对

将两个文件放到服务器上，在 `$AWARENESS_DATA/plugins.patch.yml` 中按实际绝对路径填写 DSH 配置。默认数据目录为仓库下的 `.local/data`。已有配置时合并条目，保留原有插件。

```yaml
- insert:
    - id: orders-source
      name: /home/teamwork/Awareness/.local/data/plugins/orders-source.mjs
      inject: [awarenessPlugins]
    - id: orders-process
      name: /home/teamwork/Awareness/.local/data/plugins/orders-process.mjs
      inject: [awarenessPlugins]
```

配置变更后重启 `./start.sh`。[启动脚本](../scripts/serve.sh) 将上述文件作为 `--patch` 参数交给 `dsh --profile awareness`。无需改平台内置清单。打开管理面核对插件名和能力。DSH 未启用的模块不会出现在目录中。通过「平台设置」停用的插件仍能在目录中看到，无法用于新编排。

旧版表单配置与 `extensions/` 目录不会被自动加载。迁移时保留原有能力编号，按上述契约改为具名 DSH 插件，再检查依赖这些能力的应用。

## 运行与验证

- `POST /api/studio` 使用 DSH 登录和 Connection 通道，JSON 请求体上限 64000 字节。界面通过此通道读取能力、发布事件、保存配置及审批。不要将本地管理员入口或数据目录公开。
- 事件、订阅投递和配置分别保存在 SQLite 的 `studio_events`、`studio_jobs`、`studio_store`。按事件接收时的应用和版本创建投递，每个订阅最多尝试 3 次，之后可手动重试。已进入执行的节点如果中断、超时或结果不明，标记为待核实，避免自动重复提交。关闭浏览器不会触发审批。
- 支持轮询的源可设 10 到 86400 秒的周期，重启后错过的轮次只补一次。每个流程最多 12 个节点，运行最多 40 步，嵌套上限 6 层。事件链到第六层只保留记录。页面最多 24 个组件。运行历史保留最近 300 条以及更早的待审批、待核实记录。
- 当前是本机单用户、单进程 SQLite 演示。只有一个实例应写入同一目录。真实部署仍需完善身份与权限、数据保留、备份恢复、进程监管、外部回执核对和高可用。
- 在 WSL 运行 `npm run check`、`npm run build`、`npm test` 、`npm run test:core` 和 `npm run test:ui`。应用版本与授权测试见 [applications.test.ts](../tests/applications.test.ts)。分阶段测试见 [协议](../tests/platform.test.ts)、[数据源](../tests/sources.test.ts)、[运行时](../tests/runtime.test.ts)、[页面](../tests/pages.test.ts)、[跨领域及草稿](../tests/extension.test.ts)。[浏览器验收](../tests/browser.mjs) 使用临时 profile 和独立端口。
