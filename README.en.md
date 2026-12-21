# luci-app-nginx-manager

[简体中文](README.md) · **English**

Manage Nginx sites, TLS certificates, and logs in OpenWrt LuCI. Changes are checked with `nginx -t` before reload and rolled back on failure.

[Releases](https://github.com/hello-yunshu/luci-app-nginx-manager/releases) · [Reference (Chinese)](docs/REFERENCE.md)

## Install

Install `nginx-ssl` or `nginx-full` first; `http2 on;` requires nginx 1.25.1+ (the nginx shipped with 23.05 is too old).

<!-- release-version:start -->
Current version: [v1.8.14-3](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/tag/v1.8.14-3)
<!-- release-version:end -->

Select the package for your OpenWrt release from [Releases](https://github.com/hello-yunshu/luci-app-nginx-manager/releases) (the package is architecture-independent, `Architecture: all`) and verify it against the release checksums. Use `opkg install ./luci-app-nginx-manager_*.ipk` on OpenWrt 24.10.x. On 25.12.x, use the [signed Yun feed](https://github.com/hello-yunshu/yun-openwrt-packages/blob/main/docs/INSTALL.md) or follow the selected release's APK instructions.

<!-- release-download:start -->
- [Release page](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/tag/v1.8.14-3)
- IPK: [luci-app-nginx-manager_1.8.14-r3_all.ipk](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/download/v1.8.14-3/luci-app-nginx-manager_1.8.14-r3_all.ipk)
- APK: [luci-app-nginx-manager-1.8.14-r3.apk](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/download/v1.8.14-3/luci-app-nginx-manager-1.8.14-r3.apk)
- Checksums: [sha256sums.txt](https://github.com/hello-yunshu/luci-app-nginx-manager/releases/download/v1.8.14-3/sha256sums.txt)
<!-- release-download:end -->

## Get started

Open **Services → Nginx Manager**. Create a reverse proxy, static site, redirect, or custom server block. Preview the configuration before applying it. If another web server uses port 80 or 443, select a free port.

See the [usage and configuration reference (Chinese)](docs/REFERENCE.md) for certificate management, logs, backups, UCI, and SDK builds.

## License

[AGPL-3.0-only](LICENSE).
