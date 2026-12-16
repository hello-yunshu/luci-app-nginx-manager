# CFI 3.1.0 RC：纯云端最终修复与真实交付验收

> 本文替换旧版 `CFI-3.1.0-RC-cloud-delivery.md`。当前任务不是再开发一轮功能，而是完成最新审计所列少量修复、真实运行和交付验证。A3 不依赖生产签名私钥或已发布的生产软件源。

## 0. 基准、目标与授权

| 仓库 | 开发分支 | 最近审计 SHA |
|---|---|---|
| `hello-yunshu/luci-app-cloudflare-ip` | `trae/agent-cfi-phase3-convergence` | `91b4efd215e9905fa99327cf24d0e5a7ef5cec5e` |
| `hello-yunshu/yun-openwrt-packages` | `trae/agent-feed-mark-exec-intake` | `cd58dfc1fafa659421275007918613f129913947` |

启动先同步两仓 HEAD，核对工作区，保护已有工作。若后续提交已经修复某项，仅核实相应回归，不重复实现。上游最近 CI run `49778521148` 的 30 个 job 成功，四组 Mark SDK 构建成功；下游当前仅同步了源码锁，不能据此宣称签名源已经交付。旧 `8eb9c6f` 的 qualification 不可直接用于新源码。

冻结产品架构：Native → 安全 UID/GID Identity → 按需 Socket Mark → Unsupported。主包不硬依赖 Mark；可用 Native/Identity 时不下载安装、不使用、不额外分析 Mark。保留 Hosts Only、现有 Hosts 2×2 卡片、可信结果事务、Reuse、Rill、Adaptive。不要扩大身份借用范围、规则解析器、代理兼容矩阵或重构 UI。

本轮完全在云端；不连接用户本机、局域网或历史私有 VM。允许使用当前云端工具、公开上游、已授权 GitHub 开发分支和非发布 CI。允许子 Agent 并行，但主 Agent 统一最终 SHA、产物与证据。未经额外授权：不合并 main、不创建正式 Tag/Release、不发布生产 feed、不运行会自动发布的 workflow、不购买额外资源、不获取生产签名私钥。所有网络管理、代理和安装实验仅在隔离 guest 内进行。

## 1. 执行顺序和停止条件

1. 环境预检，尽快启动依赖获取及云端 OpenWrt 准备；与下列修复并行。禁止因为没有生产 feed 或生产私钥而停止 A3a/A3b。
2. 完成 B1–B4 定向修复及必要反例；冻结候选源码 SHA，完成精确版本构建。
3. 完成 A3a 正式构建运行验证、A3b 隔离签名源真实 LuCI 闭环，并完成下游实际构建与签名预演。优先 x86 IPK，其次 APK 及代表性回归。
4. 实测状态 RPC 性能、截取关键真实 UI；完成最终资格及文档证据。A3c 生产发布后验证明确留待授权。
5. 若遇不可消除的平台限制，按第 2 节列出实际错误与替代尝试，完成其余任务。未通过关键门禁就标注“代码修复完成、运行/交付资格待验证”，不得虚假宣称 ready。

达到门禁后结束开发；不要主动寻找新功能、做全仓重复审计或反复扩大测试矩阵。仅在实际失败时修复相关代码并重跑受影响门禁。

## 2. 云端环境及获取依赖

### 2.1 预检

记录实际 OS、架构、CPU、内存、磁盘、进程限制、可用工具、HTTPS/DNS、Git 权限、Actions artifacts 读取与非发布 workflow 执行权限。不得输出 token、私钥或完整环境变量。

```sh
uname -sm; id; cat /etc/os-release 2>/dev/null
getconf _NPROCESSORS_ONLN; free -m 2>/dev/null || true; df -h . /tmp
for x in git bash python3 jq awk curl make gcc go nft ip qemu-system-x86_64 qemu-img node npm ssh; do
  command -v "$x" || true
done
test -r /dev/kvm && test -w /dev/kvm && echo KVM-available || true
```

建议 Linux x86_64、4 vCPU、8 GB RAM、40–60 GB 磁盘（非硬门槛）。不足则串行运行、复用 SDK/基础 VM、优先复用 CI 产物。无 root、Docker、KVM 不等于无法测试；不要绕过云平台权限限制。

