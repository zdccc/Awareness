# 契约 v1 · 插件登记与替换

[总计划](../architecture.md) · FR-001、FR-004、FR-008、FR-010

下文接口是 Awareness 的拟议契约。DSH 负责加载与配置插件、注入 Cordis 服务和管理生命周期。插件以 TypeScript 编写，在 apply 时登记，卸载时停止接收并解除登记。每套系统使用独立的数据源插件，应用直接引用插件 ID 和能力名。接口样例见[DSH 插件设计](../../dsh-plugin-contracts.md)。

| 字段 | 约束 |
|---|---|
| pluginId、version、contractMajor | 稳定命名空间、不可变发布版本、当前协议主版本 1 |
| kind | 首版业务能力分为 source 和 process。Agent 和组合工作流在应用中编排 |
| provides、requires | 能力名、主版本和必需性。能力含面向人和模型的用途、输入输出 Schema 引用、错误类别和调用限制 |
| configSchema、permissions | 配置结构、所需只读或动作权限、资源范围。敏感配置只给凭据引用，声明不等于授权 |
| lifecycle | 健康检查、停止接收、限时排空与释放资源。插件声明稳定的 ID，配置修订和激活代次由宿主记录 |

示例清单，能力名与字段仅代表首期约定。

~~~json
{
  "pluginId": "product.report",
  "version": "1.0.0",
  "contractMajor": 1,
  "kind": "source",
  "provides": [{
    "name": "report.read", "major": 1,
    "description": "按当前服务版本读取已获准的复核材料",
    "inputSchema": "EvidenceQuery.v1", "outputSchema": "EvidencePage.v1",
    "errors": ["denied", "unavailable"], "limits": {"maxItems": 10}
  }],
  "requires": [{"name": "evidence.catalog", "major": 1, "required": true}],
  "configSchema": "ReportSourceConfig.v1",
  "permissions": ["evidence.read"],
  "lifecycle": ["health", "drain", "dispose"]
}
~~~

## 宿主行为

- 加载前校验主版本、声明、Schema 与必需依赖。插件 ID 重复、依赖环或不兼容时拒绝激活。兼容次版本只加可选字段。通用核心不识别产品名或风险等级。
- 安装结果和运行能力分开表示。installed、restart_required、active、degraded、disabled、failed 均可查询。只有运行代次匹配、注册成功且健康检查通过的能力可被选择。需重启时禁止把新版本标为已生效。
- 多来源可提供同一种能力。应用按插件 ID 和能力名选择已授权来源。按需公开的能力经策略过滤。查询失败返回缺口，不能伪装成空结果。
- 卸载时先停止新分派，再排空已接收输入并撤销插件回调。过期代次不能提交。必需依赖缺失则停止相关工作，可选来源缺失只标注影响。已发布流程固定节点版本，版本缺失则受阻。
- 业务类型由领域包提供。接入新系统需注册独立数据源插件，可复用现有契约和解析代码。替换 Agent 先以相同快照只读对比，切换后只让一个正式版本产生业务意图。升级失败保留旧版运行信息，无法恢复则显示受阻。
- 所有调用携带服务端绑定的 traceId、principal、scope、deadline、pluginGeneration。错误返回 code、retryable、traceId 和脱敏说明。拒绝、参数无效及不兼容不自动重试。

分项契约见[数据源](source.md)、[Agent](agent.md)、[流程](workflow.md)和[看板](dashboard.md)。
