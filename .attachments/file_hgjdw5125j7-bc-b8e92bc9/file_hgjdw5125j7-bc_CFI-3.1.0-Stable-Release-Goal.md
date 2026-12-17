# CFI 3.1.0 正式发布与双仓库分支收敛 · TRAE Goal

## 1. 授权与完成目标

请以 Goal 模式执行。本文取代旧任务中暂不合并、暂不发布的限制。本次明确授权在以下两个仓库内完成必要修复、提交和推送、处理相关 PR、合并 main、通过现有受信工作流发布 CFI 3.1.0 正式版及对应生产软件源、执行生产验收、清理已安全吸收的分支。完成全部可执行工作，持续跟踪远端任务至终态。不要只给计划或停在创建 PR。

| 仓库 | 主候选分支 | 上轮审计 HEAD |
|---|---|---|
| hello-yunshu/luci-app-cloudflare-ip | trae/agent-cfi-phase3-convergence | 81868729abe6c353a860804b1e3bfccc4cf06304 |
| hello-yunshu/yun-openwrt-packages | trae/agent-feed-mark-exec-intake | 46746cbd614e896213ca4e0f4ef6f2c3cf3112c7 |

上轮产品候选为 06488134b41c8119611041dbfef7e35760a01a10。先读取实时状态、AGENTS.md 和各仓库工作流，基准 SHA 仅用于比较。以两个仓库 main 为最终维护分支。不得强推 main、改写已发布 tag、跳过保护规则、伪造审批、导出生产私钥、改变无关项目的发布版本或丢弃独有工作。只发布 CFI 3.1.0，沿用已有包修订策略。下游是统一软件源，不给它套用 CFI 版本或另发同名 Release。

## 2. 先识别自动发布入口

1. 记录两个仓库默认分支、远端所有 heads 与 SHA、开放 PR、草稿、评审线程、保护规则、合并队列、在途 Actions、现有 tag/Release、生产索引及最后成功部署 ID。保存到任务外部证据目录，避免发布后再提交验收文件触发新发布。检查本地未提交文件，使用干净 worktree。
2. 检查 GitHub 身份及 contents、pull requests、issues、Actions dispatch、部署环境权限。云端需要 Git、gh、Bash、jq、Python 3、Node/Playwright、OpenWrt SDK 或可用的 Actions runner、QEMU 和对应 guest。签名及部署使用仓库已有受保护 CI。缺权限时明确卡在哪个操作，继续独立工作。
3. 上游 .github/workflows/release.yml 当前监听 main 的 CI 成功事件，按 HEAD 与首父差异判断发布范围。非文档变更可能直接发布。上游成功还会尝试向下游发出 upstream-release。下游 .github/workflows/build.yml 的定时任务和 repository_dispatch 可能自动发布。重新核实实际 YAML、默认分支和受信事件条件。把首个可发布的 main 合并当成正式上线操作。
4. 若目标正式版已存在，核对 tag 解引用 SHA、Release、资产、校验和与生产索引。完全匹配则跳过已完成阶段，继续补验收和清理。若版本身份冲突，停止覆盖操作并报告，不擅自改为 3.1.1、不移动 tag、不删除重发。若已存在未完成的同 SHA 运行，优先恢复该运行。
5. 记录发布前回退点，确认可通过既有机制恢复上一份已签名、已验证的 Pages 部署。检查定时刷新与并发部署，防止旧任务晚到覆盖新结果。不全局关闭保护或无关工作流。

## 3. 盘点分支，先在候选分支收敛 PR

本次查询发现上游开放 PR #63、#64，均名为 deps(rill): sync qualified Runtime contract。下游查询时无开放 PR。执行时重新分页列出全部 PR 和分支。

