# Changelog

## 1.8.16-r1

- Align beginner-guide dismissal with the shared LuCI pattern: dismissing on
  Overview is global, while dismissing on Sites or Certificates only hides that
  page's guide and keeps replay active for the other pages.
- Settings reset clears the global and known page-specific guide IDs while
  preserving unknown future guide IDs, and remains available whenever any
  current guide was dismissed.
- UI: when sites already exist, the Sites guide uses the “Your sites” heading
  and drops the first-site creation instructions.
- Tests: add onboarding behaviour coverage to the PR and release workflows,
  and update the guide UI copy/translations.

## 1.8.15-r1

- Feature: add a beginner onboarding guide to Overview, Sites, and
  Certificates, with persistent UCI state (`nginx_manager.onboarding.seen`
  and `replay`). The guide can be hidden from each page, replayed from System
  Behavior in Core Config, and does not reappear after normal completion.
- UI: keep the overview status cards when onboarding is not active, and show
  the guide as a dismissible card above the normal overview content.
- i18n: add the onboarding strings to the template and all translation
  catalogs, including Spanish and Russian.

Release bodies are maintained in `.github/workflows/release.yml`; this file
keeps the reviewable change summary for each `PKG_VERSION` / `PKG_RELEASE`.

## 1.8.14-r3

- Security: `save_file` and `chmod_file` unconditionally restrict resolved
  paths to `/etc/nginx` or `managed_dir` via `resolve_managed_path`, even when
  `dangerous_core_edit=1`, and operate on the resolved path only. Core file
  editing stays on the narrowed `set_file_dangerous` RPC.
- Fix issue #16: `listen_addr` validation uses the POSIX-valid
  `^[][0-9A-Za-z_.:-]+$` pattern, accepting IPv4, IPv6, bracketed IPv6 and
  hostnames; legacy `listen` list migration can be edited and saved again.
- Reliability: `restore_latest_backup` and `restore_managed_snapshot` propagate
  `rm -rf` failures and keep stale files untouched when restore cannot clear
  the managed directory.
- Tests: regression coverage for `dangerous=1` out-of-root save/chmod,
  `listen_addr` round-trips and migration, failed restore preservation, plus a
  real UI edit-existing-site save scenario.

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