| 用途 | 必要或按需依赖 |
|---|---|
| 源码、测试 | git、Bash、Python 3、jq、gawk/coreutils、curl、CA、tar/gzip、ShellCheck；Node.js/npm 按仓库契约 |
| SDK 构建 | 匹配 OpenWrt SDK，make、gcc/g++、binutils、patch、rsync、unzip、xz、zstd、flex、bison、file；以实际 SDK prerequisites/CI 为准 |
| VM | qemu-system-x86、qemu-utils、SSH；guest 的 LuCI、uhttpd、rpcd、ubus、nftables、ip-full、tcpdump、主包依赖 |
| 真实 UI | Playwright/Chromium 或已有授权浏览器，按实际系统补库 |
| 真实签名源 | usign、IPK 索引生成工具、匹配版本 apk-tools、测试 CA/HTTPS 服务 |

Ubuntu/Debian 可按需 apt 安装上述工具（仅在具备权限时）。无 sudo 优先现有工具、用户目录可信预构建工具、官方 SDK 或非发布 CI，不执行不可信安装脚本。

### 2.2 获取 HomeProxy / sing-box（直接解决云端反馈）

优先复用仓库历史证据中的版本组合，而不是追求最新版：OpenWrt 24.10.8 x86_64、HomeProxy `26.300.08316~d72e293`、实际运行 sing-box `1.12.22`。历史报告不是当前验收结果。

- HomeProxy 上游源码：https://github.com/immortalwrt/homeproxy
- 上游 IPK 打包入口（先核对当前路径及所选 ref）：https://github.com/immortalwrt/homeproxy/blob/master/.github/build-ipk.sh
- sing-box 官方发行：https://github.com/SagerNet/sing-box/releases
- ImmortalWrt 固件/软件源：https://downloads.immortalwrt.org/
- OpenWrt 固件/SDK：https://downloads.openwrt.org/
- 历史环境与拓扑：`validation/PHASE3-REPORT.md`、`validation/phase3/proxy/HOMEPROXY-RESULTS.md`、`validation/phase3/rc-install/`。

获取路线依次为：匹配官方发行/软件源包 → 上游源码和匹配 SDK 构建 → 匹配 ImmortalWrt x86_64 固件与官方 feed 中的 HomeProxy（作为额外代表环境，不能冒充原版 OpenWrt 验收）。sing-box 可使用匹配软件包；如使用官方二进制，必须核对架构、运行依赖、实际启动路径/版本及 HomeProxy 服务集成，不能只复制文件即声称插件已运行。优先采用历史已验证版本，若不可获取则选择实际可验证的兼容组合，说明差异。记录来源、版本、校验和及实际进程版本；禁止跨固件/内核 ABI 混装 kmod 或从不明站点获取包。

不需要真实机场订阅或私人代理服务器。可在隔离 guest 使用受控真实 sing-box 上游与自有 TLS 端点建立测试网络。HomeProxy 必须实际启动并生成规则；手写 nft fixture 可用于底层反例，但不能代替真实插件验收。

### 2.3 获取 CFI 与 Mark 构建产物

官方 OpenWrt feed 没有 `cloudflare-ip-mark-exec` 是预期情况。该包属于本项目。

优先读取最终候选 SHA 的 GitHub Actions artifacts（先核对 workflow、run SHA、包身份、架构、格式与哈希）；不要等待正式 Release。若无权获取或 artifact 已过期，使用仓库 `package/cloudflare-ip-mark` 和主包源码、对应 SDK、现有 CI/Makefile 重新构建；可在开发分支运行获授权的非发布构建。主包与 Mark 必须来自同一个最终源码 SHA，记录 SHA256。旧包只能用于历史对照。不要把 TEST_ONLY 主包算作正式资产。

### 2.4 隔离 VM 与受控 HTTPS

以现有矩阵的 OpenWrt 24.10.8 x86/64（IPK）和 25.12.6 x86/64（APK）为先，版本若变化则核实实际矩阵。校验官方固件/SDK 校验和或签名。QEMU 优先 KVM，无 KVM 用 `-accel tcg` + user networking；按镜像选择磁盘/引导/网卡参数，预留充足 overlay 和临时空间。管理转发仅绑定 loopback，例如 SSH 2222、LuCI 8080；在 guest 核对实际接口、地址、路由及登录，不能假设转发即成功。可使用串口配置隔离网络。

