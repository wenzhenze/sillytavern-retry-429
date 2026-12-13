# SillyTavern 429 自动重试

本扩展为 SillyTavern 1.19.1 编写，可在限流、自定义 API 安全政策拦截、聊天补全安全拒答或空回复时重试当前生成。

## 安装

在酒馆打开「扩展 → 安装扩展」，粘贴 `https://github.com/wenzhenze/sillytavern-retry-429.git` 并安装。刷新页面后可在「扩展 → 管理扩展」查看「429 自动重试」。

已通过 Git 安装的用户可在「管理扩展」中更新「429 自动重试」，然后刷新页面。

也可以手动安装。

1. 解压 ZIP，把整个 `sillytavern-retry-429` 文件夹放到 SillyTavern 安装目录下的 `data/default-user/extensions/`。如果使用自定义账号或数据目录，放到实际数据目录下的 `<账号>/extensions/`。
2. 确认目录结构为 `data/default-user/extensions/sillytavern-retry-429/manifest.json`，然后刷新酒馆网页。在「扩展 → 管理扩展」里可以查看或停用「429 自动重试」。

服务器部署的酒馆需要在服务器上解压。管理员可将扩展放入 `public/scripts/extensions/third-party/` 供所有账号使用。

## 使用

- 在酒馆的「扩展」面板展开「429 自动重试」，可分别开启或关闭下列四项。四项默认开启，设置自动保存，从下次生成开始生效。
  - **Vertex AI 429 和其他接口限流**包括 HTTP 429、`RESOURCE_EXHAUSTED` 和 `Resource exhausted. Please try again later.` 等可识别的限流。已明确用尽的余额交回酒馆处理。
  - **自定义 API 的安全政策拦截**适用于聊天补全的「自定义（OpenAI 兼容）」来源，识别返回给浏览器的安全错误码、拦截文案和 `content_filter` 等结束原因。酒馆或代理若只留下通用错误，扩展无法推断原始原因。
  - **安全政策拒答或道歉**识别聊天补全的 `refusal` 字段和常见中英文拒答句式。文本识别依赖句式，普通剧情道歉可照常显示。
  - **空回复**识别聊天补全完成后没有文本、图片或工具调用的情况。可识别的政策拦截按相应开关处理。
- 四项共用最大重试次数和等待间隔。最大重试次数填 `0` 表示无限。默认依次等待 2、4、8 秒，此后每次等待 8 秒。接口要求等待更久时遵守 `Retry-After`。
- 重试会沿用原来的生成请求、连接和对话位置，用户消息只发送一次。等待期间可以用酒馆的停止按钮取消，切换聊天也会取消。
- 聊天补全启用拦截、拒答或空回检查时，流式回复会检查完再交给酒馆显示。超过 4 MiB 的流式回复会提前交回酒馆。仅开启限流检查时，仍按酒馆原本的流式方式显示，扩展检查 HTTP 错误和首个流式事件中的限流。

## 重试失败后切换 v2rayN 节点

适用于酒馆和 v2rayN 桌面版都运行在同一台 Windows 电脑的情况。手机只需打开酒馆。酒馆服务器在本机执行切换，其他共用 v2rayN 的程序也会受到影响。只允许酒馆管理员触发。

### 在酒馆服务器上安装

1. 使用 Node.js 24 和 Windows PowerShell 5.1。用同一个 Windows 用户、相同权限在同一个已解锁的交互桌面运行酒馆和一个 v2rayN。建议两者都以普通用户运行。保持 v2rayN 主窗口可见，选择目标订阅和其中一个订阅节点，清空搜索框。至少要有两个订阅节点。请勿在切换时操作窗口，切换会临时占用焦点。
2. 更新酒馆前端扩展。再将仓库 server 目录中的 [sillytavern-retry-proxy.mjs](server/sillytavern-retry-proxy.mjs) 和 [v2rayN.ps1](server/v2rayN.ps1) 一起复制到酒馆根目录的 plugins 目录，替换旧版同名文件。每次后端更新都需要重新复制。移除以前的 ST_RETRY_PROXY_BALANCER 环境变量，或在启动酒馆前显式设置 ST_RETRY_PROXY_MODE=v2rayN。
3. 将以下项合并到酒馆 config.yaml 中，保留其他设置，确认模型地址未被 requestProxy.bypass 排除。重启酒馆。

   ```yaml
   enableServerPlugins: true
   enableKeepAlive: false
   requestProxy:
     enabled: true
     url: socks5h://127.0.0.1:10808
   ```

