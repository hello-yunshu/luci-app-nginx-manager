# luci-app-nginx-manager 全量审计报告（第一轮 / 发布门禁）

- 仓库：`luci-app-nginx-manager`
- 审计基线：`main` 分支工作副本，提交 `fe746e1 chore(release): 1.8.13 (#18)`，`VERSION=1.8.13`，`PKG_RELEASE=1`
- 审计方式：只读（未改动、未提交任何被跟踪文件；未 push、未打 tag、未在 PR 留言）
- 审计日期：2026-12-18
- 结论：**不具备发版条件**，存在 3 个阻断项

---

## 一、从仓库自身文档推导的验收基线

本轮不预设问题清单，验收要求由仓库自身声明推导：

| 来源 | 声明的能力 / 门槛 | 是否作为本轮验收项 |
|---|---|---|
| README「功能特性」 | 站点四模式、多 listen、自动 HTTP→HTTPS 跳转、gRPC、HSTS、站点复制、启用/禁用 | 是 |
| README「配置安全机制」 | 所有变更：生成 → `nginx -t` → 通过则 reload，失败自动回滚 | 是（最高优先级） |
| README「备份与恢复」 | 变更前自动备份、恢复同样过 `nginx -t`，失败自动回滚 | 是 |
| README「安装 / 校验」 | `.ipk`（24.10）/ `.apk`（snapshot/25.12）、`sha256sum -c sha256sums.txt` | 是（校验命令可执行性） |
| README「UCI 配置参考」 | 表中选项名、类型、默认值即契约 | 是 |
| README「构建」 | 推送 `v*` 标签触发 Release；x86_64 与 aarch64 均 ✅ | 是（与实际 CI 对照） |
| `.github/workflows/pr-build.yml` | `sh -n` + `shellcheck -S error` + 日志 stderr 契约 + SDK 构建（ipk/apk） | 是 |
| `.github/workflows/release.yml` | push main → check-version → ipk/apk 构建 → sha256sums → GitHub Release → 通知 feed | 是（静态审查） |
| `.github/workflows/real-luci-ui.yml` | 真实 OpenWrt 容器 + LuCI 的截图矩阵（行数必须等于 expected） | 是（只读检查） |
| `docs/UI_MATRIX_RUNBOOK.md` | 四仓共享矩阵定义、`expected == total && fail=0` | 是（只读检查） |
| 团队发布规范 | Release 资产命名、SHA256 / qualification.json、签名链路 | 是（对照，缺 qualification.json） |

仓库内**没有 CHANGELOG**，release body 仅一行版本号；"版本说明"只能从 README 与 git 提交获取。

### 覆盖矩阵（要求项 → 结论 → 证据位置）

| 审计面 | 结论 | 证据 |
|---|---|---|
| LuCI 页面与服务端脚本正确性 | 3 处不符（克隆、config_path、跳转默认） | B2、B3、N1 |
| 权限边界与命令注入面 | ACL 过宽；1 处命令拼接未校验；`save_file` 未登记 | N4、N9 |
| 配置生成 / `nginx -t` / reload / 回滚 / 失败保护 | **失败保护在两种受支持配置下失效** | B1、§2.2 |
| 站点 / 反代 / 证书核心流程 | 站点与反代生成正确；证书路径与 acme-common 契约一致；克隆与直编有缺陷 | B2、B3、§2.3 |
| 与上游 nginx 包及 uci 契约 | 会改写上游 `uci.conf.template` 且卸载不还；空值 UCI 生成非法指令 | N3、N2 |
| i18n 与文案一致性 | zh/en/es 完整；pot 过期；ru 缺 11 条；跳转说明与行为相反 | N5、N1 |
| 安装 / 升级 / 卸载 / conffile 保留 | 升级保留 `/etc/config/nginx_manager`；卸载残留上游改动 | N3（ipk 安装未验证） |
| ipk/apk 打包与版本号 | 版本号一致（1.8.13-1）；校验文件路径不可用；无 CHANGELOG | N6（构建未验证） |
| 测试与 CI 真实覆盖 / 弱断言 | 现有断言真实无跳过，但不覆盖生成器与 RPC | N7 |
| 文档与实际行为一致性 | 9 处不一致 | N6 |
| 默认安全策略 | 版本号外泄、HSTS 对自签也下发、监听全接口 | N8 |

---

## 二、本轮实跑记录

### 2.1 可完整执行的门禁（全部通过）