宿主可启动受控 HTTPS 端点，通过 guest 可达的用户态网关（常见 `10.0.2.2`，实际验证）提供测试文件及测试 CA。保持 TLS 主机名与 CA 校验；需要真实测量流量命中 guest 的规则。历史 HomeProxy 默认私网地址集会绕过部分目的地址，测试时应选确实被拦截的受控目标；若必须调整隔离 guest 的私网测试规则，记录修改和恢复，明确该拓扑不代表默认配置。不要以未命中代理规则的测试证明 Mark 的必要性。

云端不能运行 QEMU 时尝试获授权的非发布 CI runner；不能运行浏览器时尝试已有无头浏览器/CI。若全部不可行，记录具体 URL 或命令（去除认证信息）、错误与退出码、资源限制、已尝试替代方式和最低所需能力。只完成源码/fixture/交叉编译的项目明确标记，不称实机 PASS。

## 3. B1–B4：本轮剩余定向修复

### B1. 诊断缓存生命周期及完整性（P1）

审计点：`cf-ip-auto-v2:795` 的 `cfip_write_mark_path_state`、`direct-path.sh:1071` 的 `cfip_dp_load_evidence`、`candidate-scope.sh` 的 `cfip_scope_select`；以最新代码定位为准。

- 保留普通 status 的轻量架构。当前 `mark-path.json` 主要在主动检查、缺组件、安装复检时更新，正常 Native/Identity/Mark 权威检查及测量终止/路径变化可能未同步。使最新有效完整检查能够更新诊断，明确失败/配置变化/范围失效；不改写历史可信测速或 Hosts 结果。
- 统一证据选择：较新的完整权威诊断可以取代较旧记录；较新的失败、范围无效、配置变化不得悄悄回退旧成功证据。不要无条件让旧 `mark-path.json` 永远压过新 run pool。区分完整范围与 selected-only/Reused/逐目标观测；后者不得冒充完整池。时间相同采用明确确定性顺序/代次，不额外引入数据库。
- 保存并恢复完整权威诊断结构：mode/reason/proven、UID/GID/identity kind/role、IPv4/IPv6 独立状态、代理识别依据、mark/mask、实际 scope ID/fingerprint、配置依据、检查时间。不得用当前时间刷新旧证据，不把缺失字段猜成成功。旧版记录可降级显示待检查。
- 配置变更（含影响候选来源/目标/范围的选项）、过期/异常时钟与损坏记录需明确标记；历史记录只能展示，安装前/测速前后仍执行当前完整权威检查。刷新状态不得执行完整 firewall/route 分析或远端软件包查询。
- 测试：旧失败→新完整成功、旧成功→新失败、主动新检查→旧 run、缺失/过期/配置不符、IPv4/IPv6/Identity 字段往返、Reuse 子范围不覆盖全池；检查正常成功后 UI 不需要用户再次确认旧范围。

### B2. Rill 延迟反馈调用契约（P1）

`run_v2` 目前把 pending feedback 放在完整池且 `CFIP_DP_PROVEN=true` 之后，绕过关闭或 Reuse 提前返回时仍可能长期不处理。现有 `candidate-rill.sh` 已提供逐目标权威检查与前后验证。

- 在适当且可达的运行阶段处理到期项，覆盖 Full、Reuse 命中、绕过关闭的既有策略；每轮最多按现有队列/预算处理一次。不借用主池的 proof 授权其他地址，不放宽直连保护或学习可比性条件。
- 对逐目标采样使用已有独立上下文/子进程方式，保证主池的 fingerprint、family、UID/GID、Mark、路由及导出变量不受污染；不修改学习算法、模型、Rill ABI。无可信路径的目标按原政策延迟或拒绝，不能形成错误反馈。
- 测试须实际覆盖 Full/Reuse/关闭绕过及未知路径的队列处理行为和主上下文，而不仅 grep 调用位置。

### B3. Mark 安装剩余事务边界（P1，关键安全门禁）

`mark-install.sh` 已有任务 ID、PID/boot ID/startTicks 和状态锁，但 worker 初始化 `cp "$request" "$CFIP_MARK_RUNTIME_DIR/task.json"` 仍有并发覆盖窗口；部分 `cfip_mark_set_phase` 的失败未阻断实际安装。

