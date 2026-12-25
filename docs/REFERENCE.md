# Nginx Manager 使用与配置参考

[返回项目首页](../README.md)

## 功能特性

### 站点管理

支持四种站点模式，覆盖常见使用场景：

| 模式 | 说明 |
|------|------|
| **反向代理** | 将请求转发到后端服务，支持 WebSocket、自定义代理头 |
| **静态文件** | 托管本地文件，自动生成 `try_files` 规则 |
| **自定义配置** | 直接编写 server 块，完全自由 |
| **重定向** | 301 永久重定向到目标地址 |

每个站点支持：
- 多个 listen 端口（含 SSL）
- 自动 HTTP→HTTPS 跳转
- gRPC 透传（gRPC Path + gRPC Backend Address）
- 站点级 HSTS（max-age 自定义）
- 独立的访问日志与错误日志控制
- 一键启用/禁用，禁用后配置文件保留但不会被 nginx 加载
- 站点复制（一键复制已有站点配置）

### SSL 证书管理

- **手动上传** — 粘贴证书和私钥内容，自动存储并设置权限
- **自签名生成** — 一键生成自签名证书，适合内网测试
- **ACME 自动签发** — 基于 OpenWrt `acme`，支持 HTTP-01 Webroot、HTTP-01 Standalone 与 DNS-01 验证
- 证书到期检测，30 天内自动标记为「即将过期」

### 实时日志

- 在线查看访问日志和错误日志
- 支持按站点筛选
- 关键词过滤，快速定位问题
- 最多显示 500 行，防止浏览器卡顿

### 配置安全机制

所有配置变更都经过安全流程：

```
修改 UCI 配置 → 生成 nginx conf → nginx -t 测试 → 通过则 reload → 失败则自动回滚
```

- **自动回滚** — 配置测试失败时，自动恢复到上一个可用状态
- **危险编辑模式** — 高级用户可开启，直接编辑 nginx.conf 和模板文件
- **配置预览** — 保存前可预览将要生成的 nginx 配置

### 备份与恢复

- **自动备份** — 每次配置变更前自动创建备份（可关闭）
- **手动备份** — 随时创建快照
- **差异对比** — 查看当前配置与备份之间的 diff
- **一键恢复** — 恢复后同样经过 `nginx -t` 验证，失败自动回滚
- **自动清理** — 超过最大备份数时自动删除最旧的备份

### 核心配置

通过可视化界面调整常用参数，无需手动编辑配置文件：

- `client_max_body_size` — 请求体大小限制
- `large_client_header_buffers` — 大请求头缓冲区数量和大小（默认 `4 8k`），覆盖 OpenWrt 模板的 `2 1k`；过小会导致带长 Cookie 的请求被 nginx 直接返回 400，可能使 WebSocket 连接失败
- `keepalive_timeout` — 长连接超时
- `gzip` — 压缩开关，启用时对齐 OpenWrt `uci.conf.template` 的 `gzip_vary on` 与 `gzip_proxied any`
- `server_tokens` — 版本信息显示
- `sendfile` — 零拷贝传输
- `http2` — HTTP/2 开关（nginx 1.25.1+ 用 `http2 on;` 指令）
- `http3` — HTTP/3 (QUIC) 开关，需 nginx 编译 QUIC 支持
- `ssl_stapling` — OCSP Stapling（仅自定义证书，ACME 证书因 Let's Encrypt 官方停用 OCSP 不支持）
- `ssl_buffer_size` — SSL 缓冲区大小

## 使用指南

### 快速上手：创建一个反向代理站点

1. 进入 **服务 → Nginx Manager → Sites**
2. 点击 **Add** 创建新站点
3. 填写配置：
   - **名称**：`myapp`
   - **模式**：反向代理
   - **Server Name**：`app.example.com`
   - **Proxy Pass**：`http://127.0.0.1:8080`
   - **Listen**：`443 ssl`（如需 HTTPS）
   - **SSL 证书**：选择已添加的证书
4. 点击 **Save** — 系统自动生成配置、测试并重载

### 添加 SSL 证书