```console
$ sh -n root/usr/sbin/nginx-manager-gen && echo OK          # OK
$ sh -n root/usr/libexec/rpcd/nginx_manager && echo OK      # OK
$ sh -n root/etc/init.d/nginx_manager && echo OK            # OK
$ sh -n root/etc/uci-defaults/90-luci-app-nginx-manager     # OK
$ shellcheck -s sh -S error root/usr/sbin/nginx-manager-gen
$ echo $?                                                   # 0
$ bash tests/log-stderr-bounded.sh
log-stderr-bounded contract passed
$ for f in www/.../*.js tests/real-luci-ui-visual.cjs; do node --check "$f"; done
# 10 个 JS 文件全部通过
```

### 2.2 配置生成 + 真实 `nginx -t`（自建 UCI shim + nginx 1.26.3）

`uci` 与 `/lib/functions.sh` 在宿主机不存在，本轮用只读 UCI 解析 shim 驱动 `nginx-manager-gen generate`，再用
Debian `nginx/1.26.3` 对生成结果做 `nginx -t`（OpenWrt 24.10 的 `nginx-ssl` 实为 `1.26.3-r2`，主版本一致）。

基线场景（反向代理 + 静态站点 + 自签证书 + 默认全局项）：

```console
$ ./gen generate
$ find managed -type f
  00-global.conf
  sites/my-site.example.com.conf
  sites/static1.conf
$ nginx -t -c nginx.conf
nginx: [warn] "ssl_stapling" ignored, no OCSP responder URL in the certificate "..."
nginx: the configuration file .../nginx.conf syntax is ok
nginx: configuration file .../nginx.conf test is successful
```

结论：正常路径的生成结果语法正确；`00-global.conf` 中的 `gzip`、`server_tokens`、`keepalive_timeout`、
`ssl_session_*` 与 UCI 取值一致，`http2 on;` 在 1.26.x 上合法。

### 2.3 与上游包契约核对（静态 + 包内容）

下载 OpenWrt 24.10 官方包并解包核对：

- `acme-common 1.4.3`：`CHALLENGE_DIR=/var/run/acme/challenge`，与生成器里 ACME webroot 的 `alias` 路径一致；
- `acme-acmesh 3.1.1` hook：成功后创建 `/etc/ssl/acme/<domain>.fullchain.crt`、`<domain>.key`，与本仓库 worker 的检测路径一致；
- `acme` init 仅注册 `renew`（`extra_command "renew"`），`renew()` 是**同步**执行；
- `nginx-ssl 1.26.3-r2` 支持 `http2 on;`（README 的 1.24+ 说明成立，23.05 不成立，见 N6）。

### 2.4 环境限制

| 限制 | 影响 |
|---|---|
| 无 OpenWrt 实机 / rootfs、无 docker | 无法跑 `real-luci-ui.yml` 矩阵、uhttpd/rpcd/LuCI 端到端、菜单与翻译实机渲染 |
| 无 SDK / opkg / apk | 无法构建与安装 `.ipk`/`.apk`，无法验证 postinst/postrm/conffiles/升级 |
| 无 `uci`、`/lib/functions.sh` | 用只读 shim 替代，未覆盖 `uci commit`、事务与 uci-defaults 执行 |
| nginx 为 Debian 构建 | 无 `http_v3_module`，HTTP/3/QUIC 分支未验证 |
| 无法触发 GitHub Actions | CI 结论来自静态审查 + 本地执行同一条命令 |

以上均**未记为通过**。

---

## 三、阻断项（不修不能发版）

### B1（严重）失败回滚会清空受管配置目录；无备份时不回滚且把非法配置留在线上

"失败自动回滚"是 README 的头号安全承诺，实测两条路径都失效。

**复现 A：自定义 `managed_dir`（Core Config 页面可直接改）**

```console
# UCI: managed_dir=/tmp/nm-audit/managed-custom  auto_backup=1
$ ./gen2 generate
$ ls managed-custom/sites
my-site.example.com.conf  static1.conf
$ ./gen2 apply            # 注入一个必然失败的站点
{"success":false,"error":"config_test_failed","detail":"... test failed"}
apply rc=1
$ ls managed-custom/sites
ls: cannot access 'managed-custom/sites': No such file or directory
$ # 00-global.conf、disabled/ 也一并消失
```

`restore_latest_backup()`（`root/usr/sbin/nginx-manager-gen:299-317`）先
`rm -rf "${MANAGED_DIR:?}"/*`，再从**硬编码**的
`${latest_backup}/nginx/conf.d/luci-manager/` 拷回：