4. 刷新酒馆，在「扩展 → 429 自动重试」勾选「重试失败后切换服务器代理」，连续失败的重试次数填 3，最大重试次数填 0 表示无限。首次生成不计入重试。第 3、6、9 次重试仍命中已启用的规则时立即尝试切换，下一次请求遵守原有间隔和 Retry-After。有限次数用尽后不再切换。

### 工作方式和排查

按 [v2rayN 7.20.4 的节点选择逻辑](https://github.com/2dust/v2rayN/blob/7.20.4/v2rayN/ServiceLib/ViewModels/ProfilesViewModel.cs) 设计。只读查询 guiConfigs 下的 guiNConfig.json 和 guiNDB.db，按当前节点所属订阅、已保存的 Sort 和数据库行顺序轮换，末尾回到开头。配置目录不在程序旁边时可设置 ST_RETRY_GUI_CONFIG 指向 guiConfigs。不会向浏览器发送节点信息。

Windows UI 自动化通过节点名称或地址筛选唯一结果，调用节点列表的回车操作。检查目标 IndexId 已保存及 10808 完成 SOCKS5 握手后才报告成功。该检查无法证明出口 IP 已经变化。没有可唯一匹配的节点时不会跨订阅查找。切换失败后继续用现有代理，每满一轮再尝试。桌面切换尚未在目标服务器实测，界面版本、权限和窗口状态均可能影响自动化。

查看酒馆终端的 [retry-proxy] 日志。VN_PROCESS 表示无法读取唯一的 v2rayN 进程，VN_WINDOW 或 VN_FOCUS 表示主窗口不可用，VN_CONTROLS 或 VN_ROW 表示界面控件或目标行无法识别，VN_FILTER_BUSY 表示搜索框已占用。确保 Windows 允许执行该本地 PowerShell 脚本。服务端测试命令为 `node tests/rotation.mjs`。

## 重试失败后切换 V2Ray 出站

以下仅适用于独立 V2Fly 路由组。使用上方 v2rayN 桌面模式时跳过本节。

### 服务端安装

1. 将仓库的 [`server/sillytavern-retry-proxy.mjs`](server/sillytavern-retry-proxy.mjs) 放到酒馆服务器的 `plugins/` 目录。只有酒馆管理员账号可以调用切换接口。
2. 给酒馆配置一个专用 V2Ray 入站和路由组。入站的 `tag` 可用 `st-socks`，该入站的路由规则用 `balancerTag: "st-egress"`。V2Fly v5 需提供 `api bi` 和 `api bo`，通过仅监听本机回环地址的 gRPC API 启用 `RoutingService`。建议路由组的 `selector` 只匹配一个主节点。插件按配置列表切换到其他出站；若路由组有多个候选且没有当前固定节点，插件会跳过切换。
3. 在启动酒馆的环境里设置以下变量。将示例路由组和出站名称换成 V2Ray 中实际存在的 `tag`，按希望的切换顺序填写。

   ```sh
   export ST_RETRY_PROXY_BALANCER='st-egress'
   export ST_RETRY_PROXY_OUTBOUNDS='["st-node-a","st-node-b"]'
   export ST_RETRY_PROXY_API='127.0.0.1:10085'
   export ST_RETRY_PROXY_V2RAY='/usr/local/bin/v2ray'
   ```

4. 在酒馆的 `config.yaml` 中启用服务器插件，并让模型请求经上述专用入站。下面以同一网络命名空间的本机 SOCKS 入站为例。保持 `enableKeepAlive: false`，以便切换后的请求建立新连接。模型地址需经该代理，避免被 `requestProxy.bypass` 绕过。修改后重启酒馆。

   ```yaml
   enableServerPlugins: true
   enableKeepAlive: false
   requestProxy:
     enabled: true
     url: socks5h://127.0.0.1:10808
   ```

切换修改指定路由组的运行时出站，会影响此后走同一个组的请求。V2Ray 重启后会恢复配置定义的路由。把这个组用于酒馆专用入站，便于保持其他应用的代理路线。若酒馆和 V2Ray 在各自的容器中，需让酒馆的插件进程可以从本机回环访问 V2Ray 的控制 API，例如共用网络命名空间。

[V2Fly 路由组控制命令](https://github.com/v2fly/v2fly-github-io/blob/master/docs/en_US/guide/command.md#inspect-or-override-a-balancer) · [酒馆服务器插件文档](https://docs.sillytavern.app/for-contributors/server-plugins/)

[SillyTavern 扩展文档](https://docs.sillytavern.app/for-contributors/writing-extensions/) · [Google Cloud 429 文档](https://cloud.google.com/vertex-ai/generative-ai/docs/error-code-429)