1. 进入 **Certificates** 页面
2. 选择 **上传证书**、**生成自签名** 或 **自动 (ACME)**
3. 上传模式：粘贴 fullchain 和 privkey 内容
4. ACME HTTP-01 Webroot：域名需解析到路由器，公网 80 端口需可访问
5. ACME HTTP-01 Standalone：由 acme.sh 临时监听 80 端口；签发时需确保 80 端口未被 nginx/uhttpd 占用
6. ACME DNS-01：选择 DNS API hook（如 `dns_cf`），填写对应 `KEY=VALUE` 凭据；支持通配符证书，不要求公网 80 端口
7. 证书会自动存储到 `/etc/nginx/certs/luci-manager/<id>/`

### 查看日志

1. 进入 **Logs** 页面
2. 选择日志类型（访问/错误）
3. 可选选择站点并填写过滤关键词
4. 日志会自动加载；点击 **Refresh** 可手动重读
5. 点击 **Clear** 会清空当前选择的日志文件内容

### 高级编辑

如需直接修改 nginx 配置文件：

1. 进入 **Core Config** 页面
2. 开启 **危险编辑模式**
3. 页面底部会出现文件编辑器，可直接编辑 `nginx.conf` 和 `uci.conf.template`
4. 编辑后保存 — 系统自动测试，失败则回滚

> ⚠️ 危险编辑模式下，Core Config 页面的可视化编辑将被禁用。

## 项目结构

```
root/
├── etc/
│   ├── config/nginx_manager                    # UCI 配置文件
│   └── uci-defaults/90-luci-app-nginx-manager  # 首次安装初始化脚本
├── usr/
│   ├── libexec/rpcd/nginx_manager              # RPC 后端（47 个 API 方法）
│   ├── sbin/nginx-manager-gen                  # 配置生成与部署工具
│   └── share/
│       ├── luci/menu.d/                        # LuCI 菜单注册
│       └── rpcd/acl.d/                         # RPC 权限控制

www/luci-static/resources/
├── nginx-manager/
│   ├── file-icons.svg                          # 文件图标
│   ├── nginx-manager.css                       # 全局样式
│   └── utils.js                                # 共享工具函数
└── view/nginx-manager/
    ├── overview.js                             # 总览仪表盘
    ├── sites.js                                # 站点列表
    ├── site-edit.js                            # 站点编辑路由（复用 site-form）
    ├── nginx-manager/site-form.js             # 共享站点表单（页面 + 弹窗）
    ├── certificates.js                         # 证书管理
    ├── files.js                                # 文件管理器
    ├── logs.js                                 # 日志查看器
    ├── core-config.js                          # 核心配置编辑（含危险编辑）
    └── backups.js                              # 备份与恢复
```

## 架构设计

```
┌──────────────┐     ubus/rpcd     ┌──────────────────┐     UCI      ┌──────────────┐
│  LuCI 前端    │ ──────────────→  │  rpcd 后端        │ ──────────→ │  UCI 配置     │
│  (8 个 JS 视图)│ ←──────────────  │  (47 个 API 方法)  │ ←──────────  │  nginx_manager│
└──────────────┘     JSON 响应      └──────────────────┘              └──────┬───────┘
                                                                            │
                                                              nginx-manager-gen
                                                                            │
                                                                   ┌────────▼────────┐
                                                                   │  nginx conf 文件  │
                                                                   │  (conf.d/luci-manager/)
                                                                   └────────┬────────┘
                                                                            │
                                                                 nginx -t → reload
                                                                  (失败则回滚)
```

**数据流**：

1. 前端通过 `ubus call nginx_manager <method>` 调用 rpcd 后端
2. 后端读写 UCI 配置（`/etc/config/nginx_manager`）
3. 变更后调用 `nginx-manager-gen apply` 生成配置并部署
4. 生成器从 UCI 读取配置，输出到 `/etc/nginx/conf.d/luci-manager/`
5. 自动执行 `nginx -t` 验证，通过则 reload，失败则回滚到备份

## UCI 配置参考

### global section

