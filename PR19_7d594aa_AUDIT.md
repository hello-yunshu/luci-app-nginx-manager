# PR #19（HEAD `7d594aa`）全量审计报告

- 审计对象：`hello-yunshu/luci-app-nginx-manager` PR #19，HEAD `7d594aa653d83c2371f85d713ed5f1b13ea5ed98`，base `main` `fe746e1`，15 个 commit，24 个文件改动（+1987 / -244）。
- 方式：独立 detached worktree `/tmp/pr19-wt` 检出 `7d594aa`；只读审计，未改代码、未 push。工作区 `/workspace/luci-app-nginx-manager-63jusphk` 代码未动。
- 本地验证环境：Linux 主机（非 OpenWrt）+ `unshare -rm` 临时挂载 tmpfs 到 `/etc`，用仓库同款方式抽取脚本函数并替换 `uci`/`json`/`nginx`/`config_foreach` 为 shell 桩。**这些不是 OpenWrt 实机或 SDK 运行环境，涉及实机的项目均单列 NOT VERIFIED。**
- CI 证据来源：GitHub Actions API/日志（run 50367842242、50367842264、50367842391；探针 PR #20 run 50367094536），以及 PR 构建产物 `.ipk`/`.apk`。

---

## 0. 结论先行

**不建议合并/发布 PR #19。**

1. **阻断级安全发现**：`get_file_readonly`（读 AC L 已授权的 RPC）存在路径穿越，可读取受管目录之外任意文件（实测读到 `$MANAGED_DIR/../secret.txt`，符号链接同样绕过）；`set_file_dangerous` 同样未规范化路径（开启 `dangerous_core_edit=1` 时可越界写）。这与“ACL 收紧、read 收敛”的目标直接冲突，且 `handle_list_files` 被本次 PR 新加入 read ACL，可枚举任意目录（只拦 `/proc` `/sys` `/dev`）。
2. **UI 门禁红灯**：`real-luci-ui` 在 HEAD 上失败（只走到 `overview` smoke，未跑矩阵）。探针 PR #20（`main` 基线 + 仅诊断脚本）以完全相同日志失败，**确认是基线环境漂移而非本 PR 插件回归**（LuCI `26.342.72844` / uhttpd `r6` / `/ubus/` 无响应），但按门禁规则仍不能算通过，UI 矩阵属于 **NOT VERIFIED**。
3. **修复声明与实现不一致**：`postinst` 新装仍写 `max_backups='5'`、缺失时补 `'20'`，不是声明的 10；`postrm` 对 `/etc/nginx` 之外的自定义 `managed_dir` 不清理生成文件；“模板逐字节还原”在成功生成/卸载路径上会丢失原缩进（回滚路径本身逐字节一致）。
4. **两个阻断（生成失败/回滚）本身复现通过**：空 `MANAGED_DIR` 新进程注入、`BUILD_DIR` 不可写、逐站点失败、`sync` 删除失败四种场景下，旧站点、`00-global.conf` 与 `uci.conf{,.template}` 均逐字节保留（见第 1 节）。

---

## 1. 阻断项复现与回滚验证

验证脚本：`/tmp/audit-pr19/test_gen.sh`（抽取 `nginx-manager-gen` 函数；在 `unshare -rm` 中挂载 tmpfs 到 `/etc` 以使用真实硬编码路径 `/etc/nginx/uci.conf{,.template}`；`uci`/`config_foreach`/`nginx` 为桩）。所有对比使用 `find -type f | sha256sum` 对受管目录（含 `sites/old.conf`、根下 `keep.conf`、`00-global.conf`）和 `/etc/nginx/uci.conf.template`、`/etc/nginx/uci.conf` 做前后逐字节比较。

运行命令：

```bash
bash /tmp/audit-pr19/test_gen.sh
```