```sh
if [ -d "${latest_backup}/nginx" ]; then
    rm -rf "${MANAGED_DIR:?}"/*
    cp -a "${latest_backup}/nginx/conf.d/luci-manager/"* "${MANAGED_DIR}/" 2>/dev/null
fi
return 0
```

当 `managed_dir` 不是默认值时源目录不存在，`cp` 静默失败但函数仍 `return 0`，于是**目标目录被清空且不回报失败**。
即使 `managed_dir` 为默认值，只要 `/etc/nginx` 不存在（nginx 包被临时移除、恢复过程中）也会得到同样结果。

**复现 B：`auto_backup=0` 且没有任何备份**

```console
# UCI: auto_backup=0, backups 目录为空，站点带证书但 ssl_protocols 为空
$ ./gen3 apply
{"success":false,"error":"config_test_failed","detail":"... invalid number of arguments in \"ssl_protocols\" ..."}
apply rc=1
$ ls managed4/sites
onlysite.conf                       # 非法配置仍然部署
$ nginx -t -c nginx4.conf
nginx: [emerg] invalid number of arguments in "ssl_protocols" directive ... test failed
```

`apply_config()`（同文件 `:1221-1260`）在 `AUTO_BACKUP=0` 时跳过建备份，失败后调用
`restore_latest_backup`；无备份时它返回 1，但调用方**忽略返回值**，既不回滚也不清理，非法配置留在
`conf.d` 里——下一次 nginx 重启即启动失败（整机 80/443 全掉）。
即使存在旧备份，`auto_backup=0` 时回滚到的是**任意历史快照**，而不是本次变更前的状态。

**最小修复**

1. `apply` 前把 `MANAGED_DIR`（只这一棵子树）复制到 `/tmp/nginx-manager-apply-<pid>/`，失败时原样还原；
   不再依赖"备份目录里恰好有 luci-manager"。
2. `restore_*` 必须先确认源存在再 `rm -rf`；失败要向上返回非 0，`apply` 据此报错并保留现场。
3. 无备份 / 备份不含受管目录时，明确拒绝执行（"refuse without snapshot"），不要静默继续。

**复验方法**：在测试机上分别对默认/自定义 `managed_dir`、`auto_backup=0/1`、无备份/有旧备份四种组合注入一个
`nginx -t` 必失败的站点，断言：`apply` 非 0、`diff -r` 部署树与 apply 前完全一致、部署树 `nginx -t` 通过。

---

### B2（严重）"站点复制"生成的默认名会让 `nginx -t` 必然失败

`handle_duplicate_site()`（`root/usr/libexec/rpcd/nginx_manager:667-668`）直接写：

```sh
local new_name="${original_name} (Copy)"
uci set "nginx_manager.${new_id}.name=${new_name}"
```

该名字未经过 `validate_name`（允许字符只有 `[A-Za-z0-9._-]`），生成器又把它拼进日志路径
（`nginx-manager-gen:512-526`）。实测：

```console
$ find managed/sites
sites/my-site.example.com (Copy).conf
$ cat "managed/sites/my-site.example.com (Copy).conf"
    error_log /var/log/nginx/my-site.example.com (Copy).error.log;
$ nginx -t -c nginx.conf
nginx: [emerg] invalid log level "(Copy).error.log" in ".../my-site.example.com (Copy).conf:11"
nginx: configuration file .../nginx.conf test failed
```

`error_log` 默认就是开启（`error_log=1`），因此**克隆站点一旦启用，`apply` 必失败**；克隆出来的站点在
UCI 里是 enabled=1，但实际上永远部署不上去，UI 只弹一句 apply failed。
另外编辑页名称校验会拦住 `" (Copy)"`，用户被迫先改名——与"一键复制"的说明不符。

**最小修复**：克隆名改为合法形式（如 `<section_id>_copy`、`<name>_copy`），并在写 UCI 前调用
`validate_name`；生成器的文件名/日志名统一改用 section id，不再直接信任 `name`。

**复验方法**：复制任一站点 → 列表启用 → `apply` 返回 ok → `nginx -t` 通过 → `/var/log/nginx/<id>.error.log` 存在。

---

### B3（高）站点配置文件名与 RPC 返回的 `config_path` 不一致，直编会写错文件并产生重复 server