- 上游重点核对 automation/rill-qualified-76801e7006bab69ec766、automation/rill-qualified-baa3af2fa3d0f5ee837e、codex/hosts-only-safety-fixes、trae/agent-8c3ed454dfaa26d2、trae/agent-38a61e7f7a8e6e03、trae/agent-cfi-phase3-convergence、yunshu/main-rill-diagnostics。
- 下游重点核对 trae/agent-cf600cfb330bff39、trae/agent-feed-mark-exec-intake。实时新增分支也要分类。
- 对每条分支检查 merge-base、独有提交、实际文件差异、补丁等价性、关联 PR 和 CI。分类为已合并、等价吸收、有价值待整合、过期被替代、独立且应保留。禁止单凭名称、时间或 ahead/behind 删除。
- 对 #63/#64 比较真实依赖 SHA、版本、资格来源、迁移证据、兼容扩展字段与当前消费者契约。不可仅按 PR 编号选新版。选择通过资格和消费者精确 SHA CI 的兼容更新，保留独有改动。两者都过期则说明当前替代证据。若都不兼容，保留已验证契约，不为清空列表引入未经验证依赖。
- 逐条解决有效评审意见和冲突。优先将必要改动合入同一个上游发布候选，避免将多个依赖 PR 分别合进 main 造成重复发布。需要时以候选为目标建集成 PR，或按仓库规则吸收等价补丁并保留原作者与来源。不得借此规避评审。已吸收、重复、被替代的 PR 在替代提交落地后留言说明依据和链接再关闭。尚有独有价值的 PR 保留并列明原因。
- 复用现有发布 PR 或创建候选到 main 的 PR。下游单独处理。发布前变更仅限必要内容，不重做 Hosts/页面，不重构 Rill、不扩大 Mark 支持架构。

## 4. 收尾两项验收缺口

在 validation/phase3/rc-install/browser-install.cjs、install-verdict.cjs 和 tests/browser-install-verdict.cjs 附近定向修复。

1. 上轮可复现 validateHashEvidence({present:true,errorCode:'package_hash_mismatch'}) 返回 ok。改为明确要求真实负例任务已启动、任务 ID 一致、phase=failed、错误码匹配、installed 严格为 false、无冲突版本或安装回读。禁止把字段缺失归一为 false。缺证据 NOT_RUN，冲突 FAIL，均不得以成功退出。
2. 禁止依据 mtime 自动复用其他构建结果。用显式同批 run 清单关联正负例、guest、包名/版本/架构、候选 SHA、真实包摘要、测试信任根与各自任务 ID。反例索引中的故意错误哈希须和真实包摘要分开记录。正、负任务 ID 各自验证，无需相同。
3. 从原始 mark-info 确认快照或实际确认请求关联获批 scopeId，与同一安装任务最终 confirmed.scopeId 逐一比较。启动回包缺字段可以从绑定确认信息恢复。任一侧无法证明时不得 PASS。不得以终态自身填充两侧。优先只改验收端，不新增产品权限或输出令牌。
4. 补测缺字段、错误类型、跨运行/旧版本、错误 SHA、错任务、单侧缺范围与范围冲突。保留原 16 项回归及成功用例。执行 mark-path-evidence.sh、mark-install-security.sh、mark-scope-selection.sh、browser-install-verdict.cjs 和仓库要求的 CI。确认 403/uci 拒绝仅限明确失效的旧会话，关键流程出现权限错误必须失败。
5. 用修复后的判定逻辑回放已存真实证据。缺少绑定信息时仅重跑受影响的测试，不能补造历史数据。若新依赖或产品输入发生变化，重建并重测相应候选。仅验证脚本或文档变化时记录包输入等价性，仍须满足发布工作流对最终 SHA 和制品来源的要求。

## 5. 版本与合并前预演