| 编号 | 场景 | 结果 | 原始关键输出 |
|---|---|---|---|
| T1 | 直接 `MANAGED_DIR=""` 调 `snapshot_managed_dir` | 拒绝 | `snapshot_managed_dir rc=1 (rejected)` / `PRE_APPLY_SNAPSHOT=''` |
| T2 | 新进程：进程初始 `MANAGED_DIR=''`，`load_global_config` 解析后 `BUILD_DIR=/proc/...` 不可写 | 生成失败，旧树+模板逐字节保留 | `INITIAL_MANAGED_DIR=''` / `FRESH_RC=1` / `BYTE_IDENTICAL=YES` / `ERR Failed to create build directory /proc/nginx-manager-fresh-13823` |
| T3 | `apply_config`，`BUILD_DIR=/proc/...` 不可写 | 返回 `generate_failed`，旧树+模板逐字节保留 | `apply_rc=1 out=... {"success":false,"error":"generate_failed"}` / `BYTE_IDENTICAL=YES` |
| T4a | 对照：直接 `generate_all` 逐站点失败（`broken` 缺 `server_name`） | 确实已改写模板（证明 T4 回滚有效） | `generate_all_rc=1`；模板变为 `#managed-by-nginx-manager client_max_body_size 1m;` 等 |
| T4 | `apply_config` 逐站点失败 | 返回 `generate_failed`，旧树+模板逐字节保留（模板恢复原缩进） | `apply_rc=1 out={"success":false,"error":"generate_failed"}` / `BYTE_IDENTICAL=YES`；回滚后模板为 `    client_max_body_size 1m;` |
| T5 | `sync` 删除失败（先成功删除 `keep.conf`，再让 `sites/old.conf` 的 `rm -f` 失败） | 返回失败，部分删除后回滚逐字节保留 | `generate_with_rollback_rc=1` / `INJECTED_RM_FAIL: -f /etc/nginx/conf.d/luci-manager/sites/old.conf` / `ERR Failed to remove stale configuration ...` / `BYTE_IDENTICAL=YES` |

T5 原始 `rm` 调用顺序（证明是在 `sync` 中已经部分删除后失败，且回滚恢复到 `keep.conf`、`old.conf`）：

```text
RM: -rf /tmp/nginx-manager-build-test
RM: -f /etc/nginx/conf.d/luci-manager/keep.conf
INJECTED_RM_FAIL: -f /etc/nginx/conf.d/luci-manager/sites/old.conf
RM: -rf /tmp/nginx-manager-build-test
RM: -rf /etc/nginx/conf.d/luci-manager/00-global.conf /etc/nginx/conf.d/luci-manager/disabled /etc/nginx/conf.d/luci-manager/sites
RM: -rf /tmp/nginx-manager-preapply.13797
BYTE_IDENTICAL=YES
```

说明：

- T5 的 `rm` 失败是通过 shell 包装器对单一路径注入的（非 root 且在可写目录下无法用 POSIX 权限只让某一个文件 `unlink` 失败）；这是逻辑注入，不是实机文件系统故障。
- 仓库现有 `tests/gen-rpc-behaviour.sh` 覆盖了 `cp` 覆盖目录失败，但**没有 `sync` 阶段 `rm -f` 失败用例**，建议补入。
- `load_global_config` 在 `uci get managed_dir` 为空或缺失时会回退默认 `/etc/nginx/conf.d/luci-manager`，因此“空变量拒绝生成”由 `generate_with_rollback()` 先解析配置 + `snapshot_managed_dir()` 防空值双重兜底；真正经 `generate`/`apply` 入口不会把空值带进快照。

---

## 2. 发现的问题（按严重级）

### F1【阻断 / 高】`get_file_readonly` 路径穿越可读任意文件；`set_file_dangerous` 同源可写；`handle_list_files` 新开放任意目录枚举

- 位置：
  - `root/usr/libexec/rpcd/nginx_manager:1934-1969`（`handle_get_file_readonly`，`case "${file_path}" in ... "${MANAGED_DIR}"/*` 后直接 `cat "${file_path}"`）
  - `root/usr/libexec/rpcd/nginx_manager:1972-2014`（`handle_set_file_dangerous`，同样用原始 `file_path` 匹配 `${MANAGED_DIR}/*` 后写入）
  - `root/usr/libexec/rpcd/nginx_manager:1331-1370`（`handle_list_files` 仅拒绝 `/proc` `/sys` `/dev`）
  - `root/usr/share/rpcd/acl.d/luci-app-nginx-manager.json:5-13`（read 仍含 `"/": ["list"]`；`list_files` 在 read ubus 列表第 33 行被本次 PR 新加入）
- 复现命令：`bash /tmp/audit-pr19/test_rpc_acl.sh`（抽取 rpcd 函数 + 本地 uci/json 桩）
- 原始输出（节选）：

```text
=== case 1: get_file_readonly path traversal ===
content=TOP-SECRET-CONTENT-42
path=/tmp/tmp.Hc1SsrYfQN/managed/../secret.txt
=== case 2: get_file_readonly symlink inside managed dir -> outside ===
content=TOP-SECRET-CONTENT-42
path=/tmp/tmp.Hc1SsrYfQN/managed/link.conf
=== case 3: get_file_readonly direct non-managed path ===
error=path not allowed
=== case 4: delete_file traversal ===
error=path not allowed
error=path not allowed
secret still present: yes
=== case 5: list_files outside managed tree ===
group=trae
name=file.txt
owner=trae
path=/tmp/tmp.Hc1SsrYfQN/outside
perms=644
size=2
type=file
=== case 6: set_file_dangerous path traversal write ===
result=ok
victim now=OVERWRITTEN-BY-TRAVERSAL
```