- 生成器按 `name` 命名：`output_file="${BUILD_DIR}/${name}.conf"`（`nginx-manager-gen:576/752/805/834`）；
- RPC 按 section id 返回路径：`"${MANAGED_DIR}/sites/${site_id}.conf"`（`rpcd/nginx_manager:315-318`、`:706-713`）；
- 前端新建站点时 id 是 name 去掉非字母数字后的结果（`sites.js:372`）。

于是站点名含 `.` 或 `-` 时两者必然不同：

```console
$ find managed/sites
sites/my-site.example.com.conf          # 生成器
$ # get_site / render_site 返回：
   <managed>/sites/my_site_example_com.conf
$ cp "managed/sites/my-site.example.com.conf" managed/sites/my_site_example_com.conf
$ nginx -t -c nginx.conf
nginx: [warn] conflicting server name "app.example.com" on 0.0.0.0:443, ignored
nginx: configuration file .../nginx.conf test is successful
```

影响：编辑页「Config File」读到的是不存在的文件（提示 "Config file not found"），用户"直编并保存"会
**新建第二个配置文件**，nginx 加载两份同 `server_name` 的 server，只有第一份生效，用户以为改动未生效；
`Config File` 展示的路径、备份 diff、日志页的按站点筛选也随之错位。

**最小修复**：确定唯一规范文件名（建议 section id），生成器、`get_site`、`render_site`、备份 diff 全部改用同一处；
或让 RPC 从 `name` 推导路径并与生成器保持同一函数语义。并补一条断言"`config_path` 必须存在"。

**复验方法**：新建名为 `my-site.example.com` 的站点 → 编辑页显示的路径存在 → 直编保存后 `ls sites/` 仍只有一个文件 → `nginx -t` 无 conflicting server name 警告。

---

## 四、非阻断项（可排期）

### N1（高）"HTTP→HTTPS 跳转"默认勾选但默认不生效

`generate_redirect_block()` 第一行就是 `[ -z "${redirect_http_port}" ] && return 0`（`nginx-manager-gen:365`），
而 `site-edit.js:255-268` 把勾选框默认设为勾选、端口留空，说明文字还写着
"Leave empty to use same-port redirect"。

实测（443 站点，勾选跳转、端口留空）：

```console
$ grep -c "listen 80" "managed/sites/my-site.example.com.conf"
0
# 填 redirect_http_port=80 后
7:    listen 80;
8:    listen [::]:80;
9:    server_name app.example.com;
```

即：最常见的"443 + 想把 80 跳过来"的用法，默认不产生任何跳转，文案与行为相反。
建议：SSL 端口 ≠ 80 时默认填 80；端口为空时明确显示"不启用跳转"；或保存时提示必填。
复验：新建 443 站点保持默认 → 生成物中出现 `listen 80` 的 301 server。

### N2（中）`ssl_protocols` / `ssl_ciphers` 存在但为空时生成非法指令

`ssl_protocols="$(uci -q get ...)" || ssl_protocols="TLSv1.2 TLSv1.3"`（`nginx-manager-gen:427-434`）。
`uci -q get` 对"存在且为空"的选项返回 0 且输出空串，`||` 不会兜底，最终生成 `ssl_protocols ;`：

```console
nginx: [emerg] invalid number of arguments in "ssl_protocols" directive ...:12
```

UI 路径会 `uci delete` 空值，暂不触发；但手工编辑 `/etc/config/nginx_manager`、从旧版本恢复配置、
或用 `uci set ...=` 都会踩中。建议改为 `[ -n "$v" ] || v=<默认>`，并对所有"空值即默认"的字符串项统一处理。

### N3（高）卸载不还原上游 `uci.conf.template`，并留下受管目录与 include 桩

- `postrm` 只清 LuCI 缓存（`Makefile:167-174`），不调用生成器里已有的 `_restore_template_directives`
  （`nginx-manager-gen:1020-1023`，仅在"全部指令为空"时才被调用）。
- 因此卸载后 `/etc/nginx/uci.conf.template` 中仍留着 `#managed-by-nginx-manager ` 前缀，`client_max_body_size`、
  `gzip`、`ssl_session_*` 等被持续注释掉 —— nginx 行为在用户不知情的情况下改变；
- `/etc/nginx/conf.d/luci-manager.conf`、`conf.d/luci-manager/`、`/etc/nginx-manager/last-test` 也不清理。

建议：`postrm` 里恢复 marker 行，并按需删除空目录（或明确文档化为"有意保留"）。
复验：安装 → 改若干全局项 → 卸载 → `grep managed-by-nginx-manager /etc/nginx/uci.conf.template` 为空。

