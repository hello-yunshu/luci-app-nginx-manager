# Changelog

## 1.9.1-r4

- Certificates: validate DNS API credentials and domain ownership online before saving or issuing ACME DNS-01 certificates, covering Cloudflare, DNSPod, Alibaba Cloud, Huawei Cloud, AWS Route53, GoDaddy and Namecheap.
- Certificates: block saving on rejected credentials or invalid domains, show provider error details, allow continuing after network errors/rate limits, and ignore stale validation responses after closing the edit/create dialog.
- DNS checks: canonicalize AWS SigV4 request signing, support GoDaddy `domainId` fallback, paginate Namecheap host records, use the admin `getHosts` fallback, and remove the fixed page cap when looking up AWS hosted zones.
- Packaging and CI: require `curl`, install `curl` in the OpenWrt SDK build workflow, and run the DNS credential validation regression suite.

## 1.9.1-r3

- Add the missing Spanish and Russian copy strings.
- Packaging: only run `uci commit luci` in postinst when the LuCI language option is missing, so unrelated pending `luci` config changes are not committed.

## 1.9.1-r2

- Use native danger button styling (`cbi-button-negative` / `cbi-button-remove`) for Clear, Delete, Remove and destructive actions in Logs, Certificates, Backups and Sites so their labels render red consistently across Bootstrap, Aurora and Vantage.
- Color the Clear All confirmation and Delete confirmations red while keeping Cancel, Disable and Stop buttons neutral.

## 1.9.1-r1

- Unify technical-details cards and one-click copy for raw errors and diagnostic output across Certificates and Overview, and add the missing English and Simplified Chinese strings.
- Bump `VERSION` to 1.9.1 and reset the package release to `1.9.1-r1`.

## 1.9.0-r2

- Add Site: keep HTTP→HTTPS redirect enabled by default again when creating a
  site, matching the standalone Add Site form (regressed when the create RPC
  arguments were realigned in 1.8.15-r15).
- Reverse Proxy tabs: on phone widths let tab items grow past the theme's 48%
  cap and wrap instead of ellipsizing their labels, so English tab names like
  "Common Proxy Headers" are no longer clipped.
- Real LuCI UI Gate: update the add-site-create-flow scenario to wait for the
  edit modal that opens after Create instead of the removed /sites/edit/<id>
  navigation.

## 1.9.0-r1

- Logs: only include logs that belong to existing managed sites in the
  all-sites view, so deleted sites no longer leave orphan log files visible.
- Logs: omit empty log headers and return empty content when files are empty
  or a filter matches nothing, so the UI shows its "No log entries found"
  state instead of a bare file banner.
- Packaging: install the shared `rpc-error.js` and `site-form.js` frontend
  modules so package installs do not leave page imports unresolved.
- Cleanup: drop unused certificate auto-renew frontend code, an unused
  generator helper wrapper, and stale translation entries left by old flows.

## 1.8.15-r28

- Logs page: place the log size beside the Log Output heading as compact
  secondary metadata instead of a standalone line above the log area.

## 1.8.15-r27

- Logs page: use native negative (danger) button styling for Clear and
  Clear All actions so destructive controls are visually distinct.

## 1.8.15-r26

- Logs page: keep filter labels on one line and prevent them from being
  squeezed into vertical single-character columns inside the shared action row.

## 1.8.15-r25

- Overview Environment Detection: polish the missing-check presentation with a
  plain warning status beside the disclosure title, a compact warning summary
  naming the missing items inside the expanded disclosure, and unobtrusive
  warning text for failed rows instead of boxed labels.

## 1.8.15-r24

- Overview Environment Detection: keep the healthy state collapsed, but surface
  missing checks and check failures with a native warning badge in the summary,
  automatically expand the disclosure to show the affected rows, and show an
  inline error instead of leaving rows stuck on "Loading..." when the check
  request fails.

## 1.8.15-r23

- Overview: move Environment Detection into a native `<details>/<summary>`
  disclosure, collapsed by default, matching the secondary-diagnostics pattern
  used by the other LuCI plugins while keeping the native section card.

## 1.8.15-r22

- Certificate dialogs: keep the dynamic DNS credential list as a full-width
  vertical stack on narrow screens so every credential input aligns and no
  longer shrinks to a different width; add breathing room after the hint text
  before the first credential row.