- 影响：
  - ACL 的 `read` 授予了 `ubus nginx_manager get_file_readonly`，rpcd 以 root 运行；路径含 `../` 或受管目录内符号链接即可读 `/etc/shadow`、私钥等任意文件。即使 `managed_dir` 是默认值，穿越也成立。
  - `set_file_dangerous` 在 `dangerous_core_edit=1` 时同样可越界覆盖文件；无权限前置则受该开关限制。
  - `handle_list_files` 本次 PR 加入 read ACL，只拦 `/proc` `/sys` `/dev`，可列 `/root`、`/etc` 等目录的文件名、属主、权限、大小。
  - 另外 `MANAGED_DIR` 来自 UCI，未做规范/白名单校验；若被设为 `/etc`，`handle_save_file` 的 `/etc/nginx|...|"${MANAGED_DIR}"/*` 判断会把 `/etc/*` 视为允许写入范围（同一 ACL 写角色又拥有 `uci nginx_manager` 写权限）。
- 最小修复：
  1. 在 `handle_get_file_readonly` / `handle_set_file_dangerous` 入口统一走 `resolve_file_manager_path`（或同等 canonicalize）后再做 allowlist 判断，拒绝 `..`、拒绝符号链接目标越界、要求 `[ -f ]` 且为普通文件；
  2. 对 `managed_dir`/`cert_dir`/`backup_dir` 做固定根目录校验（如必须位于 `/etc/nginx/...` 或明确允许的目录），拒绝 `..` 和根目录 `/etc` 这类过宽值；
  3. `handle_list_files` 同样收敛到允许目录（`/etc/nginx`、受管目录、`/etc/nginx-manager`、`/var/log/nginx`），并移除 ACL 中不需要的 `"/": ["list"]`；
  4. 增加针对 `../`、符号链接、`managed_dir` 篡改的 RPC 行为用例。
- 结论：必须修复后才可合并。本次 ACL 静态检查确认已无 `exec` / `remove`（见第 3 节），且 `delete_file`/`mkdir_file`/`rename_file` 的路径规范化校验有效；但上述读/写入口把 ACL 收紧绕开了。

### F2【中】新装 `postinst` 仍把 `max_backups` 设为 5 / 20，与“统一为 10”不符

- 位置：`Makefile:130`、`Makefile:144-146`、`Makefile:155`（`rm -f /etc/uci-defaults/90-luci-app-nginx-manager`）
- 证据：
  - 源码 `root/etc/config/nginx_manager:10`、`root/etc/uci-defaults/90-luci-app-nginx-manager:29,44`、`root/etc/init.d/nginx_manager:16`、`README.md:231`、`backups.js:59` 全部是 `10`。
  - 实际构建产物 `ipk/control.tar.gz ./postinst-pkg` 仍是：

```text
uci set nginx_manager.global.max_backups='5'
...
changed=0; uci -q get nginx_manager.global.max_backups >/dev/null 2>&1 || { uci set nginx_manager.global.max_backups='20'; changed=1; }; ...
rm -f /etc/uci-defaults/90-luci-app-nginx-manager
```

- 影响：全新安装时 `postinst` 先创建 `global` 段并写 `5`；随后缺失检查不会命中（因为已有值），且 `uci-defaults` 被删除，最终用户得到 5 而非文档/默认值 10；若用户已有 `global` 但缺 `max_backups` 则补成 20。PR 描述“`max_backups` 统一为 10”不成立。
- 最小修复：将 `Makefile:130` 与 `Makefile:145` 都改为 `10`；建议把 `postinst` 与 `uci-defaults` 的默认值逻辑合并到单一来源，避免再次漂移；补一个检查 `postinst` 默认值的契约测试。

### F3【中】`postrm` 对 `/etc/nginx` 之外的自定义 `managed_dir` 不清理，生成文件残留

- 位置：`Makefile:206-218`（`case "$dir" in /etc/nginx/*) ;; *) continue ;; esac`），以及 `Makefile:202-205` 注释明确承认不处理 `/etc/nginx` 外路径。
- 复现：`bash /tmp/audit-pr19/test_postrm.sh`（使用构建产物中实际 `postrm`，在 userns tmpfs `/etc` 中运行，UCI 为桩）
- 原始输出（节选）：

