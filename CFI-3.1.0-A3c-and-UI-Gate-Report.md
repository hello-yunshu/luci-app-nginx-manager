# CFI 3.1.0 A3c 安装验证与 Real LuCI UI Gate 收尾报告

- 日期：2026-12-18
- 范围：`hello-yunshu/luci-app-cloudflare-ip`（v3.1.0-1，tag `0540603`）、`hello-yunshu/yun-openwrt-packages`（main）、生产软件源 `https://hello-yunshu.github.io/yun-openwrt-packages/`
- 边界：本轮**未**合并 main、未打 tag、未创建 Release、未操作生产设备

## 一、A3c 真实安装验证（生产签名源）

### 环境与替代说明
- 沙箱已重置，原 QEMU 实验机与证据目录不存在；本轮改用**官方 rootfs**（`openwrt-24.10.8-x86-64-rootfs.tar.gz`、`openwrt-25.12.6-x86-64-rootfs.tar.gz`）的 chroot，包管理仍是真实 `opkg 2024-10-16` 与 `apk-tools 3.0.5`。
- 沙箱只允许经 `127.0.0.1:18080` 出网，`opkg` 的 uclient 不识别 proxy 变量，故用本地镜像（`mirror.py` → `tlsproxy.py` → 18080）转发**原始字节**；索引与包签名仍由 opkg/apk 用生产公钥真实验证，未跳过任何校验。
- 未启动内核，因此不覆盖开机服务编排；LuCI 页面渲染由 Real LuCI UI Gate 覆盖。

### 24.10.8（IPK / opkg）
| 项目 | 结果 |
|---|---|
| 导入生产 usign 公钥 | `keys/yun-openwrt-feed-usign.pub`，sha256 `0aba6fd7…0fe714`，键 id `e58db45ab792599d` |
| `opkg update` | 全部 feed `Signature check passed.`（此前历史缺陷 `Signature check failed.` 已消除） |
| 旧版安装 | `luci-app-cloudflare-ip_3.0.0-r2_all.ipk`（sha256 `11011a68…7c339b`）安装成功，含 `rill-runtime-manager 1.0.0-r4` |
| 生产源升级 | 升到 **3.1.0-r1**；`/etc/config/cf_ip` 自定义标记保留，新默认配置落在 `/etc/config/cf_ip-opkg` |
| Mark 包 | `cloudflare-ip-mark-exec 3.1.0-r1` 安装成功；文件 `/usr/libexec/cf-ip/{cfip-mark-curl,cfst-mark,cfst-mark_version.txt,mark-exec-compat.json}` |
| 失败签名反例 | 换成错误公钥并清空 `var/opkg-lists`：`Failed to decode public key` → `Signature check failed.` → `Remove wrong Signature file.`，`luci-app-nginx-manager` 可见数 0、安装报错 |
| 恢复 | 换回正确公钥后 `luci-app-nginx-manager` 可见数 1，`opkg list-upgradable` 正常 |

### 25.12.6（APK / apk）
| 项目 | 结果 |
|---|---|
| 导入生产 RSA 公钥 | `keys/yun-feed.rsa.pub`，sha256 `78ca0069…91df2` |
| `apk update` | `OK: 11155 distinct packages available` |
| 安装 | `luci-app-cloudflare-ip-3.1.0-r1`（noarch）+ `cloudflare-ip-mark-exec-3.1.0-r1`（x86_64），post-install 执行成功，含 `rill-runtime-manager-1.0.0-r4` |
| 失败签名反例 | 换错误公钥：`WARNING: … UNTRUSTED signature`，`apk update` rc=1，`luci-app-nginx-manager` 可见数 0 |
| 恢复 | 换回正确公钥：`OK: 11155 distinct packages available`，可见数 1 |

## 二、Real LuCI UI Gate（PR #66）

### 已解决
1. 登录页在容器内不渲染时用同页表单 POST 建立会话，并记录 `loginMode`（实测走 `form`，未触发兜底）。
2. 失败时导出 `failure-state.json`（样式表规则数、资源传输、页面文本、console/请求错误）与整页截图。
3. 容器缺 `uhttpd-mod-ubus` → 安装；缺 `ubus_prefix` → 显式 `uci set uhttpd.main.ubus_prefix='/ubus'`。
4. `/ubus/` 探测方法错误（GET 本就不命中）→ 改为 JSON-RPC POST，实测 `200 {"jsonrpc":"2.0",…}`。

### 本轮按第 1 条所做的改动
- provision 改为**先用 opkg 原生安装**参考包（v3.1.0-1 的 `_all.ipk`，`--force-depends`），让 postinst 与 `acl.d` 走真实安装路径，随后仍把工作树文件覆盖上去，断言对象不变。日志确认 `native install: opkg installed the package control scripts and ACL`。

### 结果与分类
| 层 | 内容 | 状态 |
|---|---|---|
| 产品行为 | opkg 原生安装、登录会话、`/ubus/` JSON-RPC、CFI 视图渲染（`lang_en modal-overlay-active`，出现 `Hosts mappings`） | 通过 |
| 产品行为 | `#cfi-hosts-domains` 可见 | **未通过**：页面仍抛 `RPC call to uci/get failed with error -32002: Access denied` |
| 验证环境补丁 | provision 里为容器补 root 登录的 ACL 组（`luci-base`、`luci-app-cloudflare-ip`） | 已保留；仅复原真机 root 权限面，包内 ACL 文件未改 |
| 验证环境补丁 | 容器专属通配组 `ui-gate-root` 兜底 | **已回退**：该版本使页面完全不再渲染（bodyClass 为空、403/404 增多），比原状态更差 |

- 当前分支内容等于已知最好状态 `06fcde9`（head `fc8250e`，`git diff 06fcde9 HEAD` 为空）。
- 结论：门禁**仍未通过**，阻塞点是容器内 root 会话的 uci ACL 复现；不是 CFI 页面代码缺陷。

## 三、结论与剩余项

- A3c：**24.10.8 与 25.12.6 两侧的安装、升级、Mark 包、失败签名反例全部通过**。
- UI Gate：**未通过**。产品侧（原生安装、登录、ubus、视图渲染）已验证；剩余为容器 root 会话的 uci ACL 复现，属验证环境问题。
- 未做（等待授权）：合并 main、打 tag、正式发布、生产设备操作。PR #66 保持开放。