- 将任务创建、token 生成/消费与快照、worker 初始化、取消、恢复及关键阶段转换纳入一致的现有锁协议（避免嵌套死锁）。原子写文件，不允许旧 worker 覆盖新任务。若 token 消费/状态写失败，不继续 spawn 或执行；新任务必须有独立 generation。状态锁失败时不继续无锁写入。终态不可被陈旧更新覆盖。
- 调用包管理器前必须成功完成属于当前任务的 installing 状态转换，并统一复检：已应用配置、真实完整范围及 scope ID、freshness、实时 fingerprint、Native/Identity 不可用、Mark 静态适用、组件确实缺失、可信来源及包身份/ABI/空间。已装或恢复无需 Mark 时停止不必要安装并给准确诊断。不要仅以 UI 按钮隐藏为安全门禁。
- 保留固定来源、真实签名/哈希、TLS、用户确认、最小 RPC ACL；不新增任意 URL、命令或根权限入口。取消不打断正在进行的包管理器事务；未知事务先回读，不能盲目重装。
- 测试：取消后立刻新任务、旧 worker 延迟初始化、锁/状态写失败（断言包管理器零调用）、令牌并发/重放、组件期间已装、范围过期/变化、PID 重用。

### B4. 轻量轮询与 UI 状态（P1/P2）

- `cmd_status` 核心已改为读取缓存，保留该成果。`mark-task-status` 终态仍可能调用 `cfip_mark_context` 做权威检查；将其改为轻量任务/复检记录回读。首次页面加载、概览/Hosts 普通状态、安装轮询：零次全量防火墙解析、零次逐候选路由查询、零次远端软件包查询。主动检查、安装确认前后、实际测量继续执行权威检查。
- 修复缓存证据过期/缺失时的显示，保留可达的“检查候选范围”；检查成功后只轻量刷新，不重复执行权威检查。单一状态标题、四项摘要、必要操作、折叠诊断。等待范围、需组件、不可支持、安装中、复检失败应区分。已装但复检失败不诱导重复安装；Native/Identity 恢复时不让旧 Mark 错误抢占状态。
- 使用真实 LuCI 验证新旧证据与任务结果的回读、未保存设置保留、用户刷新页面后任务恢复。原生按钮/弹窗，真实下载大小和进度（未知则阶段文案）。不新增组件管理页面、不重做 Hosts。

## 4. A3 真实闭环：拆成三项，不能因 A3c 阻塞 A3a/A3b

### A3a — 正式候选包的真实安装与执行（本轮运行门禁）

1. 使用最终 SHA 的未修改正式主包与 Mark 包，在隔离 OpenWrt x86 guest 安装主包；起始无 Mark，验证 HomeProxy + sing-box 实际启动并生成透明代理规则。
2. 使用真实用户入口（LuCI 或产品 CLI `--path-check`，优先 LuCI）建立完整候选范围；不得注入 `status.json`、`mark-path.json`、候选文件或伪造 resolver。确认无执行器时不测速、不学习、不发布。
3. 通过真实 opkg/apk 安装正式候选 Mark 包，记录来源、包哈希与回读版本。这里可直接安装已校验构建产物，目的是验证正式包执行，并不证明正式一键安装。
4. 重新权威检查，再由用户主动启动真实 CFI Full 流程，完成 CFST、HTTPS、前后路径验证及可信结果事务。确认实际使用 `cfst-mark` 与 `cfip-mark-curl`，用真实规则计数、抓包/端点日志对照普通流量与 Mark 流量。测量对象与权威 scope 必须一致。
5. 在受控 HTTPS 端点完成实际下载阶段（不以 `-dd` 或普通 curl 下载冒充 CFST 下载测速），若产品支持该测试配置，记录文件长度/端点访问证据；若确实不能覆盖，标明实际未覆盖阶段。公网测试仅使用允许的少量请求，公网端到端质量另列，不将受控端点冒充公网。

### A3b — 隔离测试信任根下的一键安装（本轮运行门禁）

**真实签名不等于必须使用生产密钥。** 使用临时生成的 usign/匹配 APK 签名密钥，实际完成索引/包签名及验证。不得索取生产私钥、关闭验签、关闭 TLS、使用 `--allow-untrusted` 或绕过包管理器。