```text
########## P1: default managed_dir (UCI missing) ##########
stub exists: no
generated global exists: no
generated site exists: no
non-managed keep exists: yes
disabled exists: no
template markers left: 0
########## P2: custom managed_dir=/etc/nginx/conf.d/custom ##########
custom stub exists: no
default stub exists: no
custom site exists: no
custom dir exists: no
########## P3: custom managed_dir outside /etc/nginx (/tmp/outside-managed) ##########
outside files remaining:
/tmp/outside-managed/00-global.conf
/tmp/outside-managed/keep.txt
/tmp/outside-managed/sites/out.conf
template markers left: 0
########## P4: custom managed_dir=/etc/nginx/sites-managed ##########
custom under /etc/nginx site exists: no
custom dir exists: no
########## P5: upgrade must preserve files ##########
generated site still exists: yes
template markers still: 1
```

- 影响：自定义 `managed_dir` 位于 `/etc/nginx` 之下（含 `conf.d/*`、`sites-managed`）时清理与桩删除均正常，`upgrade` 也正确跳过；但位于 `/etc/nginx` 之外（如 `/srv/nginx-managed`、`/tmp/...`）时卸载后 `00-global.conf`、`sites/*.conf` 全部残留，与 PR 声称“postrm 清理受管文件”不完全一致。代码注释的理由是“所有权无法安全证明”，但文件头已有生成标记，且路径来自本包 UCI。
- 最小修复（二选一）：(a) 在配置/RPC/生成入口限制 `managed_dir` 必须位于 `/etc/nginx` 下；(b) 在 `postrm` 对来自 UCI 的 `managed_dir` 做路径校验（拒绝 `..` 等）后，同样按生成标记清理其顶层/`sites`/`disabled` 文件，而不是仅限 `/etc/nginx/*`。并补自定义路径卸载用例。

### F4【中】恢复/回滚路径吞掉删除失败并固定上报 `rolled_back=1`

- 位置：
  - `root/usr/libexec/rpcd/nginx_manager:2163-2184`，尤其 `2181: rm -rf "${MANAGED_DIR:?}"/* 2>/dev/null || true`
  - `root/usr/libexec/rpcd/nginx_manager:2228-2238`（`restore_pre_restore_state` 不检查三个 restore 调用及 `nginx -t` 的返回值）
  - `root/usr/libexec/rpcd/nginx_manager:2266-2325`（各失败分支无条件 `json_add_string "rolled_back" "1"`）
- 影响：`restore_backup` 失败后即使预恢复快照恢复失败（例如目录只读、删除失败），接口仍告诉前端已回滚；`restore_managed_dir_from_backup` 删除旧文件失败时直接继续覆盖，可能留下不在备份中的陈旧文件。PR 只修了 `sync` 删除失败传播，未修恢复路径同类问题。
- 最小修复：`restore_managed_dir_from_backup` 删除失败应返回非 0（至少对 `rm -rf` 的结果检查）；`restore_pre_restore_state` 逐步检查并返回成败；各调用点根据实际结果填写 `rolled_back`（失败时给明确错误而不是固定 1）。

### F5【中/低】ACL 读范围残留：`"/": ["list"]` 仍开放；`list_files` 未受限（已并入 F1 的越权证据）

- 位置：`root/usr/share/rpcd/acl.d/luci-app-nginx-manager.json:6`、`:33`
- 现象：PR 描述“read 收敛到 `/etc/nginx`、`/etc/nginx-manager`、`/var/log/nginx`”，但 `read.file` 仍保留根目录 `/` 的 `list`；同时 `list_files` 被新加到 read ubus 列表，而实现只挡 `/proc` `/sys` `/dev`。二者叠加使 read 角色可枚举根目录与任意非系统目录。
- 证据：见 F1 `case 5`；ACL 静态输出：

```text
read file scopes: ['/', '/etc/nginx', '/etc/nginx/*', '/etc/nginx-manager', '/etc/nginx-manager/*', '/var/log/nginx', '/var/log/nginx/*']
```

- 最小修复：不必要时删除 `"/": ["list"]`；`handle_list_files` 加路径白名单；用 ACL 静态测试断言 `read.file` 不含 `/` 且 `list_files` 只接受受管根目录。

### F6【低】模板改写/卸载还原不是逐字节；缩进丢失（回滚路径不受影响）

- 位置：`root/usr/sbin/nginx-manager-gen:1166-1172`（`s|^[[:space:]]*|#managed-by-nginx-manager |` 把行首空白替换为标记）；`Makefile:180-187`（postrm 用 `sed 's/#managed-by-nginx-manager //g'` 还原）
- 复现：`bash /tmp/audit-pr19/test_postrm.sh` 的 P6：

```diff
--- orig.template
+++ restored.template
@@ -1,4 +1,4 @@
 http {
-    client_max_body_size 1m;
+client_max_body_size 1m;
     keepalive_timeout 60s;
 }
```