## 1.8.15-r21

- Audit all modal flows across certificates, backups, files, logs and core
  configuration. Validation errors stay in the active form dialog; save,
  delete, restore, upload and clear-log failures keep their confirmation or
  form dialog open with an inline error; long certificate operations show
  failures in a dedicated error dialog instead of a page banner.
- Fix certificate creation closing the form before certificate-specific
  validation, and close the overwrite-confirmation dialog after a successful
  file upload.

## 1.8.15-r20

- Show validation and operation errors inside the active modal instead of a
  page banner hidden behind the modal overlay. Add Site, Clone, Delete and
  site load failures now stay in their dialogs with inline error messages;
  config save confirmations keep the dialog open on failure so the error is
  visible immediately.

## 1.8.15-r19

- Site edit modal: keep the native section card layout across Bootstrap,
  Aurora and Vantage themes by using each theme's semantic surface, border,
  radius and shadow variables with cross-theme fallbacks.

## 1.8.15-r18

- Site edit modal: replace the flat divider styling with Vantage's native
  section card chrome (border, radius, shadow, padding and full-bleed header
  row), matching the regular page's `cbi-section` blocks inside the modal.

## 1.8.15-r17

- Site edit: wrap the "Enable direct editing of the config file" checkbox and
  its label in the native `.cbi-checkbox` container so the label has the
  standard spacing instead of sitting flush against the checkbox.

## 1.8.15-r16

- Unify site editing flows on the shared native modal: Add Site and Clone now
  open the same Edit Site modal after the backend operation succeeds, instead
  of redirecting to the standalone `/sites/edit/:id` page. Closing without
  saving reloads the list so newly created/cloned sites remain visible; the
  direct edit route stays available for compatibility.
- Update the Sites onboarding copy and zh_Hans/en/es/ru translations to refer
  to the edit dialog instead of the next page.

## 1.8.15-r15

- Add Site: fix callSetSite argument drift that shifted the `create` flag and
  caused "invalid create flag"; align new-site defaults with the edit form.
- Add Site: wrap the Type select in the native `.cbi-value-field` container so
  it aligns in the field column instead of dropping below the label.

## 1.8.15-r14

- Site edit modal: restore clear title separation between sections inside the
  Vantage modal (which strips section cards), wire the native modal footer so
  Cancel/Save stay in the native footer bar, move "View Generated Config" to
  the left of that footer instead of a separate row, and hide "Save Config
  File" until direct editing is enabled while adding proper spacing above it.

## 1.8.15-r13

- Site edit: extract the form into a shared `nginx-manager/site-form` module and
  open it from the Sites list as a native `cbi-modal`, matching the certificate
  edit flow. Cancel closes without leaving the list; Save closes the modal,
  reports success and refreshes the list. The standalone `/sites/edit/:id`
  route remains available and reuses the same form (including Add Site).
  Modal footer uses native Cancel/Save `.right` actions and Escape closes via
  Cancel. Reverse-proxy tabs and modal layout styles are scoped for both page
  and modal contexts.
## 1.8.15-r12

- Site edit: convert Reverse Proxy sub-groups into a PM-style native
  `.cbi-tabmenu` block with tabs for Proxy, Common/gRPC Proxy Headers,
  Custom Directives and Proxy Timeouts. Panels stay in the same form and
  save together; gRPC mode updates the headers tab label. Adds accessible
  tab roles and arrow/Home/End keyboard navigation, plus minimal scoped CSS.

## 1.8.15-r11

- Site edit: split Reverse Proxy headers and timeouts out of the single long
  section into separate native `cbi-section` blocks with `h3` headings
  ("Common Proxy Headers" / "gRPC Headers" and "Proxy Timeouts"). All
  controls remain visible and save together; mode switching hides/shows all
  three reverse-proxy sections consistently.

## 1.8.15-r10

- Clarify the HTTP Redirect Owner description in zh_Hans, es and ru: the
  single-owner restriction applies per domain and redirect port, not globally
  per port. Multiple domains can each select their own redirect owner.

## 1.8.15-r9