IPK 路线：
- 用 SDK/下游现有脚本为真实最终 Mark IPK 生成匹配的 `Packages`、`Packages.gz`、`Packages.sig`。按真实客户端契约签名正确的索引字节（核对代码和现有脚本，不猜签名对象）；使用 `usign` 生成临时密钥、签名、验证。确保索引中的包名、ABI、版本、架构、依赖、文件名、大小、SHA256 正确。
- APK 路线按当前 OpenWrt 25.12 对应 APK 格式及下游实际 `apk-tools` 构建/签名脚本生成真实已签名索引与包；不要拿旧 APK 格式假冒。普通系统依赖保持匹配官方可信源。
- 在隔离云端启动 HTTPS 测试源，临时测试 CA 与主机名校验正常；guest 仅信任测试公钥与相应 CA，测试私钥只留在临时签名环境。实际软件包下载、验签、哈希校验、包管理器安装均由产品路径完成。
- 当前 `mark-install.sh` 固定生产 feed URL、公钥 ID/哈希。可参考 `validation/phase3/rc-install/make-vm-test-copy.py`，但不要盲跑旧脚本：它曾修改空间上限，**本轮不允许修改空间限制**，通过扩容 overlay / tmp 解决。
- 允许另构明确标记 `TEST_ONLY` 的主包，或生成仅在隔离 guest 使用的测试副本。唯一允许差异是固定测试源地址/host、公钥 ID/哈希/测试公钥与测试 CA 信任配置，及明确 TEST_ONLY 标识。保留全部产品行为：范围、令牌、锁、签名、哈希、ABI、权限、版本/架构、空间、安全策略、CFST/HTTPS/事务逻辑。保存正式与测试版 diff 和 hash，断言差异白名单；不将测试信任根/地址或绕过入口提交进正式包。Mark 测量包应与 A3a 同一正式构建产物。

在全新无历史、无 Mark 的 guest 通过真实 LuCI 登录，执行：

`检查候选范围 → 判断确实需要 Mark → 获取可信安装信息 → 确认 → 下载 → 校验 → opkg/apk 安装 → 自动复检 → 用户主动运行完整测速`。

验证任务阶段真实、刷新后可恢复、无自动测速或代理/路由器重启。通过真实包回读、真实 HTTP/TLS 日志、规则/数据面证据证明安装后有效；不通过手动注入状态或预先安装 Mark 绕过流程。至少验证坏签名和错误哈希拒绝（IPK），APK 使用等价签名/身份篡改反例；不要无限扩大测试。失败必须阻止包管理器执行。优先 IPK 完整 HomeProxy + LuCI，APK 至少完成真实签名源安装及执行器预检；没有做完整 APK HomeProxy 流程就明确标记。

A3b 成功只能称 `PASS_TEST_TRUST` 或“隔离真实签名闭环通过”，不能称生产信任根/生产 feed 已验收。

### A3c — 正式 Yun 软件源一键安装（发布后门禁，当前 NOT_RUN）

生产 feed 尚未发布且生产私钥不应交给开发 Agent，这一项允许 `NOT_RUN / awaiting production feed publication`。不因 A3c 未发布而停止 A3a/A3b，不提前发布、不要求用户提供生产密钥。最终列出正式发布后在新 guest 验证生产信任链、源可达、索引匹配、真实下载安装及测速的步骤。

## 5. 下游软件源交付（非发布）

`yun-openwrt-packages` 保留现有 intake 分支；主包与 Mark 锁定同一最终 CFI SHA。核实实际源码获取、SDK 构建、产物收集、索引、签名与资格校验流程；不要只改 metadata 的 pending 字段。

按现有四项 Mark 矩阵实际构建/验证：24.10.8 IPK 与 25.12.6 APK，各 x86_64/aarch64_cortex-a53。复用现有工作流与 artifacts；优先真实下游构建及 x86 IPK/APK 真实安装，ARM64 如未实机运行标记 cross-build only。确认主包不硬依赖 Mark，旧架构/无匹配包显示准确。用临时测试密钥完成真实索引预演，与 A3b 共享同一套工具/证据，不重复造系统。

保存 build evidence、包哈希、软件包身份、索引条目及验签结果。qualification 只依据实际证据提升，不绕过 guard，不虚报运行状态。正式 feed 仍不得发布。

## 6. 性能与视觉验收

- 同一 guest、同一资源、同一候选规模（空、128、512；必要时双栈）测真实 `ubus`/RPC status 与 mark-task-status（活动和终态），记录数次耗时中位数及高位值、候选数、完整 resolver/路由/远端调用次数。能获取上一基准就做同环境对比，否则报告最终绝对数据与调用次数，不混用历史机器数据。普通状态应零全量解析、零逐候选路由、零远端软件包查询；合理资源下约 1 秒为工程目标，不作为 TCG 绝对承诺。权威检查保持安全，不能为性能跳过实际候选。
- 真实 LuCI / 浏览器截图：首次待范围、已通过无需 Mark、需组件、确认弹窗、下载/安装、复检成功与失败；至少实际 Bootstrap、375/1440px，Aurora 浅/深及 Vantage 有匹配可信主题资源时做关键抽查。保存原始 PNG、主题版本、尺寸及对应 RPC/任务记录。无需全主题全状态全断点组合；无真实主题资源标明。Hosts 只做必要无回归抽查。
- OpenClash、PassWall/PassWall2 已有代表模式证据，针对本次状态/Rill 变化做必要回归，优先一个真实无 Mark 流程；不可获得插件时如实记录，不重新扩大兼容面。