- 影响：`apply`/`generate` 失败时预快照 `cp -a` 回滚是逐字节精确的（T2-T5 已验证）；但**成功生成后**模板被改写为去除缩进的行，卸载时 `sed` 还原只删标记，无法恢复原始缩进/字节。若要满足“卸载还原模板”或“预快照/模板逐字节”的严格含义，这是缺口（语义上 nginx 一般不受影响）。
- 最小修复：标记改为保留原缩进的方式（例如在行首加 `#managed... ` 而不是替换空白，或单独记录原行），或生成前把原模板备份并与 postrm 恢复关联；补逐字节回归测试。

### F7【低】`site-edit` 改用 `get_file_readonly` 后，文件不存在/被拒绝时显示空编辑器而不是提示

- 位置：`www/luci-static/resources/view/nginx-manager/site-edit.js:562-567`
- 现象：`handle_get_file_readonly` 对缺失/不允许路径返回 JSON `{ "error": ... }`（不是 RPC 错误），`callGetFileReadonly(...).then(function(result) { configEditor.setContent((result && result.content) || ''); })` 会把 `error` 情况也解析为成功并设为空内容；旧实现 `fs.read` 失败会进入 `.catch()` 显示“Config file not found…”。
- 最小修复：在 `.then` 中判断 `result && result.error` 并抛出/显示对应错误。

### F8【低 / 门禁风险】快速失败诊断可能造成慢环境误报并遮蔽矩阵回归；诊断信息未落入 report

- 位置：`tests/real-luci-ui-visual.cjs:70-130`、`:458`
- 评估：
  - **不会产生假绿**：smoke 失败会抛错并令进程退出非 0，矩阵不会继续，符合“不能算通过”。
  - **可能误报（假红）**：smoke 在 `domcontentloaded` 后固定 `waitForTimeout(3000)` 判断是否仍在 `Loading view`（第 77 行），而正式 `capture()` 使用 20 秒 `waitForFunction`（约第 228 行）；慢 runner/冷缓存下可能把正常的视图加载判为失败。
  - **可能遮蔽后续真实回归**：smoke 在矩阵前失败即终止，所有后续路由/主题/视口的矩阵行都不会产生（本次 PR 只跑了 `overview` smoke，53 秒即结束），因此若同时存在其它视图的真实回归，CI 无法区分或覆盖；`SMOKE_DIAG` 只打印到 stdout，未写入 `report.json`/抛出的 Error，失败归因依赖人工看日志。
  - **本次失败确为环境问题**：`SMOKE_DIAG` 显示 `loaded:false`、`ubuspath:"/ubus/"`、`ubusStatus:"AbortError: signal is aborted without reason"`（5 秒超时），且同一环境/Baseline 探针 PR #20 完全相同（见第 5 节）。
- 建议：smoke 改用与 `capture()` 相同的等待条件/超时；在矩阵前增加独立环境探针并输出 `BLOCKED(environment)` 状态，与产品回归区分；将 `diag` 写入 report artifact；修复环境后仍需完整矩阵结果才能算通过。

---

## 3. ACL 越权尝试汇总

命令：`/tmp/audit-pr19/test_rpc_acl.sh` + Python 遍历 ACL。

- **exec / remove 检查**：ACL 中未发现 `exec` 或 `remove`（脚本遍历无输出）；`files.js` 也不再调用 `fs.exec`/`fs.remove`，改用 `chmod_file`/`mkdir_file`/`rename_file`/`delete_file` RPC。
- **路径穿越**：
  - `delete_file`：`$MANAGED_DIR/../secret.txt`、直接 `/tmp/...` 均返回 `error=path not allowed`；`resolve_file_manager_path` 先 `readlink -f` 再校验，删除受管根 `/etc/nginx` / `MANAGED_DIR` 也会拒绝（既有测试通过）。
  - `get_file_readonly`：**失败**，`../` 与符号链接均可读受管外文件（F1）。
  - `set_file_dangerous`：**失败**，`dangerous_core_edit=1` 时可越界写（F1）。
  - `list_files`：**失败**，可枚举任意非 `/proc|/sys|/dev` 目录（F1）。
- **非受管路径**：`delete_file` 拒绝；`get_file_readonly` 直接非受管路径拒绝，但经 `../` 绕过；`list_files` 不拒绝。
- **ACL 静态范围**：read 为 `/`(list) + `/etc/nginx*` + `/etc/nginx-manager*` + `/var/log/nginx*`；write file 为 `/etc/nginx*` + `/etc/nginx-manager*`；无 `exec`。UI 使用的 45 个 `nginx_manager` RPC 方法全部包含在 ACL 中（无缺失，但上述危险方法也被包含）。

---

## 4. `postrm` 对自定义 `managed_dir` 的覆盖

见 F3 与第 2 节 P1–P6 原始输出，结论：