- Same-port HTTP→HTTPS redirect: the `error_page 497` handler is now emitted
  only when HTTP→HTTPS Redirect is enabled (`redirect_https=1`) for an enabled
  SSL site, instead of unconditionally for every SSL site. The standalone
  redirect listener still defaults to port 80; setting `HTTP Redirect Port`
  equal to the site HTTPS port suppresses the duplicate server block and keeps
  same-port 497 redirect only. The redirect target always uses the site HTTPS
  port.
- Sites table shows `same_port` redirect plans as `Active`.
- Site edit clarifies the redirect port description across zh_Hans, en, es,
  ru and the template.
- Tests cover same-port 497 generation, port-80 target port, and removal of
  both redirects when `redirect_https` is disabled.

## 1.8.15-r8

- Sites table: the skipped HTTP redirect badge now shows only "Skipped";
  the owning site is exposed through the native tooltip so long site names
  never widen or crowd the table cell.
- Site edit: `get_site` always returns `redirect_owner` (default `0`), so the
  edit page reflects the unchecked state consistently. The Chinese label is
  clarified as "由此站点提供 HTTP 跳转" and the redirect-owner option remains
  next to HTTP Redirect Port, visible when HTTP to HTTPS Redirect is enabled.
- Translations: added the new skipped-tooltip string and clarified the owner
  label across zh_Hans, en, es and ru, plus the template.

## 1.8.15-r7

- Endpoint normalization and reserved endpoints: domain names are lowercased and
  trailing dots removed, ports lose leading zeroes (default 80), and listen
  wildcards (`''` / `*` / `0.0.0.0` / `::`) normalize to `*` when checking
  port-80 redirect conflicts, real-site reservations, duplicate server names,
  and generated listen ports.
- Custom sites now reserve the top-level `server {}` `listen` / `server_name`
  endpoints parsed with a restricted awk parser (comments and nested locations
  ignored; `include` and unrecognized blocks emit warnings).
- Explicit HTTP redirect ownership: new `redirect_owner` site option. Owners
  win over automatic selection, ties fall back deterministically to the
  lexicographically smallest section ID, multiple owners warn, and rpcd rejects
  conflicting ownership with `redirect_owner_conflict`. The Sites table shows
  Active / Skipped (with owning site) / Conflict, and `nginx-manager-gen
  redirect-plan` exposes the resolved plan.
- Certificate hardening: generated `ssl_certificate` / `ssl_certificate_key`
  paths are sanitized (absolute, single-line, no whitespace or directive
  characters) with fallback warnings; `ssl_cert` references must point to an
  existing `cert` section of type manual/acme/self_signed or generation aborts
  with an explicit error.
- UI and localization: frontend RPC errors are translated through the new
  `rpc-error` helper (apply failures, owner conflicts, invalid fields, timeout
  rules, name conflicts); `HTTP Redirect`, `HTTP Redirect Owner`, status badges
  and all new backend error strings are translated in zh_Hans / en / es / ru
  and listed in the template. No new custom styles; native LuCI table column
  and CBI flag/description patterns are used.
- Tests: generator/RPC behavior for normalization, custom reservation, explicit
  ownership, certificate fallback/abort, redirect-plan and owner conflicts;
  Node tests for `rpc-error` formatting, zh_Hans coverage of all RPC errors and
  `callSetSite` parameter parity; real LuCI UI Add Site modal field switching,
  empty-domain validation, creation, persistence and generated config checks.

## 1.8.15-r6

- ACME HTTP-01 recovery: the temporary challenge config is now paired with an
  active marker (`/var/run/nginx-manager-acme.active`). `generate_all` removes
  a leftover challenge config when the marker is absent (crash/SIGKILL/reboot),
  and prepare/cleanup/error paths clear both the config and the marker, so a
  stale challenge block can no longer keep port 80 returning 404 for its domain.
- UI and interaction fixes:
  - "Add Site" now asks for the required minimal fields for the selected type
    (domain plus backend address / root / redirect target / custom server
    block). Previously Create sent empty fields that `set_site` rejected, so
    creating a site from the list page always failed.
  - Site save errors distinguish an apply failure (`Apply failed: <detail>`)
    from validation errors instead of always showing "Configuration test
    failed".
  - The HTTP→HTTPS redirect option explains that it needs a certificate and
    that only one redirect is generated per domain and port.
  - Core config validates `large_client_header_buffers` in the form before
    submitting.