### N4（高）ACL 权限边界过宽，且与实际调用不一致

`root/usr/share/rpcd/acl.d/luci-app-nginx-manager.json`：

- write 授予 `file: {"/*": ["list","read","write","remove","exec",...]}` 与 `cgi-io upload/download`；
- read 授予 `file: {"/*": ["list","read"]}`。

任何被授予本应用 ACL 的非 root LuCI 账号即获得**整机文件读写 + 命令执行**能力（`files.js` 的
`/proc /sys /dev` 拦截只在浏览器端，`fs.exec('rm','-rf',...)` 直接可用）。对一个"Nginx 管理"插件而言，
这与最小权限严重不符，也让 README 里"危险编辑模式"这道闸门形同虚设（Files 页不看该开关）。
同时 `save_file` 被 `site-edit.js`/`sites.js` 调用，却**不在 ACL 读写列表**中，受限会话下站点配置直编会 403；
`list_files`/`chmod_file` 同样实现了但未登记，属死代码。

建议：把 file ACL 收敛到 `/etc/nginx/**`、`/var/log/nginx/**`、`/etc/config/nginx*`，移除 `exec`
（rename/mkdir/chmod/rm 改为受控 RPC）；补齐 `save_file` 或改为复用 `set_file_dangerous`；服务端对路径再做一次白名单。
（注：默认 root 会话的 `/etc/config/rpcd` 是 `*`，所以此项不影响单管理员日常使用，影响的是"把本应用授权给他人"的场景。）

### N5（中）i18n：pot 过期，俄语缺 11 条

```console
POT msgids: 567
po/en:      567  未翻译 0
po/zh_Hans: 581  未翻译 0（较 pot 多 14 条）
po/es:      581  未翻译 0（较 pot 多 14 条）
po/ru:      556  未翻译 0，缺 11 条
```

源码中还有 15 条 `_('...')` 不在 pot（"Unable to load sites / Retry the page… / Technical details /
No sites configured… / A site with the same normalized ID already exists." 等）。zh/es 已手工补译，
ru 缺的 11 条正是概览页"Environment Detection"整表（Overview、HTTPS、OpenSSL、Nginx service…），
俄语用户会看到英文。建议重新 `xgettext` 生成 pot 并补齐 ru。
（本轮已抽查 zh_Hans：`Add Site / Save failed / Dangerous edit mode enabled / Site cloned…` 翻译正确。）

### N6（中）文档与实际行为不一致（逐条）

| 位置 | 声明 | 实际 | 影响 |
|---|---|---|---|
| README:106 / README.en.md:106 | `sha256sum -c sha256sums.txt` 可校验 | `release.yml:192` 在 `release/` 下生成，条目是 `./ipk/...`、`./apk/...`；用户平铺下载后校验必失败 | 用户按文档校验得到 FAILED（本轮已用相同命令复现：`WARNING: 2 listed files could not be read`，rc=1） |
| README:316 | aarch64 ✅ | `release.yml`/`pr-build.yml` 矩阵只有 `x86_64`（包本身 `PKGARCH:=all`，可装但从未在 aarch64 SDK 构建过） | 易误读为"已构建验证" |
| README:318 | 推送 `v*` 标签触发 | `release.yml` 是 `push branches:[main]` + `workflow_dispatch` | 发版流程与文档不符 |
| `release.yml:214,236` | OpenWrt 23.05+ | 23.05 的 nginx 1.24 不认识 `http2 on;`（本仓库自己写"nginx 1.25.1+"），`00-global.conf` 默认恒发 `http2 on;` | 23.05 用户每次 apply 都会失败；应改文案或加版本分支 |
| README:230 | `advanced_mode` 是"高级模式" | 全仓无任何读取方（仅 uci-defaults/README/init.d 出现），是死选项 | 文档误导 |
| README UCI 表 | 未列 `tcp_nopush`、`tcp_nodelay`、`http3_stream_buffer_size` | Core Config 三个页面都在写这些键 | 文档缺项 |
| README:232 / 表 | `max_backups` 默认 10 | uci-defaults/postinst 里出现 5 与 20 两套默认（`Makefile:130`、`:145`） | 默认值不自洽 |
| 仓库根 | 无 CHANGELOG | release body 仅一行版本号 | 用户无法判断升级内容 |

### N7（中）测试与 CI 覆盖不足（有真实断言，但没覆盖后端）