| 场景 | 模板标记 | include 桩 | 生成文件 | 目录 |
|---|---|---|---|---|
| 默认 `/etc/nginx/conf.d/luci-manager` | 清除 | 删除 | 删除（保留非标记用户文件） | 空时 rmdir |
| 自定义 `/etc/nginx/conf.d/custom` | 清除 | 删除 custom 桩与历史默认桩 | 删除 | 空时 rmdir |
| 自定义 `/etc/nginx/sites-managed` | 清除 | 无桩可删 | 删除 | 空时 rmdir |
| 自定义 `/etc/nginx` 之外（如 `/tmp/outside-managed`） | 清除 | 不涉及 | **全部残留** | 残留 |
| `postrm upgrade` | 保留 | 保留 | 保留 | 保留 |

P1 中 `non-managed keep exists: yes` 说明非生成文件不会被误删（符合预期）；但 `postrm` 也仅匹配 `*.conf` / `sites/*.conf` / `disabled/*.conf.disabled`，不清理证书、备份等（未见声明要清理，风险低）。

---

## 5. 版本与 CHANGELOG / 产物一致性

- `VERSION` = `1.8.14`；`Makefile:13` `PKG_RELEASE:=1`；构建产物：
  - `luci-app-nginx-manager_1.8.14-r1_all.ipk`（control `Version: 1.8.14-r1`）
  - `luci-app-nginx-manager-1.8.14-r1.apk`（文件名匹配；apk 为 v3 格式，本机 tar/gzip 无法直接展开，未能校验内部元数据）
- 安装后脚本版本替换：`ipk` 内 `nginx-manager-gen` 为 `SCRIPT_VERSION="1.8.14"`；`utils.js` 为 `FOOTER_VERSION = '1.8.14-r1'`。
- CI `check-version` 日志：`New version detected: v1.8.14-1`（job 155386576457 success）。
- 资产命名与既有 release `v1.8.13-1`（`..._1.8.13-r1_all.ipk`、`...-1.8.13-r1.apk`、`sha256sums.txt`）一致；PR 的 release/build 发布 job 被 skip，未生成 `sha256sums.txt`、无 `qualification.json`/签名链路（该仓库当前 workflow 本身无这些文件）。
- **CHANGELOG**：仓库没有 `CHANGELOG*` 文件（`grep -R` 无结果）；`release.yml` 的 Release body 是固定模板，不随 1.8.14 更新变更列表。因此“版本与 CHANGELOG 一致性”无法核对（**N/A / 流程缺口**）；发布前建议补 CHANGELOG 或至少在 release notes 列变更。
- **不一致项**：`postinst` 的 `max_backups` 5/20 与文档/默认值 10 不一致（F2）。

---

## 6. PR CI 逐 job 审计（HEAD `7d594aa`）

PR checks：`gh pr checks 19 --repo hello-yunshu/luci-app-nginx-manager`；API：`actions/runs?head_sha=7d594aa...` / `actions/runs/{id}/jobs`。

注意：`pull_request` workflow 实际 checkout 的是 `refs/pull/19/merge`（日志显示 `5724a53 Merge 7d594aa... into fe746e1`），即 PR merge ref；PR head 为 `7d594aa`，两者在 base 未前进时内容一致。

| 层级 | Workflow / run | Job / check | 结论 | 证据/说明 |
|---|---|---|---|---|
| check/job | PR Build run `50367842391` | `Script contracts` (155386617259) | **pass** | 11s；log 末 `generator and rpc behaviour tests passed` |
| check/job | PR Build run `50367842391` | `Build ipk (v24.10.5)` (155386617988) | **pass** | 18m36s；产物 `luci-app-nginx-manager_1.8.14-r1_all.ipk` 下载成功 |
| check/job | PR Build run `50367842391` | `Build apk (v25.12.0)` (155386618038) | **pass** | 20m13s；产物 `luci-app-nginx-manager-1.8.14-r1.apk` 下载成功 |
| check/job | Build and Release run `50367842242` | `Script and behaviour tests` (155386575611) | **pass** | 8s；同一套本地测试通过 |
| check/job | Build and Release run `50367842242` | `check-version` (155386576457) | **pass** | 5s；输出 `New version detected: v1.8.14-1` |
| check/job | Build and Release run `50367842242` | `Build ${{ matrix.pkgtype }} (${{ matrix.branch }})` (155386731736) | **skipped（不算通过）** | 0 steps，`github.event_name == 'pull_request'` 条件跳过 |
| check/job | Build and Release run `50367842242` | `release` (155386732959) | **skipped（不算通过）** | 0 steps，非 PR 条件跳过 |
| check/job | Real LuCI UI Gate run `50367842264` | `real-luci-ui` (155386575737) | **FAIL** | 53s；smoke overview 失败，详见第 7 节 |
| run 级 | Build and Release run `50367842242` | run conclusion `success` | **不能等同于发布门禁通过** | 仅两个测试类 job 真正执行，build/release 被 skip；真实打包由 PR Build run 承担 |
| run 级 | PR Build run `50367842391` | run conclusion `success` | pass | 3 个 job 全部执行并通过 |
| run 级 | Real LuCI UI Gate run `50367842264` | run conclusion `failure` | **fail** | 唯一的 UI 实机门禁失败 |