| 选项 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | boolean | 1 | 是否启用管理器 |
| `ssl_required` | boolean | 1 | 是否要求 SSL |
| `managed_dir` | string | `/etc/nginx/conf.d/luci-manager` | 生成的配置文件目录 |
| `cert_dir` | string | `/etc/nginx/certs/luci-manager` | 证书存储目录 |
| `backup_dir` | string | `/etc/nginx-manager/backups` | 备份存储目录 |
| `auto_backup` | boolean | 1 | 变更前自动备份 |
| `test_before_reload` | boolean | 1 | 重载前测试配置 |
| `reload_after_save` | boolean | 1 | 保存后自动重载 |
| `advanced_mode` | boolean | 0 | 高级模式 |
| `dangerous_core_edit` | boolean | 0 | 危险编辑模式 |
| `max_backups` | integer | 10 | 最大备份数量 |
| `client_max_body_size` | string | — | 请求体大小限制 |
| `large_client_header_buffers` | string | 4 8k | 大请求头缓冲区数量和大小（覆盖模板的 2 1k） |
| `keepalive_timeout` | string | — | 长连接超时 |
| `gzip` | boolean | 0 | 压缩开关 |
| `server_tokens` | string | — | 版本信息显示 |
| `sendfile` | boolean | 0 | 零拷贝传输 |
| `access_log` | string | — | 访问日志路径 |
| `error_log` | string | — | 错误日志路径 |
| `ssl_session_cache` | string | — | SSL 会话缓存 |
| `ssl_session_tickets` | string | 1 | SSL 会话票据 |
| `ssl_session_timeout` | string | — | SSL 会话超时 |
| `ssl_stapling` | string | — | OCSP Stapling（仅自定义证书） |
| `ssl_buffer_size` | string | — | SSL 缓冲区大小 |
| `custom_ssl_directives` | string | — | 自定义 SSL 指令 |
| `http2` | boolean | 1 | HTTP/2 开关 |
| `http3` | boolean | 0 | HTTP/3 (QUIC) 开关 |
| `security_headers` | boolean | 1 | 安全响应头 |
| `core_config_initialized` | boolean | 0 | 核心配置是否已初始化 |

### site section

| 选项 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `name` | string | — | 站点名称（用于文件名） |
| `mode` | enum | `reverse_proxy` | `reverse_proxy` / `static` / `custom` / `redirect` |
| `server_name` | string | — | 域名 |
| `enabled` | boolean | 1 | 是否启用 |
| `listen_addr` | string | — | 监听地址 |
| `listen_port` | string | 80 | 监听端口 |
| `proxy_pass` | string | — | 后端地址（反向代理模式） |
| `root` | path | — | 文件根目录（静态模式） |
| `index` | string | `index.html` | 默认首页文件 |
| `websocket` | boolean | 0 | 启用 WebSocket 代理（自动设置升级头，未配置 `proxy_read_timeout` 时默认 3600s） |
| `proxy_type` | string | `http` | 代理类型：`http` / `grpc` |
| `grpc_path` | string | — | gRPC 路径 |
| `grpc_pass` | string | — | gRPC 后端地址 |
| `custom_proxy_headers` | string | — | 主 Location 内的持久化自定义指令（保留旧选项名以兼容已有配置） |
| `redirect_https` | boolean | 0 | HTTP→HTTPS 自动跳转 |
| `redirect_http_port` | string | — | HTTP 跳转监听端口 |
| `redirect_owner` | boolean | 0 | 显式指定由本站点提供该域名和端口的 HTTP→HTTPS 跳转（仅 `redirect_https=1` 时生效） |
| `redirect_target` | string | — | 重定向目标地址（重定向模式） |
| `proxy_host` | boolean | 1 | 传递 Host 头 |
| `proxy_xff` | boolean | 1 | 传递 X-Forwarded-For 头 |
| `proxy_xfp` | boolean | 1 | 传递 X-Forwarded-Proto 头 |
| `proxy_xri` | boolean | 1 | 传递 X-Real-IP 头 |
| `ssl_cert` | string | — | 关联的证书 ID |
| `ssl_protocols` | string | — | SSL 协议（站点级） |
| `ssl_ciphers` | string | — | SSL 加密套件（站点级） |
| `hsts_max_age` | string | — | HSTS max-age（空=默认 31536000，0=禁用） |
| `access_log` | boolean | 0 | 启用访问日志 |
| `error_log` | boolean | 1 | 启用错误日志 |
| `custom_server_block` | string | — | 自定义 server 块内容（自定义模式） |
| `proxy_connect_timeout` | string | — | 代理连接超时（最短 5s，需带单位如 `10s`/`1m`） |
| `proxy_read_timeout` | string | — | 代理读取超时（最短 5s；WebSocket 站点留空默认 3600s） |
| `proxy_send_timeout` | string | — | 代理发送超时（最短 5s，不要只填 `1`，无单位按秒计） |

### 多站点共用域名与 HTTP 跳转归属

