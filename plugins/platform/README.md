# Awareness

适用于 DeepSeek Harness Web 的业务平台插件。安装后从 DSH 侧栏打开 Awareness，原有模型、凭据、工作区和会话继续由宿主管理。

## 安装与更新

在 WSL / Linux 下测试过 DSH 0.3.0-rc.2 和 0.3.0-rc.4。建议使用 Node.js 24.24.0，确保同一终端内能运行 `dsh` 和 `pnpm`。插件助手的 TypeScript 编译、测试和执行需要 bubblewrap、prlimit 及可用的用户命名空间。

如果终端找不到 pnpm，且当前 Node.js 自带 Corepack，可先执行 `corepack enable pnpm`，再用 `pnpm --version` 检查。

在原来启动 DSH 的账户和环境中，用实际安装包的绝对路径执行下列命令。使用自定义 Web profile 时将 `web` 换成实际名称。

```bash
dsh plugin --profile web add /absolute/path/awareness-platform-0.2.0.tgz
```

按原方式重启宿主，例如 `dsh web --no-open`。通过原登录入口进入 DSH，选择侧栏的 **Awareness**。在「插件管理」查看已加载的能力，在「工作流编排 → 新建工作流 → AI 绘图」核对宿主模型。安装不会修改 DSH 模型、认证、端口和工具权限。使用本地文件作为依赖时，请保留安装包，升级时指定新版文件。

插件包包含工作流运行时、平台服务、管理和应用接口、基础组件、插件助手、流程设计器和统一的 Web 客户端。通过 `dsh.bundle.patch` 增加宿主服务，客户端复用 DSH 的 React、布局和侧栏插槽。接口使用 `/api/awareness/` 前缀，包括登录后可查看的 `/api/awareness/health`。不会创建独立登录链接。以 `AWARENESS_STUDIO=0` 启动宿主可关闭管理接口和入口，保留应用面与审批功能。

## 发布独立应用

在「应用发布」确认发布后，应用卡片和发布记录可下载该版本的独立 DSH 插件。选择「安装到当前 DSH」会调用宿主插件管理器。也可以将下载的文件复制到另一台主机，执行 `dsh plugin --profile web add /绝对路径/应用包.tgz`。在 DSH 侧栏按应用名称进入。目标宿主无需安装 Awareness。

应用在 DSH 主目录的 `applications/<profile>/<应用键>/` 保存数据。独立实例只接收安装后送达的事件，不复制原实例的凭据、历史事件或审批。请在目标 DSH 中配置工作流使用的模型和业务端点，切换投递前处理好旧待办，避免同时开启两套采集。停用或卸载 Awareness 不会停用独立插件。

## 数据与卸载

业务数据默认位于 DSH 主目录下的 `awareness/<profile>/`，例如 `~/.dsh/awareness/web/`。其中包含 SQLite、已部署插件、应用版本和临时工作区。宿主模型凭据和历史会话仍由 DSH 管理。安装包不含这些数据，也不会自动复制其他环境的仓库配置或待同步版本。

如果要复用旧独立环境的业务数据，先停止旧实例并备份数据目录。把以下覆盖项合并到目标 Web profile 的 `cordis.patch.yml`，将绝对路径指向原 `.local/data`，再启动宿主。保留已有条目，避免两个进程同时使用同一个业务库。该设置只改变 Awareness 数据目录，旧宿主的会话与凭据不会迁移。

```yaml
- id: awareness-platform
  name: '@awareness/platform'
  config:
    dataDir: /absolute/path/to/Awareness/.local/data
```

移除自定义覆盖项后，运行 `dsh plugin --profile web remove @awareness/platform` 并重启 DSH。卸载保留业务数据，重装时选用同一目录即可恢复。

## 从源码验证

在仓库根目录执行以下命令。构建需要 Python 3 和 LangGraph Builder 源码缓存，首次构建会按项目锁定的版本下载。

```bash
npm ci
npm run pack:plugin
npm run test:install
npm run test:application
AWARENESS_INSTALL_TEST=1 npm run test:core
AWARENESS_INSTALL_TEST=1 npm run test:models
AWARENESS_INSTALL_TEST=1 npm run test:canvas
AWARENESS_INSTALL_TEST=1 npm run test:builder
```

测试在临时目录中启动原生 DSH Web，默认使用项目依赖里的 CLI，也可以设置 `AWARENESS_DSH_BIN` 为其他已安装 CLI 的绝对路径。模型端点使用本机测试服务，Git 推送只写临时仓库。