## 7. 最终交付及资格门禁

- 两仓最终开发分支、确切 SHA、变更摘要、CI run/artifact 链接、最终包哈希；旧资格不得冒用。最终源码变更后重跑受影响 CI、qualification、evidence manifest 和 release dry-run（仅非发布流程）。
- 真实运行报告：A3a、A3b、A3c 分列；记录 OS/内核/代理版本、实际命令与输出、scope/fingerprint、任务与包回读、抓包/计数器/端点日志、最终事务证据。记录测试信任配置 diff、正式/测试包 hashes、实际签名验证；不上传私钥、token 或认证信息。
- 下游四组实际构建、签名索引预演与资格状态，真实 x86 安装；性能表、关键 PNG，必要 README/Wiki 更新（区分测试与生产，不保证全模式兼容）。
- 云端可能销毁：精简日志与截图归档到已授权的仓库验证目录或 Actions artifacts，提供可访问引用与 SHA256；不得只留临时绝对路径或大体积私密数据。保留必要复验命令。
- 发布前 ready 条件：B1–B4 修复及关键回归通过，A3a/A3b 实际闭环（至少代表性 x86 IPK 完整流程，APK 签名安装及预检单列）、轻量 RPC 实测、下游真实构建与签名预演、最终 SHA qualification/dry-run 完成。未达成则准确列为阻塞/未验证，不用 CI、fixture 或旧截图冒充。
- A3c 单独等待授权：上游正式发布最终候选 → 下游锁定同一正式 SHA、实际构建/资格校验 → 使用生产 CI 的既有签名与发布机制同步 feed → 新 guest 生产一键安装 smoke test。当前只交付步骤，不执行正式发布。

## 8. TRAE Goal 启动词（可直接复制）

请以 Goal 模式执行本文件 `CFI-3.1.0-RC-cloud-final-acceptance.md`，同步两个开发分支最新 HEAD，以上述审计 SHA 为增量基准。本轮纯云端，不依赖任何本地设备。先准备 QEMU/KVM 或 TCG、匹配 SDK、真实 HomeProxy/sing-box、浏览器与隔离签名源，环境依赖按第 2 节执行；同时完成 B1–B4 小范围修复。

此前反馈“官方 feed 无 Mark、生产源未发布、生产 usign 私钥不可得”只阻塞 A3c，不阻塞 A3a/A3b。HomeProxy/sing-box 走官方发行或源码构建；Mark 使用最终 SHA 的真实 CI artifact 或 SDK 构建。A3a 用未修改正式候选包真实运行；A3b 使用临时测试签名密钥、真实索引、HTTPS 和系统包管理器，可生成仅替换必要信任配置的 TEST_ONLY 主包，禁止修改其他行为或安全门槛。必须通过真实 LuCI 从无历史、无 Mark 开始完成检查、确认、下载、验签、安装、复检及主动测速；禁止注入状态。A3c 保留为发布后 NOT_RUN，不索取生产私钥、不提前发布。

修复诊断缓存更新/失效/完整字段、Rill Full/Reuse/绕过关闭的延迟反馈、Mark worker 初始化与任务状态锁及关键阶段失败阻断、终态轻量轮询。完成实际下游四组构建、真实签名索引预演、x86 IPK/APK 验证、真实 RPC 性能与关键 LuCI 截图，最终 SHA 对应 qualification/evidence manifest/release dry-run。冻结架构，不增加功能，不重构 Hosts，不重复已通过且未受影响的验证。

若环境不可用，按文件记录具体 URL/命令、错误、退出码及替代路线，先完成其他任务，明确剩余实际运行门禁；不得仅以云端缺生产私钥为理由停止。交付两仓 SHA 与可访问证据，完成即停止。暂不合并 main、不创建正式 Tag/Release、不发布生产源、不触发自动发布、不购买资源。自主执行，无需逐阶段确认，超出授权事项除外。
