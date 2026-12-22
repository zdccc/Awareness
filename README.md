# Awareness

Awareness 是可直接安装到现有 DeepSeek Harness Web 的业务平台插件。它沿用 DSH 的工作区，新建的业务库默认为空，数据源和处置能力由接入的业务插件提供。

从已登录的 DSH 侧栏打开 **Awareness**，在「管理面」接入插件、设计工作流与页面并发布。发布完成后，在「应用面 → 我的应用」查看页面和办理待办。参见[操作与开发指南](docs/platform.md)和[工作流运行说明](docs/workflow-runtime.md)。

## 直接安装到已有 DSH

安装版是单个 DSH Web 插件包 `@awareness/platform`。它在现有侧栏增加 Awareness，沿用宿主的地址、认证、模型目录、默认模型、会话、工具权限和工作区。使用 WSL / Linux、Node.js 24.24.0、pnpm 和 DSH 0.3.0-rc.2 或 0.3.0-rc.4。插件助手运行代码另需 `bwrap` 和 `prlimit`。

已有安装包时，使用原来启动 DSH 的账户和环境，执行下列命令。请将路径换成实际的绝对路径。

```bash
dsh plugin --profile web add /absolute/path/awareness-platform-0.2.0.tgz
```

按原来的方式重启 DSH Web，从侧栏进入 **Awareness**。如果使用自定义 Web profile，将命令中的 `web` 换成对应名称。无需运行本仓库的启动脚本。下文的 4317 链接适用于原独立环境，安装版在原宿主地址上使用相同的 `#/studio/...` 和 `#/apps` 路由。

从源码生成安装包时，在仓库根目录执行 `npm ci` 和 `npm run pack:plugin`。构建会打印 `.tgz` 的绝对路径。运行 `npm run test:install` 可在独立的临时 Web profile 中验证安装、打开页面、卸载和重装。详见[安装、数据目录和回归验证](plugins/platform/README.md)。

## 发布独立的 DSH 应用插件

在「应用发布」确认发布后，应用卡片可直接安装到当前 DSH，也可以下载 `.tgz` 安装到其他 DSH Web。应用有独立侧栏入口、事件接口、工作流执行器和数据库，目标主机无需安装 Awareness。详见[独立应用的安装、切换与验证](docs/standalone-apps.md)。

## 启动独立开发环境

在 WSL 的 Ubuntu-26.04 里运行以下命令。

```bash
cd /home/teamwork/Awareness
./start.sh
```