- 检查 VERSION、package-version.mk、两个包 Makefile、scripts/package_identity.py、资格清单、CHANGELOG、README 与实际发布通道。版本已是 3.1.0 时避免重复提升。确认正式 channel 为 stable，tag 由 python3 scripts/package_identity.py --field tag 解析。保留既有 Mark ABI 和包修订策略。校验已发布同名同修订包是否发生内容冲突。
- 准备中文发布说明，概述仅 Hosts、测速绕过、可选 Mark、HomeProxy/sing-box、升级与回退、支持矩阵和已知限制。准确区分受控 TLS 功能测试、真实公网吞吐、ARM 交叉构建和实际运行。禁止把 TEST_ONLY 文件、临时信任根或调试配置打入正式包。
- 下游先在候选分支以不可变上游候选 SHA 预演，核对 src.lock 和 metadata/source-lock.json 对 CFI 主包及 Mark 的双重锁定。核对其他软件包来源没有意外漂移。工作流若自动刷新锁，检查运行实际使用的锁及构建证据。不把预发布候选锁提前部署到生产。
- 上轮缺口为 24.10.8 IPK 与 25.12.6 APK 各五个额外架构的主包，合计十个缺项。按实时支持矩阵补齐，包括 aarch64_cortex-a76、aarch64_generic、arm_cortex-a7_neon-vfpv4、mipsel_24kc 及矩阵列出的其余目标。按现有流水线处理 all/noarch 复用，不伪造架构或跨 ABI 复制二进制。Mark 仍限 x86_64 和 aarch64_cortex-a53 的 IPK/APK 四项。
- 对经过审核、允许执行的下游候选运行 build.yml，显式 scope=all-required、publish=false。先确认该 ref 可安全预演且不会写生产。需要时使用隔离 runner 按同等输入预演。执行完整 assemble_feed、依赖解析、版本/架构、签名正反例、包哈希、索引、资格和发布内容差异校验。完整装配必须退出 0，不能以 available-only、静态检查、删行或放宽门禁替代。确认旧软件包不会意外从统一源消失。
- 上游候选 CI 和必要消费者 CI 必须对应最新候选 SHA。待所有 required checks、评审与预演通过，核对 main 未漂移。若自动更新或合并队列改变输入，重新检查受影响部分。未满足门禁时禁止让 main 自动发版。

## 6. 合并 main 与正式发布

按实际触发链执行。保持单一发布路径，避免手工和自动流程竞跑。

1. 如果下游 main 必须预先具备 APK 校验修复或接收逻辑，拆出仅含必要流程修复、仍保持原生产锁的 PR，验证后先合并。确认自动接收时能同时锁定主包与 Mark，无法保证则先修复该门禁。严禁先把候选锁作为生产版本上线。
2. 上游最终发布 PR 通过后，按仓库允许的合并策略合入 main。记录 PR、合并 SHA、首父差异和制品输入。此后不插入其他 main 提交。等待 main CI 成功，跟踪 release.yml 的同 SHA qualification、不可变标签检查、制品上传及 Release 创建。
3. 完全沿用现有正式发布流程。确认 tag 指向本次实际 main 发布提交，Release 非 draft、非 prerelease，按 stable 策略标为 Latest。核对公开资产名称、大小、校验和、包元数据与对应 CI run。发现工作流漏触发先排查过滤条件和身份，不用空提交、手工标签或另建 Release 绕过资格。
4. 跟踪 upstream-release 事件、下游自动刷新提交、PR、构建和部署。下游最终双锁必须指向已发布 tag 解引用的不可变 SHA。如自动化已正确落地，核对后关闭被替代的候选 PR，不再重复合并旧锁。若自动接收未完成，更新下游候选锁、解决冲突、完整预演后按规则合入 main。
5. 检查下游实际部署使用的 commit、锁、资格、索引和签名。若自动部署未触发，确认不存在并发运行且最终 main 已通过完整资格，再调用既有 build.yml，明确使用 scope=all-required、publish=true。只用既有生产 CI 签名。等待 Pages 部署成功并回读线上内容，不能把触发成功视为部署成功。
6. 如果上游已经正式发布但下游失败，明确记录部分发布。保留上游不可变资产，优先修复下游并恢复同一版本交付。生产源异常时通过既有回退流程恢复上一个已验证部署，复查可用性。产品包本身需要修正时报告后续修订建议，不覆盖 3.1.0 或擅发其他版本。