同一域名可以在不同端口上配置多个 HTTPS 站点，但 80/HTTP 跳转的 `server_name`
只能由一个站点提供。生成器会先归一化端点（域名转小写并去掉末尾点，端口去掉前导零并默认
80，监听地址中的方括号和通配地址 `''` / `*` / `0.0.0.0` / `::` 统一视为 `*`），再为
该端点选择唯一的跳转归属：

- 显式勾选 `redirect_owner`（`1`）的启用站点优先；多个站点同时勾选会给出告警。
- 未显式指定时，由同一端点候选中 section ID 字典序最小的站点提供跳转（因此站点顺序不影响结果）。
- 其他站点跳过跳转块并记录告警，列表中 HTTP Redirect 列会显示 `Skipped: <归属站点>`，
  提示已被其他站点占用；显式归属冲突在保存时会被 rpcd 拒绝。
- 真实站点（包括普通站点和已启用 custom 站点）已经占用的端点会被预留，跳转候选不会抢占；
  站点间重复的 `server_name` 也会按归一化端点给出告警。
- 若要指定跳转目标端口，请在对应站点里显式设置 `redirect_http_port`，或关闭其他站点的自动跳转。
- 开启 `redirect_https` 且配置了 `ssl_cert` 的站点还会在 HTTPS server 块内生成
  `error_page 497 =301 https://$host:$server_port$request_uri;`，因此误发到 HTTPS 端口的明文
  HTTP 请求会跳到同一端口的 HTTPS 地址。若 `redirect_http_port` 留空或填其它端口，会额外生成
  单独的 HTTP 跳转 server 块；若填成与 `listen_port` 相同的端口，则只保留同端口跳转，不再生成
  重复的 server 块。关闭 `redirect_https` 后两种跳转都会移除。

`nginx-manager-gen redirect-plan` 可输出当前每个站点的跳转计划（`section`、`state`、`owner`），
状态包括 `active` / `skipped` / `conflict` / `same_port` / `no_ssl` / `missing_cert` / `none`。

### 生成器边界与证书安全

- custom 站点通过受限解析提取顶层 `server {}` 的直接 `listen` / `server_name` 作为端点预留，
  不解析注释和嵌套 `location`；若 custom 内容包含 `include` 或无法识别 `server` 块，会记录告警，
  但不会展开 include 内部声明的端点（属于已知边界）。
- 站点引用的 `ssl_cert` 必须指向存在的证书节且类型合法，否则生成中止并报错，避免把坏引用留到
  `nginx -t` 阶段；历史配置中不合法的证书路径（相对路径、含空白、分号、引号、花括号或控制字符）
  会在生成时回退为默认证书目录并记录告警，不会写入 nginx 配置。

## 命令行工具

`nginx-manager-gen` 是配置生成器，也可独立使用：

```sh
nginx-manager-gen generate              # 从 UCI 生成所有配置文件
nginx-manager-gen apply                 # 生成 + 测试 + 重载（失败回滚）
nginx-manager-gen render <section>      # 预览指定站点的生成配置
nginx-manager-gen redirect-plan         # 显示 HTTP→HTTPS 跳转归属计划（制表符分隔）
nginx-manager-gen test                  # 执行 nginx -t
nginx-manager-gen backup                # 手动创建备份
nginx-manager-gen --status              # 获取 nginx 运行状态（JSON）
nginx-manager-gen --check-env           # 检查运行环境依赖（JSON）
nginx-manager-gen --test-config         # 测试配置并记录结果（JSON）
nginx-manager-gen --reload              # 重载 nginx（JSON）
nginx-manager-gen --restart             # 重启 nginx（JSON）
nginx-manager-gen --start               # 启动 nginx（JSON）
```

> 概览页的「最近配置测试」显示最近一次校验结果（`pass` / `fail`，悬停可看时间）。
> 每次 `apply` / `reload` / `restart` / `start` 或手动「Test Config」都会更新，
> 结果持久化在 `/etc/nginx-manager/last-test`，重启后依然可见。

## 构建

[发布工作流](../.github/workflows/release.yml) 使用 x86_64 SDK 构建 OpenWrt 24.10 IPK 和 25.12 APK。推送到 `main` 时检查 `VERSION` 与 `PKG_RELEASE` 对应的发布是否存在，也可在 Actions 手动运行工作流。