本地复核（与 CI 一致）：`bash tests/log-stderr-bounded.sh`、`bash tests/gen-rpc-behaviour.sh`（20 项 ok）、`sh -n ...`、`shellcheck -s sh -S error ...`、`node --check` 全部通过（shellcheck rc=0）。但本地测试为 stub 环境，不能替代实机。

---

## 7. `real-luci-ui` 失败与探针 PR #20 证据

### 7.1 PR #19 失败证据（job 155386575737，run 50367842264）

日志文件：`/tmp/ci-logs/pr19-real-ui.log`（由 `gh api .../actions/jobs/155386575737/logs` 下载）。

1. 环境安装时升级了在线 feeds 最新版：

```text
Upgrading luci-base on root from 26.205.85413~cac97ed to 26.342.72844~3e7785d...
Upgrading luci-theme-bootstrap on root from 26.205.85413~cac97ed to 26.342.72844~3e7785d...
Upgrading uhttpd on root from 2025.07.06~7e64e8ba-r5 to 2025.07.06~7e64e8ba-r6...
Package rpcd (2025.09.01~bba95191-r2) installed in root is up to date.
```

另有安装阶段 `Failed to connect to ubus` / `Command failed: ubus call service delete { "name": "uhttpd" } (Not found)`。

2. smoke 失败（页面只到外壳，不进入矩阵）：

```text
SMOKE overview {"url":".../admin/services/nginx-manager/overview","title":"runnervmee2he - LuCI","hasMain":true,"loginForm":false,"text":"Overview\nSites\nCertificates\nFiles\nCore Config\nBackups\nLogs\nLoading view…"}
SMOKE_DIAG overview {"html":"...<div id=\"tabmenu\" ...","viewStatus":200,"viewLength":12168,"hasL":"object","loaded":false,"preload":null,"requestpath":["admin","services","nginx-manager","overview"],"resources":["...luci.js?v=26.342.72844~3e7785d...","...view/nginx-manager/overview.js?v=26.342.72844~3e7785d...","...utils.js?v=26.342.72844~3e7785d..."],"ubuspath":"/ubus/","ubusStatus":"AbortError: signal is aborted without reason"}
Error: LuCI admin smoke failed for overview: {... "text":"...Loading view…"} []
    at smoke (.../tests/real-luci-ui-visual.cjs:127:10)
```

说明：`viewStatus:200, viewLength:12168` 证明静态视图资源可下载；`loaded:false` 且对 `/ubus/` 的 `list` 请求 5 秒未响应被 AbortController 中止。后续矩阵未执行。

### 7.2 探针 PR #20（main 基线）证据

- PR #20 `probe/ui-base`，head `11b6f17`，base `main`，已关闭（`closedAt: 2026-12-18T19:07:05Z`，未合并）；diff 仅 `tests/real-luci-ui-visual.cjs`（+97/-6，加入诊断/冒烟），**不改任何插件代码**。
- PR #20 的 Real LuCI UI Gate run `50367094536`，job `155383962395` 同样 failure；日志 `/tmp/ci-logs/pr20-real-ui.log`：
  - 相同版本升级：`luci-base 26.205... -> 26.342.72844~3e7785d`、`uhttpd r5 -> r6`；
  - 相同 `SMOKE overview` → `SMOKE_DIAG overview`：`loaded:false`、`ubuspath:"/ubus/"`、`ubusStatus:"AbortError: signal is aborted without reason"`；
  - 相同 `Error: LuCI admin smoke failed for overview` 于 `tests/real-luci-ui-visual.cjs:127`。

### 7.3 判断

