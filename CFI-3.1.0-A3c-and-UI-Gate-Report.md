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
1. 登录页在容器内不渲染时用同页表单 POST 建立会话，并记录 `loginMode`（本轮实测走 `form`，未触发兜底）。
2. 失败时导出 `failure-state.json`（样式表规则数、资源传输、页面文本、console/请求错误）与整页截图。
3. 容器缺 `uhttpd-mod-ubus` → 安装；缺 `ubus_prefix` → 显式 `uci set uhttpd.main.ubus_prefix='/ubus'`。
4. `/ubus/` 探测方法错误（GET 本就不命中）→ 改为 JSON-RPC POST，实测 `200 {"jsonrpc":"2.0",…}`。
5. rpcd `read/write` 是 ACL 组名 → 显式列出 `luci-base`、`luci-app-cloudflare-ip`。

### 仍未通过
- 现象：登录成功、菜单与 CFI 视图标签渲染，且曾渲染出 `Hosts mappings`；但仍出现 `RPC call to uci/get failed with error -32002: Access denied`，`#cfi-hosts-domains` 未出现，门禁超时失败。
- 根因定位：容器镜像的 rpcd 没有给 root 有效 ACL 组，会话拿不到完整 uci 权限；属**验证环境**问题，不是 CFI 页面代码缺陷。
- 最后三次通配 ACL 尝试使页面渲染退化，已 revert，分支内容回到已知最好状态 `23ec2fd`（当前 head `e17790c`，`git diff 23ec2fd HEAD` 为空）。

## 三、结论与剩余项

- A3c：**24.10.8 与 25.12.6 两侧的安装、升级、Mark 包、失败签名反例全部通过**。
- UI Gate：**未通过**，剩余为容器 rpcd/session ACL 复原问题；建议下一步在 provision 里以合法 JSON 写入容器专属 ACL 组（注意 BusyBox 无 `base64`、外层双引号需转义）或改为 `opkg install` 真实安装包以触发原生 ACL 注册。
- 未做（等待授权）：合并 main、打 tag、正式发布、生产设备操作。