已确认存在的真实门禁：`sh -n`、`shellcheck -S error`、`log-stderr-bounded.sh`（7 条契约断言，无跳过）、
UI 截图矩阵（`expectedRows` 精确等于 `1734`/`1156`，标题、横向溢出、控制台错误、页脚样式都算失败）。

缺口：

1. 没有任何后端功能测试：`nginx-manager-gen` 的生成/回滚、`set_site` 校验、ACME 状态机、备份恢复全靠人工；
   本轮 3 个阻断项都落在这一层；
2. `real-luci-ui.yml` 的 `paths` 过滤不含 `root/usr/sbin/**`、`root/etc/**`，改后端的 PR 不会触发 UI 门禁；
3. `release.yml` 无任何测试 job，push 到 main 直接构建发布（若分支保护不强制 PR 门禁，坏脚本可直接发版）；
4. `shellcheck` 只检查生成器，3091 行的 `rpcd/nginx_manager` 与 init.d 只做 `sh -n`；
5. UI 矩阵只覆盖首屏，`notCovered` 里已自认不覆盖交互与变更流程；provision 脚本种的备份夹具
   `20261115T120000` 与 `validate_backup_id` 的 `YYYY-MM-DD-HHMMSS` 不一致，restore/diff 一按就报 invalid id。

### N8（中）默认安全策略可再收紧

- `server_tokens` 默认未设置 → nginx 默认 `on`，暴露版本号（README 默认值写作 "—"）；
- HSTS 默认 `max-age=31536000`，对自签证书站点同样下发（浏览器一年内无法回退 http），README 无提示；
- `ssl_stapling` 默认开启并写死 `resolver 127.0.0.1`，证书无 OCSP URL 时 `nginx -t` 持续告警（本轮基线即出现）；
- 站点 `listen_addr` 默认空 → 同时监听 `0.0.0.0` 与 `[::]`，无"仅内网"提示（依赖 fw4 兜底）。

均属默认值取舍，建议至少在 UI 上给出说明；HSTS 建议默认关闭或仅对可信证书站点开启。

### N9（低）其它

- `record_test_result "pass"` 在回滚成功后覆写 `last-test`（`nginx-manager-gen:1247-1255`），概览"最近配置测试"显示 pass，掩盖了本次变更失败；
- 每次 `apply` 都 `cp -a /etc/nginx` 全量备份（含证书），备份目录 755、`max_backups=10`，闪存占用与私钥副本数量都偏高；
- `handle_save_file`（`rpcd:1313-1364`）写 `/etc/nginx/**` 后不 `nginx -t`、不 reload，与 README"编辑后自动测试"不一致；
- `issue_self_signed` 未校验 `domain` 就拼进 `openssl -subj "/CN=${domain}"`（双引号内可触发 `$(...)`）；调用方是 root，不构成越权，但应补 `validate_domain`；
- `_acme_wait_for_service` 等的是 `/etc/init.d/acme running <id>`，而 acme-common 1.4.3 只注册 `renew` 且 `renew()` 是同步的——这段"等待 procd 实例"的注释与 900s 超时保护实际不生效（无害，但注释误导）；
- `ensure_acme_account_config` 会覆盖 `/etc/config/acme` 里所有 acme section 的 `account_email`，可能改掉用户在别处配置的账号；
- postinst 装完立刻 `rm -f /etc/uci-defaults/90-luci-app-nginx-manager`，uci-defaults 机制实际永不执行（逻辑与 postinst 重复两份，易漂移）。

---

## 五、结论

**当前不具备发版条件。**

必须修复后重新审计的阻断项：

1. **B1** 失败回滚会清空受管配置目录（自定义 `managed_dir` 时），且无备份时不回滚、把非法配置留在线上；
2. **B2** 站点克隆的默认名导致 `nginx -t` 必然失败，克隆站点无法启用；
3. **B3** 配置文件名与 `config_path` 不一致，直编写错文件并产生重复 `server`。

非阻断项中，建议与本版一起处理的：N1（跳转默认不生效）、N3（卸载残留）、N4（ACL 收敛）、N6 的
`sha256sum` 校验与 23.05 文案——前两项直接影响用户对"安全机制"的信任，后两项影响发版资产可用性。

本轮未验证、需在 OpenWrt 实机/CI 上补做的部分：`.ipk/.apk` 构建与安装升级卸载、rpcd/menu/ACL 端到端、
真实 LuCI 双语六主题矩阵、ACME 实际签发与续期、HTTP/3 路径、procd UCI 校验语义、GitHub Actions 终态。
这些项在报告中均标为"未验证"，不计入通过。