## 7. A3c 正式生产验收

本次已授权发布，A3c 应在源上线后执行。使用全新的云端 OpenWrt x86_64 guest，无 TEST_ONLY、无测试 CA、无临时公钥、无旧任务与 Mark，不修改用户家中设备。

- 使用正式发布主包、生产源和发行版内置信任配置，核对真实 HTTPS 地址、索引、签名、架构、版本、依赖、包哈希和 Mark ABI。禁止关闭 TLS/验签、直接注入成功状态或用本地手装 Mark 代替一键安装。
- 24.10.8 IPK 上运行 HomeProxy/sing-box，构造确需 Mark 的受控环境，记录普通代理对照。经 LuCI 检查范围、确认、下载、验签、安装、复检、刷新、主动 CFST 和 HTTPS 测量。核对任务 ID、确认范围、实际安装版本、路径证据与结果持久化。若只走 Native/Identity，单列结果并继续验证 Mark。
- 25.12.6 APK 至少完成生产源索引验签、真实安装及预检，按产品支持情况验证 LuCI。24.10.8 验证合法旧包升级和配置保留。无合法旧 APK 时如实记录升级 NOT_RUN。ARM 无运行环境则只声明交叉构建和签名校验。
- 生产源只做正常读取及安装。篡改签名、坏哈希用例只在隔离测试源进行。记录脱敏证据，不上传私钥、会话、确认令牌或完整个人配置。

## 8. 分支清理与最终交付

发布与验收稳定后再次分页读取两个仓库全部分支、PR 和自动化任务。目标是每仓只保留 main。逐个复核远端 SHA 未变化、已合并或补丁等价、有替代提交、无独有工作、无开放 PR/依赖及活动任务，再删除已吸收的远端临时分支并清理本地跟踪引用。自动化生成分支先核对关联 workflow，防止误删新候选。不得删除默认分支、发布 tag、受保护分支、他人 fork 或未收敛工作。记录删除前 SHA 和恢复方式。若有必要保留的例外，明确列出，不宣称仅剩 main。

最终用中文给出以下清单，附可打开的 GitHub 链接。

1. 两仓 main 最终 SHA、上游正式 tag 及其 SHA、下游实际双锁、生产部署 ID。
2. 所有 PR 的编号、处置、依据，所有分支的原 SHA、合入位置、删除或保留原因。
3. 新增回归、完整矩阵、资格检查、CI、Release、签名、Pages、A3c 的实际状态与原始证据链接。
4. 正式 Release 下载入口、生产源地址、升级与回退说明，已知限制及未完成项。
5. 分别回答上游是否正式发布、下游是否生产可用、A3c 是否通过、两个仓库是否只剩 main。状态使用 PASS、FAIL、BLOCKED、NOT_RUN 或仅交叉构建。不得将阶段性成功概括为全部完成。

## 9. 启动词

请以 Goal 模式执行，完整读取 CFI-3.1.0-Stable-Release-Goal.md。本次授权在 hello-yunshu/luci-app-cloudflare-ip 与 hello-yunshu/yun-openwrt-packages 处理 PR、收敛分支、合并 main，正式发布 CFI 3.1.0 和生产软件源并完成 A3c。先核对自动发布触发链，处理 #63/#64，修复两项验收缺口，完整预演通过后再合并。跟踪 CI、Release 和 Pages 至终态，验收后清理已安全吸收的分支，目标为两仓仅保留 main。不要覆盖已有标签、跳过门禁或丢弃未合并工作。最终交付发布链接、双仓 SHA、PR 和分支处置清单及生产验证结果。

