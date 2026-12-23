# luci-app-nginx-manager

**简体中文** · [English](README.en.md)

在 OpenWrt LuCI 中管理 Nginx 站点、TLS 证书和日志。保存配置时先执行 `nginx -t`，校验通过后再重载，失败时自动回滚。

[发布版本](https://github.com/hello-yunshu/luci-app-nginx-manager/releases) · [使用与配置参考](docs/REFERENCE.md)

## 主要功能

| 功能 | 支持内容 |
| --- | --- |
| 站点 | 反向代理、静态文件、重定向、自定义 `server` 配置 |
| TLS | 导入证书、自签名、ACME 自动签发和到期提醒 |
| 日志 | 查看访问日志与错误日志，按站点或关键词筛选 |
| 配置 | 预览、备份、差异比较和恢复 |

## 安装

先安装 `nginx-ssl` 或 `nginx-full`；`http2 on;` 需要 nginx 1.25.1+（23.05 自带的 nginx 不支持）。

<!-- release-version:start -->
当前版本：[v1.8.15-1](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/tag/v1.8.15-1)
<!-- release-version:end -->

从 [Releases](https://github.com/hello-yunshu/luci-app-nginx-manager/releases) 选择适配 OpenWrt 版本的包（`Architecture: all`，不区分 CPU 架构），用同一发布的 `sha256sums.txt` 校验。

| OpenWrt | 安装选项 |
| --- | --- |
| 24.10.x | `opkg install ./luci-app-nginx-manager_*.ipk` |
| 25.12.x | 优先使用[签名软件源](https://github.com/hello-yunshu/yun-openwrt-packages/blob/main/docs/INSTALL.md)。直接安装发布 APK 时，请按该 Release 的安装说明操作。 |

<!-- release-download:start -->
- [Release 页面](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/tag/v1.8.15-1)
- IPK：[luci-app-nginx-manager_1.8.15-r1_all.ipk](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/download/v1.8.15-1/luci-app-nginx-manager_1.8.15-r1_all.ipk)
- APK：[luci-app-nginx-manager-1.8.15-r1.apk](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/download/v1.8.15-1/luci-app-nginx-manager-1.8.15-r1.apk)
- 校验：[sha256sums.txt](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/download/v1.8.15-1/sha256sums.txt)
<!-- release-download:end -->

## 快速开始

1. 打开 LuCI **服务 → Nginx Manager**。
2. 新建反向代理站点，填写域名、监听端口和后端地址。
3. 预览并应用配置，再通过浏览器验证访问。若已有 Web 服务占用 80 或 443，请为站点选择可用端口。

## 文档

[使用与配置参考](docs/REFERENCE.md) · [界面设计](docs/UI_DESIGN_SPEC.md) · [界面验证](docs/UI_MATRIX_RUNBOOK.md)

## 许可证

[AGPL-3.0-only](LICENSE)。