工作流编排嵌入官方 LangGraph Builder。首次构建需要 Python 3，并自动下载和校验固定版本源码。[离线准备和构建说明](docs/workflow-runtime.md#构建嵌入式-langgraph-builder)中列出了归档地址和本地缓存方式。

首次登录时请保留服务终端，另开 Windows PowerShell 运行以下命令。

```powershell
wsl.exe -d Ubuntu-26.04 --cd /home/teamwork/Awareness -- ./start.sh --open
```

要直接登录并打开[插件助手](http://localhost:4317/#/studio/builder)，在 WSL 项目目录运行 `./start.sh --open studio/builder`。可以把最后一个参数换成站内路由，例如 `studio/sources`。使用独立的内置浏览器时，在 WSL 交互终端运行 `./start.sh --login studio/builder`，只将显示的私有地址粘贴到该浏览器的地址栏。

脚本会通过 Windows 默认浏览器打开 Harness 官方登录入口。完成登录后，地址会恢复为 [http://localhost:4317](http://localhost:4317)。请在同一个浏览器中继续使用 `localhost`，不要混用 `127.0.0.1`。若直接打开看到登录提示，或浏览器换了用户配置，请再运行一次打开命令。无法自动打开时，可在 WSL 的交互终端运行 `./start.sh --login`，在本机手动打开该私有链接。链接授予本机管理员访问权限，请勿转发、截图或写入日志。

启动脚本检查 Node.js 版本并在缺少依赖时执行 `npm ci`，编译前后端后启动服务。建议使用 Node.js 24.24.0，需满足官方 CLI 的版本范围 `^24.22.3 || >=26.13.1`。已安装依赖时可以离线启动，无需模型密钥。前台运行时用 Ctrl+C 停止。服务已启动时重复执行会显示地址。

这台 WSL 已启用 systemd，也可用 `./start.sh --background` 启动临时后台服务。查看状态用 `systemctl status awareness-demo`，查看日志用 `journalctl -u awareness-demo -n 30`，停止用 `systemctl stop awareness-demo`。修改代码后先停止再启动。后台进程异常退出会尝试重启，WSL 空闲时可能回收仅有 systemd 服务的实例。建议使用上方前台命令并保留终端。关闭 WSL 或重启电脑后需重新启动。未配置系统开机自启。

服务只监听本机，健康检查为 [API health](http://localhost:4317/api/health)。SQLite 文件在 `.local/data/awareness.sqlite`。需要独立工作区时，指定一个新目录并换端口运行，例如 `AWARENESS_DATA=.local/second PORT=4318 ./start.sh`。请勿让多个进程共用同一份数据库。自定义端口或数据目录时，打开命令也需要相同的环境变量，例如在 WSL 中运行 `AWARENESS_DATA=.local/second PORT=4318 ./start.sh --open`。


## 首次使用

可以从[插件助手](http://localhost:4317/#/studio/builder)直接用对话创建、部署和更新数据源或处置流程插件。助手沿用 DSH 的默认会话预设和权限，支持流式对话、每个文件最多 1 GB 的附件、Bash 和网页读取。可以让助手直接编写 TypeScript 和测试。编译、测试及运行依赖 Linux 的 bubblewrap 和 prlimit。手动部署和按轮授权自动部署都只在本地生效。插件和应用发布时共用[平台设置中的代码仓库](http://localhost:4317/#/studio/repository)，可在该页补同步。详见[插件助手使用说明](docs/plugin-builder.md)。

1. 在服务器上[启用 DSH 业务插件](docs/platform.md#让-dsh-加载业务插件)，在[插件管理](http://localhost:4317/#/studio/plugins)中核对数据源和处置流程的能力。管理面按插件声明的类型自动发现，无需创建实例。
2. 在[工作流编排](http://localhost:4317/#/studio/flows)配置条件和参数，在[页面设计](http://localhost:4317/#/studio/pages)通过模型对话和实时预览设计页面，也可从构建首页快速组装。
3. 在[应用发布](http://localhost:4317/#/studio/manage)核对依赖、触发条件和页面后发布。应用面只显示已发布的内容。

智能体和工作流从 DSH 读取模型目录。在左下角「设置 → 模型」配置提供商后，进入[智能体](http://localhost:4317/#/studio/agents)选择跟随 DSH 默认模型或固定指定模型。不配置模型也能运行固定规则、投递事件、处理审批和发布应用。详见[模型接入](docs/platform.md#模型接入)。

## 独立开发环境的宿主与插件

`./start.sh` 构建并通过 `dsh --profile awareness` 启动。官方 DSH 负责 Web、登录、会话、工作区和插件生命周期。Awareness 使用独立的 `DSH_HOME`。仓库中的 [profile 模板](profiles/awareness/cordis.patch.yml) 在启动时同步到数据目录。

- [核心服务](server/main.ts) 提供事件投递、能力目录、持久化、调度和应用版本管理。[业务 API](server/api.ts) 和[管理 API](plugins/studio/host.ts) 通过 DSH 同一端口提供服务。
- [内置清单](profiles/awareness/providers.json) 默认只登记基础组件。独立业务插件由 DSH 加载，可在 `$AWARENESS_DATA/plugins.patch.yml` 配置。插件通过 [awarenessPlugins](server/platform/discovery.ts) 声明类型与能力，随 DSH 插件卸载自动撤销。只安装可信代码。
- [LangGraph.js 运行插件](plugins/workflow-runtime/host.ts) 处理执行、审批和恢复。[应用打包器](server/platform/app-package.ts) 按发布版本生成独立 DSH 应用插件。
- 保持本机使用。服务停止后可用 `AWARENESS_STUDIO=0 ./start.sh` 禁用管理面，或用 `AWARENESS_WEB=0 ./start.sh` 禁用 Web 界面。已认证的业务 API 与后台运行服务独立于界面。
- [健康检查](http://localhost:4317/api/health) 提供 `mode`、`workflowEngine`、`modelConfigured` 和 `clients`。默认模式为 `core`。管理与应用接口要求 DSH 登录，当前是单机单用户，未提供多租户隔离和高可用。
- 数据目录默认是 `.local/data`，请勿提交或公开。备份前先停服。检测到旧版演示库时核心模式会停止装载，避免混用。请先备份或指定独立的 `AWARENESS_DATA`。已创建的核心配置在正常重启后保留。

## 开发验证

```bash
npm ci
npm run check
npm test
npm run build
# 新环境首次运行浏览器测试时准备 Chromium 及其系统依赖
npx playwright install --with-deps chromium
npm run test:core
npm run test:canvas
npm run test:models
npm run test:builder
npm run test:graph
npm run test:editor
npm run test:ui
```


`test:core` 验证默认空库、原生插件分类发现、停用、发布和重启恢复。`test:models` 用 DSH 官方适配器与本机隔离端点验证选模、决策和重启恢复。`test:graph` 和 `test:ui` 将历史领域场景单独构建到 `.local/test-build`，在临时数据目录中运行，测试资源不会注册到正常 profile。测试需要已完成的核心构建。

需要付费模型的[完整应用发布验收](docs/live-release.md)单独执行，覆盖提示词生成插件、工作流编排、页面绑定、版本发布、审批与回执。

## 项目资料

以下文档包含长期目标，当前实现范围见上方说明。

- 风险看护 · [业务需求](docs/risk/requirements.md) · [风险分级](docs/risk/assessment.md) · [架构设计](docs/risk/architecture.md) · [验证指南](docs/risk/quickstart.md)
- 处置编排 · [业务需求](docs/actions/requirements.md) · [设计草稿](docs/actions/architecture.md) · [数据模型](docs/actions/data-model.md)
- [DeepSeek Harness 源码研究与离线实验](docs/research/deepseek-harness.md)
- [DSH 编排器选型与独立插件验证](docs/research/workflow-selection.md)

## 设计原则

### I. 领域能力由插件提供

平台负责事件、态势、授权和执行的通用语义。数据源、领域判断、感知 Agent 和处理流程通过 DeepSeek Harness 插件组合。验收新领域时检查是否需要修改平台里的领域判断。插件必须声明版本、依赖、输入输出、权限和停止行为。

### II. 服务常驻，业务可恢复

服务器需支持 7×24 小时无人值守，不依赖浏览器在线。明确区分接收、分析、执行和完成。已确认接收的工作必须能追踪、恢复或明确报告失败。对重放、断电和结果未知分别定义处理方式。

### III. 自治受授权约束

默认拒绝未授予的动作。模型和外部数据均不能扩大权限。执行前按当前授权检查动作、资源和范围，记录依据与结果。外部效果不明时，先核实或转人工，禁止盲目重试。权限控制也覆盖绕过模型的自动路径。

### IV. 两种编排入口共享执行语义

先支持 TypeScript 插件，再支持可视化编排。可编辑的公共流程定义应保留版本、节点、连接和参数。复杂代码可作为单个节点。相同定义在两个入口下使用相同的校验、授权与运行规则。
