# Changelog

Release bodies are maintained in `.github/workflows/release.yml`; this file
keeps the reviewable change summary for each `PKG_VERSION` / `PKG_RELEASE`.

## 1.8.14-r2

- Security: `get_file_readonly`, `set_file_dangerous` and the file-manager RPCs
  canonicalize paths (BusyBox-compatible `readlink -f`/`realpath`), reject `..`
  components and symlinks escaping `/etc/nginx`/`managed_dir`, and verify the
  resolved target stays inside the allowed roots. `list_files` is removed from
  the read ACL and restricted to the nginx/managed/log roots.
- Security: `restore_managed_dir_from_backup` no longer masks `rm -rf` failures;
  `restore_pre_restore_state` propagates failures and `restore_backup` reports
  `rolled_back=0` with `rollback_error` when rollback itself fails.
- Packaging: `postinst` unifies `max_backups` defaults to `10`; `postrm` cleans
  generated `managed_dir` files outside `/etc/nginx` by generation marker and
  only removes directories with `rmdir`.
- Generator: stripping/restoring managed directives in `uci.conf.template`
  preserves the original bytes and indentation.
- UI: `site-edit` surfaces RPC `{error}` responses instead of rendering an
  empty config; smoke checks use conditional waits and record per-route
  failures without aborting the matrix; the UI gate pins the OpenWrt rootfs
  image and LuCI/uhttpd versions and emits explicit environment-drift
  diagnostics on failure.
- Tests: add ACL escape regression cases, restore failure propagation checks
  and byte-identical template restore coverage.

## 1.8.14-r1

- First release of the v1.8.14 line; includes earlier rollback, naming,
  ACL-hardening and translation fixes.