- **确为基线环境漂移，不是 PR #19 插件代码引入的回归**：`main` 基线探针不改插件，在同日同一 `openwrt/rootfs:x86_64-24.10.8` + 在线 `opkg update/install` 最新 `luci-base 26.342.72844` / `uhttpd r6` 环境下以完全相同特征失败；失败点在 LuCI 初始化 `/ubus/` 请求阶段，早于任何 `nginx_manager` RPC/视图业务逻辑。历史最近成功 run（#109，2026-11-21）早于此次 feed 包升级，也与漂移判断一致。
- **精确根因尚未隔离**（uhttpd r6 的 ubus 处理、LuCI 26.342 的 `/ubus/` 初始化、容器内 ubusd 未响应之间的具体关系）——本沙箱无 OpenWrt 实机/Docker 可复跑，标记 **NOT VERIFIED**；但“非本 PR 回归”有基线对照证据。
- **门禁结论**：`real-luci-ui` 在 PR #19 HEAD 上为 **FAIL**；按“skipped 不算通过、失败不能算通过”的要求，UI 门禁不能标记通过，全部真实浏览器矩阵（主题/语言/视口/路由）均为 **NOT VERIFIED**，需修复/固定 CI 环境后重跑并留档。
- 快速失败诊断是否掩盖真实回归：见 F8——不产生假绿，但存在固定 3 秒等待误报、提前中止导致矩阵回归被遮蔽、诊断未写入 report 的问题。

---

## 8. NOT VERIFIED 清单（如实记录，未用本地桩冒充实机）

1. **OpenWrt 24.10 / 25.12 实机安装、升级、卸载（opkg/apk）**：NOT VERIFIED。仅从 PR Build 产物静态解包检查了 ipk control/postinst-pkg/postrm 与文件权限；apk 内部元数据本机工具无法展开，未在设备上跑 `apk add`。
2. **真实 `nginx -t` / reload / start / restart 与实机配置生效**：NOT VERIFIED。本地所有生成测试均以 `nginx` 桩代替；PR Build 只证明可编译打包，不证明实机 `nginx -t` 通过。
3. **`real-luci-ui` 完整矩阵（全部路由、6 主题、多视口、en/zh_cn）**：NOT VERIFIED / BLOCKED。门禁在 `overview` smoke 阶段因 `/ubus/` 无响应中止，未产生 `VISUAL_MATRIX`，无矩阵行截图证据。
4. **真实 LuCI/rpcd/cgi-io 环境下的 ACL 生效链路**：部分 NOT VERIFIED。路径穿越与 RPC 逻辑通过抽取实际脚本 + uci/json 桩复现（直接 shell 逻辑已成立），但未在真实 OpenWrt rpcd/ubus/cgi-io 上验证；尤其 `cgi-io upload/download` 与新 ACL 的交互未实测，存在待实机确认的风险。
5. **真实 `/lib/functions.sh`、busybox `readlink`/`realpath`、文件系统权限/只读根文件系统下的 `sync`/`restore` 失败**：NOT VERIFIED。本地用 userns tmpfs `/etc` + 桩函数 + `rm` 包装器模拟；与 OpenWrt 上的实际 shell/busybox 行为可能有细节差异。
6. **Release 资产 SHA256、qualification.json、签名链路、feed 通知**：NOT VERIFIED / N/A（PR 未合并，release workflow 的 build/release job 为 skipped，未生成 `sha256sums.txt`；仓库当前无 qualification/签名配置）。

---

## 9. 最小修复与放行条件

### 合并前必须（阻断）
1. 修复 F1：`get_file_readonly`、`set_file_dangerous` 使用 canonicalize 后的路径做白名单校验并拒绝符号链接越界；限制 `managed_dir` 等目录根；收敛 `list_files` 并移除不需要的 `"/"` list；补穿越/符号链接/managed_dir 篡改测试。
2. 修正 F2 的 `postinst` 默认值（5/20 → 10），统一默认配置来源并补契约测试。
3. 补 `sync` 阶段 `rm -f` 失败与 `postrm` 自定义 managed_dir 用例到仓库测试（现有测试无此两项）。

### 建议随合并修复（非阻断但应处理）
4. F3：校验/清理 `/etc/nginx` 之外的 `managed_dir`，或在文档明确限制并让安装后配置强制落在 `/etc/nginx`。
5. F4：`restore_managed_dir_from_backup` 的 `rm -rf ... || true` 改为失败返回；`restore_pre_restore_state` 检查返回值；`rolled_back` 按实际结果上报。
6. F6：模板标记保留原缩进或在 postrm/成功生成路径做逐字节备份；F7：site-edit 检查 `result.error`；F8：smoke 改为与 capture 一致的等待条件并把 diag 写入 report/环境阻断分类。

### 门禁/发布
7. `real-luci-ui` 必须在固定可复现环境（锁定 LuCI/uhttpd 或更新镜像/修复 `/ubus/`）上重跑并通过；在其通过前，PR #19 的 UI 实机矩阵不能算已验证。
8. OpenWrt 24.10/25.12 实机安装、升级、卸载及真实 `nginx -t` 的验证仍缺失；按“无实机/SDK 项如实标 NOT VERIFIED”，发布前需要补做或由发布负责人明确接受剩余风险。
9. 当前 HEAD `7d594aa` 结论：**不能发布/合并**；F1 有明确复现，属于安全阻断，修复并重跑验证后再评审。