- Tests: ACME stale cleanup/active preservation, port-80 redirect conflict in
  reverse site order, `_read_nginx_directive` template fallback, and ACME
  prepare success/failure paths.

## 1.8.15-r5

- Audit pass for config/validation issues in the same class as the 1KB header
  buffer bug:
  - `set_site` rejects an `ssl_cert` that does not reference an existing `cert`
    section (previously generated `ssl_certificate` paths to missing files and
    only failed later with a raw `nginx -t` error).
  - `set_site` rejects `proxy_type=grpc` with an `http(s)://` backend; nginx
    requires `grpc://` or `grpcs://` for `grpc_pass`.
  - `set_site` requires a non-empty `custom_server_block` for `mode=custom`
    instead of failing at apply time.
  - `set_cert` validates the certificate type (`manual|acme|self_signed`),
    requires absolute single-line paths without whitespace or directive
    characters, and validates `domain`; `issue_self_signed` and `upload_cert`
    validate their `domain` as well.
  - Global HTTP→HTTPS redirect blocks no longer duplicate a real site that
    already listens on the same `server_name` and port (checked against all
    enabled sites, independent of iteration order).
  - `large_client_header_buffers` rejects a zero buffer size and accepts a bare
    byte size (`<count> <bytes>`), still falling back to `4 8k` with a warning
    on invalid input.
  - `_read_nginx_directive` now parses `nginx -T` per configuration file and
    reads only the main config's `http{}` top level and the managed
    `00-global.conf`, so per-site `error_log`/`access_log` lines or unrelated
    `conf.d` files (e.g. `log.conf`) no longer leak into the global core config
    when a global value is absent.
  - ACME HTTP-01 challenge server block is written to
    `/etc/nginx/conf.d/luci-manager-acme-challenge.conf` instead of the managed
    tree, so a concurrent `generate`/apply cannot delete it mid-validation;
    cleanup removes both the new file and legacy in-tree copies.
- Tests: cover the new validations, the port-80 redirect conflict, zero/raw
  header buffer values, depth-aware directive reading and ACME cleanup.

## 1.8.15-r4

- Global config: manage `large_client_header_buffers` (default `4 8k`) and
  strip OpenWrt's `2 1k` template value, fixing HTTP/1.1 requests rejected with
  400 Bad Request when the Cookie/header block exceeds 1KB. On the fnOS login
  page this broke WebSocket upgrades (`wss://.../websocket?type=main`) in a
  normal browser profile that held ~1KB of cookies, while InPrivate/clean
  profiles and cookie-less probes kept working.
- Core config UI/RPC: expose `large_client_header_buffers` with a `4 8k`
  default, validate the value (`<count> <size>`, e.g. `6 16k`), and fall back
  to `4 8k` with a warning on malformed input.
- Tests: cover the default/custom/invalid global header buffer values and the
  template override, plus the `get_core_config` default.

## 1.8.15-r3

- Fix WebSocket reverse-proxy sites emitting a stray `proxy_set_header Connection "";`
  after the upgrade header, which could break WebSocket handshakes; plain HTTP
  proxies still clear the Connection header.
- WebSocket sites now default `proxy_read_timeout` to `3600s` when the site does
  not set its own read timeout, so idle sockets are not cut at nginx's 60s default.
- Generator: reject sub-5s proxy timeouts in the RPC layer (a bare `1` means one
  second and breaks long-lived upstreams), require `server_name`, `proxy_pass`,
  `root` and `redirect_target` per mode, and refuse characters that could end
  a generator directive or inject extra nginx lines.
- Fix `redirect_target` validation rejecting protocol-relative (`//host/...`)
  targets, and validate `hsts_max_age` as numeric.
- Generator: emit the port-80 HTTP→HTTPS redirect only once when two sites share
  a domain on different HTTPS ports (was a duplicate `server_name` conflict in
  nginx), log a warning for reused `server_name` + port pairs, and fall back to
  the certificate directory when `cert_path`/`key_path` is empty instead of
  emitting an empty `ssl_certificate ;` directive.
- Tests: cover the WebSocket header/timeout output, shared-domain redirect
  deduplication, endpoint conflict warning, empty certificate paths and the new
  RPC validation errors.

## 1.8.15-r2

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
