#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# Functional tests for the config generator and the rpcd backend.
#
# These run on a plain Linux host: uci, /lib/functions.sh, logger, nginx and
# the init script are replaced by shell stubs, and every path the generator
# writes to is redirected into a temporary directory. The tests cover the
# behaviour that regressed in v1.8.13:
#   * config files and logs are named after the UCI section id (B3/B2)
#   * a failed apply never empties the managed directory (B1)
#   * auto_backup=0 still rolls back to the pre-apply state (B1)
#   * backup/restore follows a custom managed_dir and reports copy errors (B1)
#   * clone names are sanitised and unique (B2)
#   * HTTP→HTTPS redirect and SSL defaults are generated (N1/N2)
#   * a fresh-process generate with an empty MANAGED_DIR cannot wipe sites (A)
#   * build failures and per-site failures never reach sync (B)
#   * RPC set/update/enable/disable/delete, file mutations and restore_backup
#   * IPv6 listen addresses, failed reload rollback and ACL hardening
set -uo pipefail

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
GEN="$ROOT/root/usr/sbin/nginx-manager-gen"
RPC="$ROOT/root/usr/libexec/rpcd/nginx_manager"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT INT TERM

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
ok() { printf 'ok: %s\n' "$*"; }

# ---------------------------------------------------------------------------
# Function extraction (the scripts have a top-level dispatch tail we must skip)
# ---------------------------------------------------------------------------
: > "$TMP/functions.sh"
sed "s|/lib/functions.sh|$TMP/functions.sh|g" "$GEN" \
	| awk '/^case "\$1" in$/{exit} {print}' > "$TMP/gen.sh"
sed -e '/^\. \/usr\/share\/libubox\/jshn.sh$/d' \
    -e '/^\. \/lib\/functions.sh$/d' "$RPC" \
	| awk '/^case "\$1" in$/{exit} {print}' > "$TMP/rpc.sh"

[ -s "$TMP/gen.sh" ] || fail "failed to extract generator functions"
[ -s "$TMP/rpc.sh" ] || fail "failed to extract rpc functions"

# ---------------------------------------------------------------------------
# Stubs shared by both test groups
# ---------------------------------------------------------------------------
cat > "$TMP/stubs.sh" <<'STUBS'
declare -A UCI_STORE=()
declare -A UCI_TYPE=()

uci() {
	while [ "${1:-}" = "-q" ]; do shift; done
	local cmd="${1:-}"
	shift || true
	case "$cmd" in
		get)
			local key="${1:-}"
			if [ -n "${UCI_STORE[$key]+x}" ]; then
				printf '%s\n' "${UCI_STORE[$key]}"
				return 0
			fi
			if [ -n "${UCI_TYPE[$key]+x}" ]; then
				printf '%s\n' "${UCI_TYPE[$key]}"
				return 0
			fi
			return 1
			;;
		set)
			local kv="${1:-}" key val
			key="${kv%%=*}"
			val="${kv#*=}"
			case "$val" in
				global|site|cert) UCI_TYPE["$key"]="$val" ;;
				*) UCI_STORE["$key"]="$val" ;;
			esac
			return 0
			;;
		delete)
			local key="${1:-}" k
			unset "UCI_STORE[$key]" "UCI_TYPE[$key]" 2>/dev/null || true
			for k in "${!UCI_STORE[@]}"; do
				case "$k" in
					"$key".*) unset "UCI_STORE[$k]" ;;
				esac
			done
			return 0
			;;
		*)
			return 0
			;;
	esac
}

uci_reset() {
	UCI_STORE=()
	UCI_TYPE=()
}

config_load() { :; }

config_get() {
	local var="$1" sec="$2" opt="$3" def="${4:-}" val
	val="$(uci -q get "nginx_manager.${sec}.${opt}")" || val=""
	[ -n "$val" ] || val="$def"
	printf -v "$var" '%s' "$val"
}

config_foreach() {
	local fn="$1" type="$2" key section
	for key in "${!UCI_TYPE[@]}"; do
		[ "${UCI_TYPE[$key]}" = "$type" ] || continue
		section="${key#nginx_manager.}"
		[ "$section" = "$key" ] && continue
		"$fn" "$section"
	done
	return 0
}

config_list_foreach() {
	local section="$1" opt="$2" fn="$3"
	local key="nginx_manager.${section}.${opt}" value item old_ifs
	value="$(uci -q get "$key")" || return 0
	[ -n "$value" ] || return 0
	old_ifs="$IFS"
	IFS=','
	for item in $value; do
		IFS="$old_ifs"
		"$fn" "$item"
		IFS=','
	done
	IFS="$old_ifs"
}

set_global() {
	UCI_TYPE[nginx_manager.global]="global"
	UCI_STORE["nginx_manager.global.$1"]="$2"
}
STUBS

# ===========================================================================
# Generator behaviour
# ===========================================================================
(
	# shellcheck disable=SC1090
	. "$TMP/gen.sh"
	# shellcheck disable=SC1090
	. "$TMP/stubs.sh"

	log_info() { :; }
	log_warn() { printf 'WARN %s\n' "$1" >> "$TMP/gen.log"; }
	log_err() { printf 'ERR %s\n' "$1" >> "$TMP/gen.log"; }

	MANAGED_DIR="$TMP/managed"
	BACKUP_DIR="$TMP/backups"
	BUILD_DIR="$TMP/build"
	LOCK_FILE="$TMP/gen.lock"
	LOG_STATE_DIR="$TMP/logstate"
	TEST_BEFORE_RELOAD="1"
	AUTO_BACKUP="0"
	MAX_BACKUPS="5"
	mkdir -p "$BACKUP_DIR"

	reset_world() {
		uci_reset
		MANAGED_DIR="$TMP/managed"
		BACKUP_DIR="$TMP/backups"
		BUILD_DIR="$TMP/build"
		rm -rf "$MANAGED_DIR" "$BUILD_DIR" "$TMP/gen.log"
		mkdir -p "$MANAGED_DIR/sites" "$BACKUP_DIR"
		set_global managed_dir "$MANAGED_DIR"
		set_global cert_dir "$TMP/certs"
		set_global backup_dir "$BACKUP_DIR"
		set_global auto_backup "0"
		set_global test_before_reload "1"
		set_global max_backups "5"
		# certificate referenced by the ssl site
		UCI_TYPE[nginx_manager.cert1]="cert"
		UCI_STORE[nginx_manager.cert1.type]="manual"
		UCI_STORE[nginx_manager.cert1.cert_path]="$TMP/certs/cert1/fullchain.pem"
		UCI_STORE[nginx_manager.cert1.key_path]="$TMP/certs/cert1/privkey.pem"
	}

	add_site() {
		local id="$1" name="$2" enabled="${3:-1}"
		UCI_TYPE["nginx_manager.$id"]="site"
		UCI_STORE["nginx_manager.$id.name"]="$name"
		UCI_STORE["nginx_manager.$id.mode"]="static"
		UCI_STORE["nginx_manager.$id.server_name"]="example.com"
		UCI_STORE["nginx_manager.$id.root"]="/www/example"
		UCI_STORE["nginx_manager.$id.index"]="index.html"
		UCI_STORE["nginx_manager.$id.enabled"]="$enabled"
		UCI_STORE["nginx_manager.$id.listen_port"]="443"
		UCI_STORE["nginx_manager.$id.ssl_cert"]="cert1"
		UCI_STORE["nginx_manager.$id.ssl_protocols"]=""
		UCI_STORE["nginx_manager.$id.ssl_ciphers"]=""
		UCI_STORE["nginx_manager.$id.redirect_https"]="1"
		UCI_STORE["nginx_manager.$id.redirect_http_port"]=""
		UCI_STORE["nginx_manager.$id.access_log"]="1"
		UCI_STORE["nginx_manager.$id.error_log"]="1"
	}

	# --- B3: file names follow the section id, not the display name --------
	reset_world
	add_site "my_site_example_com" "my-site.example.com" 1
	generate_all || fail "generate_all failed for dotted site name"
	conf="$MANAGED_DIR/sites/my_site_example_com.conf"
	[ -f "$conf" ] || fail "expected $conf (section-id naming)"
	[ ! -e "$MANAGED_DIR/sites/my-site.example.com.conf" ] \
		|| fail "generator still names files after the display name"
	grep -q 'error_log /var/log/nginx/my_site_example_com.error.log;' "$conf" \
		|| fail "error_log is not keyed by the section id (B2)"
	grep -q 'access_log /var/log/nginx/my_site_example_com.access.log;' "$conf" \
		|| fail "access_log is not keyed by the section id"
	case "$(cat "$conf")" in
		*'log level'*|*'(Copy)'*|*' '.*'.error.log'*) fail "invalid log path in generated config" ;;
	esac
	ok "B3/B2: config and logs are named after the UCI section id"

	# --- N2: empty ssl_protocols/ssl_ciphers fall back to defaults ---------
	grep -q 'ssl_protocols ;' "$conf" && fail "empty ssl_protocols generated an emerg"
	grep -q 'ssl_protocols TLSv1.2 TLSv1.3;' "$conf" \
		|| fail "default ssl_protocols missing"
	grep -q 'ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256' "$conf" \
		|| fail "default ssl_ciphers missing"
	ok "N2: empty SSL options fall back to defaults"

	# --- N1: redirect enabled by default even without an explicit port -----
	grep -q 'return 301 https://\$host\$request_uri;' "$conf" \
		|| fail "HTTP→HTTPS redirect was not generated"
	awk '/server \{/{block++} block==1 && /listen 80;/{found=1} END{exit !found}' "$conf" \
		|| fail "redirect server block does not listen on port 80"
	ok "N1: HTTP→HTTPS redirect generated with the default port"

	# --- IPv6 listen addresses are bracketed ------------------------------
	UCI_STORE[nginx_manager.my_site_example_com.listen_addr]="::1"
	UCI_STORE[nginx_manager.my_site_example_com.listen_port]="8443"
	generate_all || fail "generate_all failed for an IPv6 listen address"
	grep -q 'listen \[::1\]:8443 ssl;' "$conf" \
		|| fail "IPv6 listen address is not bracketed"
	grep -q 'listen ::1:8443' "$conf" && fail "unbracketed IPv6 listen address generated"
	ok "low: IPv6 listen addresses are bracketed"

	# --- disabled sites keep section-id naming -----------------------------
	add_site "second_site" "second site" 0
	generate_all || fail "generate_all failed with a disabled site"
	[ -f "$MANAGED_DIR/disabled/second_site.conf.disabled" ] \
		|| fail "disabled site is not stored as <section>.conf.disabled"
	[ ! -e "$MANAGED_DIR/sites/second_site.conf" ] \
		|| fail "disabled site leaked into sites/"
	ok "disabled sites use the section-id naming"

	# --- WebSocket reverse proxy must not emit a conflicting Connection "" --
	reset_world
	UCI_TYPE[nginx_manager.ws]="site"
	UCI_STORE[nginx_manager.ws.name]="ws"
	UCI_STORE[nginx_manager.ws.mode]="reverse_proxy"
	UCI_STORE[nginx_manager.ws.server_name]="ws.example.com"
	UCI_STORE[nginx_manager.ws.listen_port]="443"
	UCI_STORE[nginx_manager.ws.proxy_pass]="http://127.0.0.1:8080/"
	UCI_STORE[nginx_manager.ws.websocket]="1"
	UCI_STORE[nginx_manager.ws.proxy_type]="http"
	UCI_STORE[nginx_manager.ws.proxy_host]="1"
	UCI_STORE[nginx_manager.ws.proxy_xff]="1"
	UCI_STORE[nginx_manager.ws.proxy_xfp]="1"
	UCI_STORE[nginx_manager.ws.proxy_xri]="1"
	UCI_STORE[nginx_manager.ws.ssl_cert]="cert1"
	UCI_STORE[nginx_manager.ws.enabled]="1"
	generate_all || fail "generate_all failed for websocket site"
	wsconf="$MANAGED_DIR/sites/ws.conf"
	[ -f "$wsconf" ] || fail "expected websocket site config"
	grep -q 'proxy_set_header Connection "";' "$wsconf" \
		&& fail "websocket site emitted Connection \"\" alongside Connection \"upgrade\""
	[ "$(grep -c 'proxy_set_header Connection "upgrade";' "$wsconf")" = "1" ] \
		|| fail "websocket site is missing the Connection \"upgrade\" header"
	grep -q 'proxy_http_version 1.1;' "$wsconf" \
		|| fail "websocket site is missing proxy_http_version 1.1"
	ok "low: websocket reverse proxy only sets Connection upgrade"

	# --- WebSocket sites get a long default read timeout -------------------
	[ "$(grep -c 'proxy_read_timeout' "$wsconf")" = "1" ] \
		|| fail "websocket site without explicit read timeout has no single default"
	grep -q 'proxy_read_timeout 3600s;' "$wsconf" \
		|| fail "websocket site is missing the 3600s default read timeout"
	UCI_STORE[nginx_manager.ws.proxy_read_timeout]="120s"
	generate_all || fail "generate_all failed for websocket site with explicit timeout"
	[ "$(grep -c 'proxy_read_timeout' "$wsconf")" = "1" ] \
		|| fail "explicit read timeout duplicated the default"
	grep -q 'proxy_read_timeout 120s;' "$wsconf" \
		|| fail "explicit websocket read timeout was overwritten"
	grep -q 'proxy_read_timeout 3600s;' "$wsconf" \
		&& fail "default read timeout leaked next to explicit value"
	unset 'UCI_STORE[nginx_manager.ws.proxy_read_timeout]'
	ok "low: websocket read timeout defaults to 3600s but honours explicit value"

	# --- plain HTTP reverse proxy keeps Connection "" ----------------------
	UCI_STORE[nginx_manager.ws.websocket]="0"
	generate_all || fail "generate_all failed for plain proxy site"
	grep -q 'proxy_set_header Connection "";' "$wsconf" \
		|| fail "plain HTTP reverse proxy lost Connection \"\""
	grep -q 'proxy_set_header Upgrade' "$wsconf" \
		&& fail "plain HTTP reverse proxy emitted Upgrade header"
	grep -q 'proxy_read_timeout' "$wsconf" \
		&& fail "plain HTTP reverse proxy should not emit a default read timeout"
	ok "low: plain HTTP reverse proxy keeps Connection \"\""

	# --- shared domain on two HTTPS ports: port-80 redirect emitted once ----
	reset_world
	add_site "first_https" "first" 1
	UCI_STORE[nginx_manager.first_https.server_name]="shared.example.com"
	UCI_STORE[nginx_manager.first_https.listen_port]="5686"
	add_site "second_https" "second" 1
	UCI_STORE[nginx_manager.second_https.server_name]="shared.example.com"
	UCI_STORE[nginx_manager.second_https.listen_port]="9083"
	# A disabled site on the same domain must not claim the redirect endpoint.
	add_site "shared_disabled" "disabled shared" 0
	UCI_STORE[nginx_manager.shared_disabled.server_name]="shared.example.com"
	UCI_STORE[nginx_manager.shared_disabled.listen_port]="9999"
	generate_all || fail "generate_all failed for shared-domain sites"
	grep -q 'return 301' "$MANAGED_DIR/disabled/shared_disabled.conf.disabled" \
		&& fail "disabled site emitted an HTTP redirect block"
	grep -q 'listen 80;' "$MANAGED_DIR/disabled/shared_disabled.conf.disabled" \
		&& fail "disabled site emitted an HTTP listen block"
	# config_foreach walks an unordered set; whichever site is generated first
	# owns the redirect, so only the totals and per-owner consistency matter.
	redir_owners="$(grep -l '^    return 301 ' "$MANAGED_DIR/sites/first_https.conf" "$MANAGED_DIR/sites/second_https.conf" | wc -l | tr -d ' ')"
	[ "${redir_owners}" = "1" ] \
		|| fail "shared-domain redirect emitted in ${redir_owners} files (expected 1)"
	if grep -q '^    return 301 ' "$MANAGED_DIR/sites/first_https.conf"; then
		grep -q 'return 301 https://\$host:5686' "$MANAGED_DIR/sites/first_https.conf" \
			|| fail "first shared-domain site redirected to the wrong HTTPS port"
		grep -q '^    listen 80;' "$MANAGED_DIR/sites/second_https.conf" \
			&& fail "second shared-domain site emitted a duplicate port-80 redirect block"
	else
		grep -q 'return 301 https://\$host:9083' "$MANAGED_DIR/sites/second_https.conf" \
			|| fail "second shared-domain site redirected to the wrong HTTPS port"
		grep -q '^    listen 80;' "$MANAGED_DIR/sites/first_https.conf" \
			&& fail "first shared-domain site emitted a duplicate port-80 redirect block"
	fi
	grep -q 'listen 5686 ssl;' "$MANAGED_DIR/sites/first_https.conf" \
		|| fail "first shared-domain site lost its HTTPS server block"
	grep -q 'listen 9083 ssl;' "$MANAGED_DIR/sites/second_https.conf" \
		|| fail "second shared-domain site lost its HTTPS server block"
	grep -q 'already served by another site' "$TMP/gen.log" \
		|| fail "duplicate redirect was skipped without a warning"
	ok "low: duplicate HTTP redirect for a shared domain is emitted once"

	# --- identical listen endpoint + server_name is reported ----------------
	add_site "third_https" "third" 1
	UCI_STORE[nginx_manager.third_https.server_name]="shared.example.com"
	UCI_STORE[nginx_manager.third_https.listen_port]="5686"
	generate_all || fail "generate_all failed for endpoint conflict site"
	grep -q 'reuses shared.example.com on port 5686' "$TMP/gen.log" \
		|| fail "duplicate server_name/listen_port conflict was not logged"
	ok "low: duplicate server_name on the same port is logged"

	# --- port-80 redirect must not duplicate a real site on the same name/port --
	reset_world
	add_site "plain80" "plain80" 1
	UCI_STORE[nginx_manager.plain80.server_name]="both.example.com"
	UCI_STORE[nginx_manager.plain80.listen_port]="80"
	UCI_STORE[nginx_manager.plain80.ssl_cert]=""
	UCI_STORE[nginx_manager.plain80.redirect_https]="0"
	add_site "tls8443" "tls8443" 1
	UCI_STORE[nginx_manager.tls8443.server_name]="both.example.com"
	UCI_STORE[nginx_manager.tls8443.listen_port]="8443"
	UCI_STORE[nginx_manager.tls8443.redirect_https]="1"
	generate_all || fail "generate_all failed with a plain site and a TLS redirect"
	grep -q '^    listen 80;' "$MANAGED_DIR/sites/plain80.conf" \
		|| fail "plain HTTP site on port 80 was not generated"
	grep -q '^    listen 80;' "$MANAGED_DIR/sites/tls8443.conf" \
		&& fail "TLS site emitted a port-80 redirect that duplicates an existing site"
	grep -q 'conflicts with another site listening on that port' "$TMP/gen.log" \
		|| fail "port-80 redirect conflict with a real site was not logged"
	ok "low: port-80 redirect is skipped when another site already owns that name/port"

	# Same scenario with the TLS site registered first.
	reset_world
	add_site "tls_first" "tls_first" 1
	UCI_STORE[nginx_manager.tls_first.server_name]="both2.example.com"
	UCI_STORE[nginx_manager.tls_first.listen_port]="8443"
	UCI_STORE[nginx_manager.tls_first.redirect_https]="1"
	add_site "plain_second" "plain_second" 1
	UCI_STORE[nginx_manager.plain_second.server_name]="both2.example.com"
	UCI_STORE[nginx_manager.plain_second.listen_port]="80"
	UCI_STORE[nginx_manager.plain_second.ssl_cert]=""
	UCI_STORE[nginx_manager.plain_second.redirect_https]="0"
	generate_all || fail "generate_all failed with a TLS site and a plain port-80 site"
	grep -q '^    listen 80;' "$MANAGED_DIR/sites/plain_second.conf" \
		|| fail "plain HTTP site on port 80 was not generated (reverse order)"
	grep -q '^    listen 80;' "$MANAGED_DIR/sites/tls_first.conf" \
		&& fail "TLS site emitted a port-80 redirect despite an existing plain site (reverse order)"
	ok "low: port-80 redirect conflict handling is independent of site order"

	# --- empty cert_path/key_path fall back to the cert directory -----------
	reset_world
	UCI_STORE[nginx_manager.cert1.cert_path]=""
	UCI_STORE[nginx_manager.cert1.key_path]=""
	add_site "empty_cert_paths" "empty paths" 1
	generate_all || fail "generate_all failed for empty cert_path/key_path"
	ecp="$MANAGED_DIR/sites/empty_cert_paths.conf"
	grep -q 'ssl_certificate ;' "$ecp" && fail "empty cert_path produced an empty ssl_certificate directive"
	grep -q "ssl_certificate $TMP/certs/cert1/fullchain.pem;" "$ecp" \
		|| fail "empty cert_path did not fall back to the cert directory"
	grep -q "ssl_certificate_key $TMP/certs/cert1/privkey.pem;" "$ecp" \
		|| fail "empty key_path did not fall back to the cert directory"
	ok "low: empty cert_path/key_path fall back to cert directory defaults"

	# --- B1: failed nginx -t restores the pre-apply state (auto_backup=0) --
	reset_world
	add_site "my_site_example_com" "my-site.example.com" 1
	printf 'previous-site\n' > "$MANAGED_DIR/keep.conf"
	printf 'previous-global\n' > "$MANAGED_DIR/00-global.conf"

	test_calls=0
	test_nginx_config() {
		test_calls=$((test_calls + 1))
		[ "$test_calls" -le 2 ] || return 0
		printf 'nginx: [emerg] invalid log level "(Copy).error.log"\n'
		return 1
	}
	reload_nginx() { return 0; }
	record_test_result() { :; }

	if apply_output="$(apply_config 2>&1)"; then
		fail "apply_config returned success for a config that fails nginx -t"
	fi
	case "$apply_output" in
		*'"error":"config_test_failed"'*) ;;
		*) fail "apply did not report config_test_failed: $apply_output" ;;
	esac
	[ -f "$MANAGED_DIR/keep.conf" ] || fail "rollback deleted pre-existing managed files"
	[ "$(cat "$MANAGED_DIR/keep.conf")" = "previous-site" ] \
		|| fail "rollback did not restore pre-existing file contents"
	[ -f "$MANAGED_DIR/00-global.conf" ] && [ "$(cat "$MANAGED_DIR/00-global.conf")" = "previous-global" ] \
		|| fail "rollback did not restore 00-global.conf"
	[ ! -e "$MANAGED_DIR/sites/my_site_example_com.conf" ] \
		|| fail "rejected config was left in the managed directory"
	ok "B1: failed config test rolls back to the pre-apply snapshot"

	# --- B1: copy errors abort apply instead of silently succeeding --------
	reset_world
	add_site "my_site_example_com" "my-site.example.com" 1
	printf 'previous-global\n' > "$MANAGED_DIR/00-global.conf"
	mkdir -p "$MANAGED_DIR/sites/my_site_example_com.conf"   # cp onto a dir fails
	test_nginx_config() { return 0; }
	if apply_output="$(apply_config 2>&1)"; then
		fail "apply_config ignored a failed copy into the managed directory"
	fi
	case "$apply_output" in
		*'"error":"generate_failed"'*) ;;
		*) fail "copy failure not reported as generate_failed: $apply_output" ;;
	esac
	[ -d "$MANAGED_DIR/sites/my_site_example_com.conf" ] \
		|| fail "rollback did not restore the pre-apply snapshot after a copy error"
	[ "$(cat "$MANAGED_DIR/00-global.conf")" = "previous-global" ] \
		|| fail "rollback lost 00-global.conf after a copy error"
	# The standalone `generate` path used by init.d/acme must roll back too.
	if generate_with_rollback; then
		fail "generate_with_rollback ignored a failed copy"
	fi
	[ "$(cat "$MANAGED_DIR/00-global.conf")" = "previous-global" ] \
		|| fail "generate_with_rollback did not restore the pre-apply snapshot"
	ok "B1: cp failures abort apply and are rolled back"

	# --- low: a failed reload rolls back the on-disk configuration --------
	reset_world
	add_site "my_site_example_com" "my-site.example.com" 1
	printf 'previous-global\n' > "$MANAGED_DIR/00-global.conf"
	test_nginx_config() { return 0; }
	reload_nginx() { printf 'reload exploded\n'; return 1; }
	if apply_output="$(apply_config 2>&1)"; then
		fail "apply_config reported success although reload failed"
	fi
	case "$apply_output" in
		*'"error":"reload_failed"'*) ;;
		*) fail "reload failure not reported: $apply_output" ;;
	esac
	[ "$(cat "$MANAGED_DIR/00-global.conf")" = "previous-global" ] \
		|| fail "failed reload left the rejected configuration on disk"
	ok "low: failed reload rolls back to the pre-apply state"

	# --- B1: backups and restore follow a custom managed_dir --------------
	reset_world
	mkdir -p "$MANAGED_DIR/sites"
	printf 'v1\n' > "$MANAGED_DIR/sites/site1.conf"
	create_backup 1 || fail "create_backup failed"
	backup_dir="$(ls -1d "$BACKUP_DIR"/20* | tail -1)"
	[ -f "$backup_dir/managed/sites/site1.conf" ] \
		|| fail "backup does not contain the custom managed_dir"
	printf 'v2\n' > "$MANAGED_DIR/sites/site1.conf"
	printf 'stale\n' > "$MANAGED_DIR/sites/stale.conf"
	restore_latest_backup || fail "restore_latest_backup failed for a custom managed_dir"
	[ "$(cat "$MANAGED_DIR/sites/site1.conf")" = "v1" ] \
		|| fail "restore did not bring back the backed-up content"
	[ ! -e "$MANAGED_DIR/sites/stale.conf" ] \
		|| fail "restore left files that were not part of the backup"
	ok "B1: backup/restore honour a non-default managed_dir"

	# --- B1: restore without usable backup data must fail, not wipe --------
	mkdir -p "$BACKUP_DIR/2099-01-01-000000/nginx"
	if restore_latest_backup; then
		fail "restore_latest_backup succeeded without managed data"
	fi
	[ "$(cat "$MANAGED_DIR/sites/site1.conf")" = "v1" ] \
		|| fail "a failed restore wiped the managed directory"
	ok "B1: restore without backup data fails without deleting files"

	# --- B1/A: an unresolved managed_dir must never be snapshotted ---------
	MANAGED_DIR=""
	if snapshot_managed_dir; then
		fail "snapshot_managed_dir accepted an empty MANAGED_DIR"
	fi
	[ -z "${PRE_APPLY_SNAPSHOT}" ] || fail "empty MANAGED_DIR left a snapshot behind"
	ok "B1: empty MANAGED_DIR is rejected before snapshotting"

	# --- B/A: fresh-process generate must not wipe the live tree ----------
	# init.d and ACME call `generate` in a new process where MANAGED_DIR is still
	# empty until load_global_config runs. Injection: BUILD_DIR under /proc is
	# unwritable even for root, so generation fails right after the snapshot.
	fresh="$TMP/fresh"
	mkdir -p "$fresh/managed/sites" "$fresh/bin"
	printf 'keep-me\n' > "$fresh/managed/sites/keep.conf"
	printf 'old-global\n' > "$fresh/managed/00-global.conf"
	cat > "$fresh/bin/uci" <<EOF
#!/bin/sh
while [ "\${1:-}" = "-q" ]; do shift; done
[ "\${1:-}" = "get" ] || exit 0
case "\${2:-}" in
	nginx_manager.global.managed_dir) printf '%s\n' "$fresh/managed" ;;
	nginx_manager.global.auto_backup) printf '0\n' ;;
	nginx_manager.global.test_before_reload) printf '1\n' ;;
	nginx_manager.global.max_backups) printf '10\n' ;;
	nginx_manager.global.cert_dir) printf '%s\n' "$fresh/certs" ;;
	nginx_manager.global.backup_dir) printf '%s\n' "$fresh/backups" ;;
	*) exit 1 ;;
esac
EOF
	chmod +x "$fresh/bin/uci"
	cat > "$fresh/run.sh" <<EOF
#!/bin/sh
logger() { :; }
. "$TMP/gen.sh"
BUILD_DIR="/proc/nginx-manager-fresh-\$\$"
LOG_STATE_DIR="$fresh/logstate"
generate_with_rollback
rc=\$?
echo "RC=\$rc"
exit \$rc
EOF
	before="$(find "$fresh/managed" -type f -exec sha256sum {} + | sort)"
	if PATH="$fresh/bin:$PATH" bash "$fresh/run.sh" > "$fresh/out" 2>&1; then
		fail "fresh-process generate succeeded with an unwritable build directory"
	fi
	grep -q 'RC=1' "$fresh/out" || fail "fresh-process generate returned success: $(cat "$fresh/out")"
	after="$(find "$fresh/managed" -type f -exec sha256sum {} + | sort)"
	[ "$before" = "$after" ] || fail "fresh-process generate modified the managed tree"
	[ "$(cat "$fresh/managed/sites/keep.conf")" = "keep-me" ] \
		|| fail "fresh-process generate wiped the live site"
	ok "A: fresh-process generate failure keeps the managed tree intact"

	# --- B: unwritable BUILD_DIR aborts apply before sync -----------------
	reset_world
	add_site "my_site_example_com" "my-site.example.com" 1
	printf 'sentinel-global\n' > "$MANAGED_DIR/00-global.conf"
	printf 'sentinel-site\n' > "$MANAGED_DIR/sites/keep.conf"
	before="$(find "$MANAGED_DIR" -type f -exec sha256sum {} + | sort)"
	orig_build="$BUILD_DIR"
	BUILD_DIR="/proc/nginx-manager-apply-test-$$"
	test_nginx_config() { return 0; }
	reload_nginx() { return 0; }
	if apply_output="$(apply_config 2>&1)"; then
		fail "apply_config succeeded although the build directory is unwritable"
	fi
	case "$apply_output" in
		*'"error":"generate_failed"'*) ;;
		*) fail "unwritable BUILD_DIR was not reported as generate_failed: $apply_output" ;;
	esac
	after="$(find "$MANAGED_DIR" -type f -exec sha256sum {} + | sort)"
	[ "$before" = "$after" ] || fail "apply changed the managed tree after a build failure"
	BUILD_DIR="$orig_build"
	ok "B: unwritable BUILD_DIR returns generate_failed without touching managed files"

	# --- B: one failing site aborts generation before sync ----------------
	reset_world
	add_site "good_site" "good.example.com" 1
	# A site without server_name makes its generator return 1; the failure must
	# propagate instead of silently dropping that site from the synced tree.
	UCI_TYPE[nginx_manager.broken_site]="site"
	UCI_STORE[nginx_manager.broken_site.name]="broken.example.com"
	UCI_STORE[nginx_manager.broken_site.mode]="static"
	UCI_STORE[nginx_manager.broken_site.root]="/www/broken"
	UCI_STORE[nginx_manager.broken_site.enabled]="1"
	printf 'sentinel\n' > "$MANAGED_DIR/keep.conf"
	before="$(find "$MANAGED_DIR" -type f -exec sha256sum {} + | sort)"
	if generate_with_rollback; then
		fail "generate_with_rollback ignored a per-site generation failure"
	fi
	[ ! -e "$MANAGED_DIR/sites/good_site.conf" ] \
		|| fail "generation synced a partial tree despite a failing site"
	after="$(find "$MANAGED_DIR" -type f -exec sha256sum {} + | sort)"
	[ "$before" = "$after" ] || fail "partial generation modified the managed tree"
	ok "B: per-site generation failures abort before sync and roll back"

	# --- low: template rewrite/restore keeps original bytes ----------------
	template_sample="$TMP/uci.conf.template.sample"
	printf '\tclient_max_body_size 8m;\n  server_tokens on;\n\n# keep me\n' > "$template_sample"
	template_sha_before="$(sha256sum "$template_sample" | awk '{print $1}')"
	max_body="1m"
	keepalive=""
	gzip=""
	server_tokens="off"
	sendfile=""
	tcp_nopush=""
	tcp_nodelay=""
	access_log=""
	error_log=""
	ssl_session_timeout=""
	ssl_session_cache=""
	ssl_session_tickets=""
	ssl_stapling_managed=""
	ssl_buffer_size=""
	http2=""
	http3="0"
	http3_stream_buffer_size=""
	_strip_directives_from_file "$template_sample" || fail "template strip failed"
	first_line="$(sed -n '1p' "$template_sample")"
	[ "$first_line" = "$(printf '#managed-by-nginx-manager \tclient_max_body_size 8m;')" ] \
		|| fail "stripped template lost original indentation: $(cat "$template_sample")"
	_restore_directives_in_file "$template_sample" || fail "template restore failed"
	template_sha_after="$(sha256sum "$template_sample" | awk '{print $1}')"
	[ "$template_sha_before" = "$template_sha_after" ] \
		|| fail "template restore is not byte-identical"
	ok "low: template strip/restore preserves original bytes"

	# --- large_client_header_buffers: safe default and validation ----------
	reset_world
	add_site "lchb_site" "lchb.example.com" 1
	generate_all || fail "generate_all failed for global header buffers default"
	[ -f "$MANAGED_DIR/00-global.conf" ] || fail "global conf was not generated"
	grep -q '^large_client_header_buffers 4 8k;$' "$MANAGED_DIR/00-global.conf" \
		|| fail "default large_client_header_buffers 4 8k missing: $(cat "$MANAGED_DIR/00-global.conf")"
	set_global large_client_header_buffers "6 16k"
	generate_all || fail "generate_all failed for custom header buffers"
	grep -q '^large_client_header_buffers 6 16k;$' "$MANAGED_DIR/00-global.conf" \
		|| fail "custom large_client_header_buffers value not honoured"
	set_global large_client_header_buffers "bad; include /etc/passwd"
	generate_all || fail "generate_all failed for invalid header buffers value"
	grep -q '^large_client_header_buffers 4 8k;$' "$MANAGED_DIR/00-global.conf" \
		|| fail "invalid large_client_header_buffers did not fall back to 4 8k"
	grep -q 'Invalid large_client_header_buffers' "$TMP/gen.log" \
		|| fail "invalid large_client_header_buffers did not log a warning"
	set_global large_client_header_buffers "4 0k"
	generate_all || fail "generate_all failed for zero header buffer size"
	grep -q '^large_client_header_buffers 4 8k;$' "$MANAGED_DIR/00-global.conf" \
		|| fail "zero header buffer size did not fall back to 4 8k"
	set_global large_client_header_buffers "4 8192"
	generate_all || fail "generate_all failed for byte-sized header buffers"
	grep -q '^large_client_header_buffers 4 8192;$' "$MANAGED_DIR/00-global.conf" \
		|| fail "byte-sized large_client_header_buffers value was not honoured"
	# OpenWrt's template line must be commented out instead of duplicated
	template_sample_lchb="$TMP/uci.conf.template.lchb"
	printf '\tlarge_client_header_buffers 2 1k;\n' > "$template_sample_lchb"
	max_body=""
	keepalive=""
	gzip=""
	server_tokens=""
	sendfile=""
	tcp_nopush=""
	tcp_nodelay=""
	access_log=""
	error_log=""
	ssl_session_timeout=""
	ssl_session_cache=""
	ssl_session_tickets=""
	ssl_stapling_managed=""
	ssl_buffer_size=""
	http2=""
	http3="0"
	http3_stream_buffer_size=""
	_strip_directives_from_file "$template_sample_lchb" || fail "header buffer template strip failed"
	[ "$(sed -n '1p' "$template_sample_lchb")" = "$(printf '#managed-by-nginx-manager \tlarge_client_header_buffers 2 1k;')" ] \
		|| fail "template large_client_header_buffers was not commented: $(cat "$template_sample_lchb")"
	ok "low: large_client_header_buffers defaults to 4 8k, validates input and overrides the 1k template"

	# --- ACME challenge cleanup: stale removed, active preserved -----------
	reset_world
	add_site "acme_site" "acme.example.com" 1
	ACME_CHALLENGE_CONF="$TMP/acme-challenge.conf"
	ACME_CHALLENGE_ACTIVE_MARKER="$TMP/acme.active"
	printf 'server { listen 80; server_name acme.example.com; }\n' > "$ACME_CHALLENGE_CONF"
	: > "$ACME_CHALLENGE_ACTIVE_MARKER"
	generate_all || fail "generate_all failed while an ACME challenge was active"
	[ -f "$ACME_CHALLENGE_CONF" ] \
		|| fail "generate_all deleted an active ACME challenge config"
	rm -f "$ACME_CHALLENGE_ACTIVE_MARKER"
	generate_all || fail "generate_all failed while cleaning a stale ACME challenge"
	[ ! -e "$ACME_CHALLENGE_CONF" ] \
		|| fail "generate_all kept a stale ACME challenge config without the active marker"
	ACME_CHALLENGE_CONF="/etc/nginx/conf.d/luci-manager-acme-challenge.conf"
	ACME_CHALLENGE_ACTIVE_MARKER="/var/run/nginx-manager-acme.active"
	ok "low: stale ACME challenge config is cleaned, active one is preserved"


	# --- low: normalized endpoints, custom parsing, redirect owner --------
	reset_world
	key_a="$(redirect_endpoint_key 'Example.COM.' '[::1]' '080')"
	key_b="$(redirect_endpoint_key 'example.com' '::1' '80')"
	[ "${key_a}" = "${key_b}" ] || fail "endpoint key normalization mismatch: ${key_a} vs ${key_b}"

	add_site "v6_auto" "v6-auto" 1
	UCI_STORE[nginx_manager.v6_auto.server_name]="shared6.example.com"
	UCI_STORE[nginx_manager.v6_auto.listen_addr]="::1"
	UCI_STORE[nginx_manager.v6_auto.listen_port]="8443"
	UCI_STORE[nginx_manager.v6_auto.redirect_http_port]="080"
	add_site "v6_owner" "v6-owner" 1
	UCI_STORE[nginx_manager.v6_owner.server_name]="shared6.example.com"
	UCI_STORE[nginx_manager.v6_owner.listen_addr]="[::1]"
	UCI_STORE[nginx_manager.v6_owner.listen_port]="9443"
	UCI_STORE[nginx_manager.v6_owner.redirect_http_port]="80"
	UCI_STORE[nginx_manager.v6_owner.redirect_owner]="1"
	generate_all || fail "generate_all failed for normalized IPv6 owner sites"
	grep -q 'return 301 https://\$host:9443\$request_uri;' "$MANAGED_DIR/sites/v6_owner.conf" \
		|| fail "explicit redirect_owner did not own the HTTP redirect"
	grep -q 'return 301' "$MANAGED_DIR/sites/v6_auto.conf" \
		&& fail "non-owner emitted a duplicate HTTP redirect"
	grep -q 'listen \[::1\]:80;' "$MANAGED_DIR/sites/v6_owner.conf" \
		|| fail "redirect port leading zero was not normalized in output"
	grep -q 'already served by another site (v6_owner)' "$TMP/gen.log" \
		|| fail "skipped redirect did not name the owning site"
	plan="$(do_redirect_plan)"
	printf '%s\n' "${plan}" | awk -F '\t' '$1=="v6_owner" && $2=="active" { ok=1 } END { exit !ok }' \
		|| fail "redirect-plan did not mark v6_owner active: ${plan}"
	printf '%s\n' "${plan}" | awk -F '\t' '$1=="v6_auto" && $2=="skipped" && $3=="v6_owner" { ok=1 } END { exit !ok }' \
		|| fail "redirect-plan did not mark v6_auto skipped by v6_owner: ${plan}"

	# Two explicit owners: deterministic lexical winner + warning.
	UCI_STORE[nginx_manager.v6_auto.redirect_owner]="1"
	generate_all || fail "generate_all failed with duplicate explicit owners"
	redirect_count="$(grep -l '^    return 301 ' "$MANAGED_DIR/sites/v6_auto.conf" "$MANAGED_DIR/sites/v6_owner.conf" | wc -l | tr -d ' ')"
	[ "${redirect_count}" = "1" ] || fail "duplicate explicit owners emitted ${redirect_count} redirects"
	grep -q 'Multiple sites request HTTP redirect ownership' "$TMP/gen.log" \
		|| fail "duplicate explicit owners did not log a warning"
	ok "low: endpoint normalization, explicit redirect ownership and redirect-plan"

	# --- low: same-port HTTP→HTTPS redirect via error_page 497 ------------
	reset_world
	add_site "same_port_site" "same-port" 1
	UCI_STORE[nginx_manager.same_port_site.server_name]="same-port.example.com"
	UCI_STORE[nginx_manager.same_port_site.listen_port]="5686"
	UCI_STORE[nginx_manager.same_port_site.redirect_http_port]="5686"
	generate_all || fail "generate_all failed for same-port redirect site"
	conf="$MANAGED_DIR/sites/same_port_site.conf"
	grep -q 'error_page 497 =301 https://\$host:\$server_port\$request_uri;' "$conf" \
		|| fail "same-port redirect did not emit error_page 497"
	server_blocks="$(grep -c '^server {' "$conf")"
	[ "${server_blocks}" = "1" ] || fail "same-port redirect emitted ${server_blocks} server blocks"
	plan="$(do_redirect_plan)"
	printf '%s\n' "${plan}" | awk -F '\t' '$1=="same_port_site" && $2=="same_port" { ok=1 } END { exit !ok }' \
		|| fail "redirect-plan did not mark same-port redirect: ${plan}"

	# Separate port 80 redirect still coexists with the same-port 497 handler.
	UCI_STORE[nginx_manager.same_port_site.redirect_http_port]=""
	generate_all || fail "generate_all failed for port-80 redirect site"
	grep -q 'error_page 497' "$conf" || fail "port-80 redirect site lost same-port 497 redirect"
	grep -q 'listen 80;' "$conf" || fail "port-80 redirect site missing port-80 listener"
	grep -q 'return 301 https://\$host:5686\$request_uri;' "$conf" \
		|| fail "port-80 redirect target did not use the site HTTPS port"

	# Disabling HTTP→HTTPS must remove both redirect behaviours.
	UCI_STORE[nginx_manager.same_port_site.redirect_https]="0"
	generate_all || fail "generate_all failed with HTTP redirect disabled"
	grep -q 'error_page 497' "$conf" \
		&& fail "same-port redirect stayed enabled after disabling HTTP redirect"
	grep -q 'return 301' "$conf" \
		&& fail "HTTP redirect stayed enabled after disabling HTTP redirect"
	ok "low: same-port redirect uses error_page 497 only when HTTP redirect is enabled"

	# --- low: custom server blocks reserve endpoints -----------------------
	reset_world
	add_site "custom_site" "custom-site" 1
	UCI_STORE[nginx_manager.custom_site.mode]="custom"
	UCI_STORE[nginx_manager.custom_site.server_name]="custom.example.com"
	UCI_STORE[nginx_manager.custom_site.custom_server_block]='# listen 80; server_name fake.example.com;
server {
    listen 080 default_server;
    server_name Custom.Example.com custom2.example.com;
    location / { listen 9999; server_name nested.example.com; }
}
server { listen 127.0.0.1:8181; server_name second.example.com; }'
	custom_eps="$(collect_custom_site_endpoints custom_site)"
	printf '%s\n' "${custom_eps}" | grep -Fqx 'custom.example.com|*|80' \
		|| fail "custom parser missed wildcard port 80 endpoint: ${custom_eps}"
	printf '%s\n' "${custom_eps}" | grep -Fqx 'custom2.example.com|*|80' \
		|| fail "custom parser missed second server_name: ${custom_eps}"
	printf '%s\n' "${custom_eps}" | grep -Fqx 'second.example.com|127.0.0.1|8181' \
		|| fail "custom parser missed explicit address/port: ${custom_eps}"
	printf '%s\n' "${custom_eps}" | grep -Fq -e 'nested.example.com' -e 'fake.example.com' \
		&& fail "custom parser read commented or nested directives: ${custom_eps}"

	add_site "custom_tls" "custom-tls" 1
	UCI_STORE[nginx_manager.custom_tls.server_name]="custom.example.com"
	UCI_STORE[nginx_manager.custom_tls.listen_port]="5686"
	generate_all || fail "generate_all failed with custom endpoint collision"
	grep -q 'return 301' "$MANAGED_DIR/sites/custom_tls.conf" \
		&& fail "HTTP redirect was emitted although a custom site listens on port 80"
	grep -q 'conflicts with another site listening on that port' "$TMP/gen.log" \
		|| fail "custom endpoint conflict did not emit a warning"

	add_site "custom_inc" "custom-inc" 1
	UCI_STORE[nginx_manager.custom_inc.mode]="custom"
	UCI_STORE[nginx_manager.custom_inc.server_name]="inc.example.com"
	UCI_STORE[nginx_manager.custom_inc.custom_server_block]='server { listen 8088; server_name inc.example.com; include /etc/nginx/extra.conf; }'
	generate_all || fail "generate_all failed for custom site with include"
	grep -q "custom server block contains include" "$TMP/gen.log" \
		|| fail "custom block include was not reported as incomplete parsing"
	ok "low: custom server blocks reserve parsed endpoints and warn on include"

	# --- low: historical invalid cert paths and missing references ---------
	reset_world
	UCI_STORE[nginx_manager.cert1.cert_path]="/tmp/evil; return 200;"
	UCI_STORE[nginx_manager.cert1.key_path]="relative/key.pem"
	add_site "evilssl" "evil-ssl" 1
	generate_all || fail "generate_all failed while sanitizing historical cert paths"
	evil_conf="$MANAGED_DIR/sites/evilssl.conf"
	grep -q "ssl_certificate $TMP/certs/cert1/fullchain.pem;" "$evil_conf" \
		|| fail "invalid cert_path did not fall back to the default"
	grep -q "ssl_certificate_key $TMP/certs/cert1/privkey.pem;" "$evil_conf" \
		|| fail "relative key_path did not fall back to the default"
	grep -q 'return 200' "$evil_conf" \
		&& fail "unsafe cert_path leaked into generated nginx config"
	grep -q 'not a safe absolute path' "$TMP/gen.log" \
		|| fail "unsafe cert_path did not log a warning"

	reset_world
	add_site "gonecert" "gone-cert" 1
	UCI_STORE[nginx_manager.gonecert.ssl_cert]="ghost"
	if generate_all; then
		fail "generate_all accepted a site referencing a deleted certificate"
	fi
	grep -q "referenced certificate 'ghost' does not exist" "$TMP/gen.log" \
		|| fail "missing certificate reference did not log a clear error"

	reset_world
	add_site "badtype" "bad-type" 1
	UCI_STORE[nginx_manager.cert1.type]="bogus"
	if generate_all; then
		fail "generate_all accepted an unsupported certificate type"
	fi
	grep -q "unsupported type 'bogus'" "$TMP/gen.log" \
		|| fail "unsupported cert type did not log a clear error"
	ok "low: historical cert paths are sanitized and invalid cert references abort generation"

	# --- C: failed restore keeps stale managed files and reports failure ----
	reset_world
	BACKUP_DIR="$TMP/c-backups"
	rm -rf "$BACKUP_DIR"
	mkdir -p "$BACKUP_DIR/2020-01-01-000000/managed"
	printf 'from-backup\n' > "$BACKUP_DIR/2020-01-01-000000/managed/frombackup.conf"
	printf 'stale\n' > "$MANAGED_DIR/stale.conf"
	PRE_APPLY_SNAPSHOT=""
	snapshot_managed_dir || fail "snapshot failed for restore failure test"
	chmod 500 "$MANAGED_DIR"
	if restore_managed_snapshot 2>/dev/null; then
		chmod 700 "$MANAGED_DIR"
		fail "restore_managed_snapshot ignored an rm failure"
	fi
	if restore_latest_backup 2>/dev/null; then
		chmod 700 "$MANAGED_DIR"
		fail "restore_latest_backup ignored an rm failure"
	fi
	if rollback_managed_config 2>/dev/null; then
		chmod 700 "$MANAGED_DIR"
		fail "rollback_managed_config ignored restore failures"
	fi
	[ -f "$MANAGED_DIR/stale.conf" ] && [ "$(cat "$MANAGED_DIR/stale.conf")" = "stale" ] \
		|| fail "failed restore removed the stale managed file"
	[ ! -e "$MANAGED_DIR/frombackup.conf" ] \
		|| fail "restore_latest_backup copied files after rm failed"
	chmod 700 "$MANAGED_DIR"
	restore_latest_backup || fail "restore_latest_backup failed after permissions were restored"
	[ -f "$MANAGED_DIR/frombackup.conf" ] || fail "restore_latest_backup did not restore after recovery"
	[ ! -e "$MANAGED_DIR/stale.conf" ] || fail "restore_latest_backup left the stale file behind"
	discard_managed_snapshot
	ok "C: restore failures propagate and stale files remain untouched"
) || exit 1

# ===========================================================================
# RPC behaviour
# ===========================================================================
(
	# shellcheck disable=SC1090
	. "$TMP/rpc.sh"
	# shellcheck disable=SC1090
	. "$TMP/stubs.sh"

	declare -A J=()
	json_init() { J=(); }
	json_add_string() { J["$1"]="$2"; }
	json_add_int() { J["$1"]="$2"; }
	json_add_object() { :; }
	json_close_object() { :; }
	json_add_array() { :; }
	json_close_array() { :; }
	json_load() { :; }
	json_dump() {
		local key
		for key in "${!J[@]}"; do
			printf '%s=%s\n' "$key" "${J[$key]}"
		done | sort
	}
	json_get_var() {
		local var="$1" ref="IN_$2"
		printf -v "$var" '%s' "${!ref:-}"
	}
	run_apply_or_error() { return 0; }

	# The host tests run unprivileged against real /etc paths; stub the parts
	# of restore_pre_restore_state that touch /etc/nginx, /etc/config and the
	# init script. Managed-directory restore stays real.
	restore_nginx_tree_from_backup() { return 0; }
	restore_config_files_from_backup() { return 0; }
	reload_nginx_service() { return 0; }

	# set_site calls the generator directly; stub it for the RPC tests.
	printf '#!/bin/sh\nexit 0\n' > "$TMP/fake-gen"
	chmod +x "$TMP/fake-gen"
	NGINX_MANAGER_GEN="$TMP/fake-gen"

	reset_in() {
		unset IN_id IN_name IN_mode IN_server_name IN_listen_addr IN_listen_port \
			IN_proxy_pass IN_root IN_index IN_websocket IN_proxy_type IN_grpc_path \
			IN_grpc_pass IN_custom_proxy_headers IN_redirect_https IN_redirect_http_port IN_redirect_owner \
			IN_proxy_host IN_proxy_xff IN_proxy_xfp IN_proxy_xri IN_ssl_cert \
			IN_ssl_protocols IN_ssl_ciphers IN_hsts_max_age IN_access_log IN_error_log \
			IN_custom_server_block IN_redirect_target IN_enabled IN_proxy_connect_timeout \
			IN_proxy_read_timeout IN_proxy_send_timeout IN_create IN_path IN_target \
			IN_dir IN_content IN_perms IN_type IN_cert_path IN_key_path \
			IN_domain IN_cert_content IN_key_content IN_lines IN_filter IN_site 2>/dev/null || true
	}

	# handle_set_site mutates the UCI stubs, so it must run in this shell:
	# $(...) would run it in a subshell and discard the stored values.
	run_set() {
		handle_set_site > "$TMP/val.out" 2>&1
		r="$(cat "$TMP/val.out")"
	}

	uci_reset
	set_global managed_dir "$TMP/managed"
	set_global cert_dir "$TMP/certs"
	set_global backup_dir "$TMP/backups"

	# --- get_core_config exposes large_client_header_buffers ---------------
	handle_get_core_config > "$TMP/core.out" 2>&1
	grep -q '^large_client_header_buffers=4 8k$' "$TMP/core.out" \
		|| fail "get_core_config missing default large_client_header_buffers: $(cat "$TMP/core.out")"
	set_global large_client_header_buffers "6 16k"
	handle_get_core_config > "$TMP/core2.out" 2>&1
	grep -q '^large_client_header_buffers=6 16k$' "$TMP/core2.out" \
		|| fail "get_core_config did not return the configured large_client_header_buffers"
	unset 'UCI_STORE[nginx_manager.global.large_client_header_buffers]'
	ok "RPC: get_core_config returns large_client_header_buffers with a 4 8k default"

	UCI_TYPE[nginx_manager.web]="site"
	UCI_STORE[nginx_manager.web.name]="my-site.example.com"
	UCI_STORE[nginx_manager.web.mode]="reverse_proxy"
	UCI_STORE[nginx_manager.web.server_name]="example.com"
	UCI_STORE[nginx_manager.web.listen_port]="443"
	UCI_STORE[nginx_manager.web.enabled]="1"

	# --- B2: clone names are sanitised and unique --------------------------
	IN_id="web"
	handle_duplicate_site > "$TMP/dup1.out"
	first="$(cat "$TMP/dup1.out")"
	case "$first" in
		*'new_id=web_copy'*) ;;
		*) fail "duplicate_site did not return the new section id: $first" ;;
	esac
	clone_name="${UCI_STORE[nginx_manager.web_copy.name]:-}"
	[ -n "$clone_name" ] || fail "clone has no name"
	validate_name "$clone_name" || fail "clone name is invalid for nginx paths: $clone_name"
	case "$clone_name" in
		*' '*|*'('*|*')'*) fail "clone name still contains shell/stdlib-hostile characters: $clone_name" ;;
	esac
	case "$clone_name" in
		my-site.example.com-copy) ;;
		*) fail "unexpected sanitised clone name: $clone_name" ;;
	esac

	IN_id="web"
	handle_duplicate_site > "$TMP/dup2.out"
	second="$(cat "$TMP/dup2.out")"
	case "$second" in
		*'new_id=web_copy2'*) ;;
		*) fail "second clone did not get a unique section id: $second" ;;
	esac
	[ "${UCI_STORE[nginx_manager.web_copy2.name]:-}" = "my-site.example.com-copy2" ] \
		|| fail "second clone name is not de-duplicated: ${UCI_STORE[nginx_manager.web_copy2.name]:-}"
	ok "B2: clone names are sanitised and unique"

	# --- B3: RPC config_path and log paths match the generator -------------
	uci_reset
	set_global managed_dir "$TMP/managed"
	UCI_TYPE[nginx_manager.my_site_example_com]="site"
	UCI_STORE[nginx_manager.my_site_example_com.name]="my-site.example.com"
	UCI_STORE[nginx_manager.my_site_example_com.mode]="static"
	UCI_STORE[nginx_manager.my_site_example_com.server_name]="example.com"
	UCI_STORE[nginx_manager.my_site_example_com.listen_port]="443"
	UCI_STORE[nginx_manager.my_site_example_com.enabled]="1"

	IN_id="my_site_example_com"
	site_json="$(handle_get_site)"
	case "$site_json" in
		*"config_path=$TMP/managed/sites/my_site_example_com.conf"*) ;;
		*) fail "get_site config_path does not match the generated file: $site_json" ;;
	esac

	log_path="$(resolve_log_paths error my_site_example_com)"
	[ "$log_path" = "/var/log/nginx/my_site_example_com.error.log" ] \
		|| fail "resolve_log_paths does not use the section id: $log_path"
	ok "B3: RPC config_path/log paths match the generator naming"

	# --- Logs: all-sites ignores deleted sites and empty files --------------
	mkdir -p "$TMP/nginx-logs"
	NGINX_LOG_DIR="$TMP/nginx-logs"
	printf 'G' > "$TMP/nginx-logs/error.log"
	printf 'A' > "$TMP/nginx-logs/active.error.log"
	printf '' > "$TMP/nginx-logs/empty.error.log"
	printf 'DDD' > "$TMP/nginx-logs/deleted.error.log"
	uci_reset
	UCI_TYPE[nginx_manager.active]="site"
	UCI_TYPE[nginx_manager.empty]="site"

	log_paths="$(resolve_log_paths error "")"
	case "$log_paths" in
		*"$TMP/nginx-logs/error.log"*) ;;
		*) fail "all-sites log paths dropped the global error log: $log_paths" ;;
	esac
	case "$log_paths" in
		*"$TMP/nginx-logs/active.error.log"*) ;;
		*) fail "all-sites log paths dropped an existing site log: $log_paths" ;;
	esac
	case "$log_paths" in
		*"$TMP/nginx-logs/deleted.error.log"*) fail "all-sites log paths kept a deleted site log: $log_paths" ;;
	esac

	IN_type="error"; IN_lines="200"; IN_filter=""; IN_site=""
	log_out="$(handle_get_logs)"
	printf '%s\n' "$log_out" | grep -qx 'G' \
		|| fail "get_logs missed the global error content: $log_out"
	printf '%s\n' "$log_out" | grep -qx 'A' \
		|| fail "get_logs missed an existing site log content: $log_out"
	printf '%s\n' "$log_out" | grep -q 'deleted.error.log' \
		&& fail "get_logs included a deleted site log"
	printf '%s\n' "$log_out" | grep -q "==> $TMP/nginx-logs/empty.error.log <==" \
		&& fail "get_logs emitted a bare header for an empty log"

	IN_type="error"; IN_lines="200"; IN_filter=""; IN_site=""
	log_size_out="$(handle_get_log_size)"
	printf '%s\n' "$log_size_out" | grep -qx 'size=2' \
		|| fail "get_log_size counted deleted or empty logs: $log_size_out"

	printf '' > "$TMP/nginx-logs/error.log"
	printf '' > "$TMP/nginx-logs/active.error.log"
	IN_type="error"; IN_lines="200"; IN_filter=""; IN_site=""
	log_out="$(handle_get_logs)"
	printf '%s\n' "$log_out" | grep -qx 'content=' \
		|| fail "all-empty logs should return empty content: $log_out"
	case "$log_out" in
		*'==>'*) fail "all-empty logs emitted a bare header: $log_out" ;;
	esac

	printf 'NEEDLE\n' > "$TMP/nginx-logs/active.error.log"
	IN_type="error"; IN_lines="200"; IN_filter="MISSING"; IN_site="active"
	log_out="$(handle_get_logs)"
	printf '%s\n' "$log_out" | grep -qx 'content=' \
		|| fail "filter with no matches should return empty content: $log_out"
	case "$log_out" in
		*'==>'*) fail "filter with no matches emitted a bare header: $log_out" ;;
	esac
	NGINX_LOG_DIR="/var/log/nginx"
	ok "Logs: all-sites excludes deleted sites and empty logs return no header"

	# --- RPC site lifecycle: set/update/enable/disable/delete ------------
	uci_reset
	set_global managed_dir "$TMP/managed"
	reset_in
	IN_id="newsite"
	IN_name="new.example.com"
	IN_mode="static"
	IN_server_name="new.example.com"
	IN_root="/www/new"
	IN_listen_port="8080"
	IN_redirect_https="1"
	IN_enabled="1"
	IN_create="1"
	handle_set_site > "$TMP/set-create.out" 2>&1
	lifecycle="$(cat "$TMP/set-create.out")"
	case "$lifecycle" in
		*'result=ok'*) ;;
		*) fail "set_site(create) failed: $lifecycle" ;;
	esac
	[ "${UCI_STORE[nginx_manager.newsite.name]:-}" = "new.example.com" ] \
		|| fail "set_site did not persist the site name"
	[ "${UCI_STORE[nginx_manager.newsite.redirect_https]:-}" = "1" ] \
		|| fail "set_site did not persist redirect_https"

	reset_in
	IN_id="newsite"
	IN_name="renamed.example.com"
	IN_mode="static"
	IN_server_name="renamed.example.com"
	IN_root="/www/new"
	IN_create="0"
	IN_enabled="1"
	handle_set_site > "$TMP/set-update.out"
	[ "${UCI_STORE[nginx_manager.newsite.name]:-}" = "renamed.example.com" ] \
		|| fail "set_site(update) did not rename the site"

	reset_in
	IN_id="newsite"
	handle_enable_site > "$TMP/enable.out"
	[ "${UCI_STORE[nginx_manager.newsite.enabled]:-}" = "1" ] || fail "enable_site did not set enabled=1"
	handle_disable_site > "$TMP/disable.out"
	[ "${UCI_STORE[nginx_manager.newsite.enabled]:-}" = "0" ] || fail "disable_site did not set enabled=0"

	handle_delete_site > "$TMP/delete.out"
	case "$(cat "$TMP/delete.out")" in
		*'result=ok'*) ;;
		*) fail "delete_site failed: $(cat "$TMP/delete.out")" ;;
	esac
	[ -z "${UCI_TYPE[nginx_manager.newsite]:-}" ] || fail "delete_site left the UCI section behind"
	ok "RPC: set/update/enable/disable/delete site"

	# --- RPC site validation: clear errors before touching nginx -----------
	uci_reset
	set_global managed_dir "$TMP/managed"
	reset_in
	IN_id="bad1"; IN_name="bad.example.com"; IN_mode="reverse_proxy"
	IN_server_name="bad.example.com"; IN_proxy_pass="http://127.0.0.1:8080/"
	IN_proxy_send_timeout="1"; IN_create="1"
	run_set
	case "$r" in
		*'timeout must be at least 5s'*) ;;
		*) fail "set_site accepted a 1s proxy timeout: $r" ;;
	esac

	reset_in
	IN_id="bad1"; IN_name="bad.example.com"; IN_mode="reverse_proxy"
	IN_server_name="bad.example.com"; IN_proxy_pass="http://127.0.0.1:8080/"
	IN_proxy_read_timeout="500ms"; IN_create="1"
	run_set
	case "$r" in
		*'timeout must be at least 5s'*) ;;
		*) fail "set_site accepted a 500ms proxy timeout: $r" ;;
	esac

	reset_in
	IN_id="ok1"; IN_name="ok.example.com"; IN_mode="reverse_proxy"
	IN_server_name="ok.example.com"; IN_proxy_pass="http://127.0.0.1:8080/"
	IN_proxy_connect_timeout="10s"; IN_proxy_read_timeout="2m"; IN_proxy_send_timeout="1m30s"
	IN_create="1"
	run_set
	case "$r" in
		*'result=ok'*) ;;
		*) fail "set_site rejected valid proxy timeouts: $r" ;;
	esac
	[ "${UCI_STORE[nginx_manager.ok1.proxy_read_timeout]:-}" = "2m" ] \
		|| fail "set_site did not persist proxy_read_timeout"

	reset_in
	IN_id="bad2"; IN_name="bad2.example.com"; IN_mode="reverse_proxy"
	IN_server_name=""; IN_proxy_pass="http://127.0.0.1:8080/"; IN_create="1"
	run_set
	case "$r" in
		*'server_name is required'*) ;;
		*) fail "set_site accepted an empty server_name: $r" ;;
	esac

	reset_in
	IN_id="bad3"; IN_name="bad3.example.com"; IN_mode="reverse_proxy"
	IN_server_name="bad3.example.com"; IN_proxy_pass=""; IN_create="1"
	run_set
	case "$r" in
		*'proxy_pass is required'*) ;;
		*) fail "set_site accepted an empty proxy_pass: $r" ;;
	esac

	reset_in
	IN_id="bad4"; IN_name="bad4.example.com"; IN_mode="reverse_proxy"
	IN_server_name="bad4.example.com"; IN_proxy_pass="http://127.0.0.1:8080/; include /etc/passwd"
	IN_create="1"
	run_set
	case "$r" in
		*'invalid proxy_pass'*) ;;
		*) fail "set_site accepted a directive-injecting proxy_pass: $r" ;;
	esac

	reset_in
	IN_id="bad5"; IN_name="bad5.example.com"; IN_mode="reverse_proxy"
	IN_server_name="bad5.example.com"; IN_proxy_pass="http://127.0.0.1:8080/"
	IN_hsts_max_age="abc"; IN_create="1"
	run_set
	case "$r" in
		*'invalid hsts_max_age'*) ;;
		*) fail "set_site accepted a non-numeric hsts_max_age: $r" ;;
	esac

	reset_in
	IN_id="bad6"; IN_name="bad6.example.com"; IN_mode="static"
	IN_server_name="bad6.example.com"; IN_root=""; IN_create="1"
	run_set
	case "$r" in
		*'root is required'*) ;;
		*) fail "set_site accepted a static site without root: $r" ;;
	esac

	reset_in
	IN_id="redir1"; IN_name="redir.example.com"; IN_mode="redirect"
	IN_server_name="redir.example.com"; IN_redirect_target="//example.com/path"; IN_create="1"
	run_set
	case "$r" in
		*'result=ok'*) ;;
		*) fail "set_site rejected a protocol-relative redirect_target: $r" ;;
	esac

	reset_in
	IN_id="redir2"; IN_name="redir2.example.com"; IN_mode="redirect"
	IN_server_name="redir2.example.com"; IN_redirect_target="https://example.com/;return 200"; IN_create="1"
	run_set
	case "$r" in
		*'invalid redirect_target'*) ;;
		*) fail "set_site accepted a directive-injecting redirect_target: $r" ;;
	esac

	# --- audit: ssl_cert/grpc/custom-mode/index & global directive reading --
	uci_reset
	set_global managed_dir "$TMP/managed"
	reset_in
	IN_id="badssl"; IN_name="badssl.example.com"; IN_mode="static"
	IN_server_name="badssl.example.com"; IN_root="/www/badssl"
	IN_ssl_cert="missing_cert"; IN_create="1"
	run_set
	case "$r" in
		*'ssl_cert not found'*) ;;
		*) fail "set_site accepted a missing ssl_cert reference: $r" ;;
	esac

	UCI_TYPE[nginx_manager.not_a_cert]="site"
	UCI_STORE[nginx_manager.not_a_cert.name]="not-a-cert"
	reset_in
	IN_id="badssl2"; IN_name="badssl2.example.com"; IN_mode="static"
	IN_server_name="badssl2.example.com"; IN_root="/www/badssl2"
	IN_ssl_cert="not_a_cert"; IN_create="1"
	run_set
	case "$r" in
		*'ssl_cert not found'*) ;;
		*) fail "set_site accepted a non-cert ssl_cert section: $r" ;;
	esac

	UCI_TYPE[nginx_manager.cert_ok]="cert"
	UCI_STORE[nginx_manager.cert_ok.type]="manual"
	reset_in
	IN_id="goodssl"; IN_name="goodssl.example.com"; IN_mode="static"
	IN_server_name="goodssl.example.com"; IN_root="/www/goodssl"
	IN_ssl_cert="cert_ok"; IN_create="1"
	run_set
	case "$r" in
		*'result=ok'*) ;;
		*) fail "set_site rejected an existing cert section: $r" ;;
	esac

	reset_in
	IN_id="badgrpc"; IN_name="badgrpc.example.com"; IN_mode="reverse_proxy"
	IN_server_name="badgrpc.example.com"; IN_proxy_type="grpc"
	IN_proxy_pass="http://127.0.0.1:9000"; IN_create="1"
	run_set
	case "$r" in
		*'gRPC sites require a grpc:// or grpcs:// backend'*) ;;
		*) fail "set_site accepted an http:// backend for a gRPC site: $r" ;;
	esac

	reset_in
	IN_id="goodgrpc"; IN_name="goodgrpc.example.com"; IN_mode="reverse_proxy"
	IN_server_name="goodgrpc.example.com"; IN_proxy_type="grpc"
	IN_proxy_pass="grpc://127.0.0.1:9000"; IN_create="1"
	run_set
	case "$r" in
		*'result=ok'*) ;;
		*) fail "set_site rejected a grpc:// gRPC backend: $r" ;;
	esac

	reset_in
	IN_id="badcustom"; IN_name="badcustom.example.com"; IN_mode="custom"
	IN_server_name="badcustom.example.com"; IN_custom_server_block=""; IN_create="1"
	run_set
	case "$r" in
		*'custom_server_block is required'*) ;;
		*) fail "set_site accepted a custom site without a server block: $r" ;;
	esac

	reset_in
	IN_id="goodcustom"; IN_name="goodcustom.example.com"; IN_mode="custom"
	IN_server_name="goodcustom.example.com"; IN_custom_server_block="server { listen 8080; }"; IN_create="1"
	run_set
	case "$r" in
		*'result=ok'*) ;;
		*) fail "set_site rejected a custom site with a server block: $r" ;;
	esac

	reset_in
	IN_id="cert_bad_type"; IN_type="bogus"; IN_cert_path=""; IN_key_path=""; IN_domain=""
	handle_set_cert > "$TMP/cert.out" 2>&1
	case "$(cat "$TMP/cert.out")" in
		*'invalid certificate type'*) ;;
		*) fail "set_cert accepted an unknown certificate type: $(cat "$TMP/cert.out")" ;;
	esac

	reset_in
	IN_id="cert_bad_path"; IN_type="manual"
	IN_cert_path="/etc/ssl/cert.pem; include /etc/passwd"; IN_key_path="/etc/ssl/key.pem"; IN_domain=""
	handle_set_cert > "$TMP/cert.out" 2>&1
	case "$(cat "$TMP/cert.out")" in
		*'invalid certificate path'*) ;;
		*) fail "set_cert accepted a directive-injecting cert_path: $(cat "$TMP/cert.out")" ;;
	esac

	reset_in
	IN_id="cert_rel_path"; IN_type="manual"
	IN_cert_path="relative/cert.pem"; IN_key_path=""; IN_domain=""
	handle_set_cert > "$TMP/cert.out" 2>&1
	case "$(cat "$TMP/cert.out")" in
		*'certificate path must be absolute'*) ;;
		*) fail "set_cert accepted a relative cert_path: $(cat "$TMP/cert.out")" ;;
	esac

	reset_in
	IN_id="cert_good"; IN_name="good cert"; IN_type="manual"
	IN_cert_path="/etc/ssl/good.pem"; IN_key_path="/etc/ssl/good.key"; IN_domain="*.example.com"
	handle_set_cert > "$TMP/cert.out" 2>&1
	case "$(cat "$TMP/cert.out")" in
		*'result=ok'*) ;;
		*) fail "set_cert rejected valid certificate input: $(cat "$TMP/cert.out")" ;;
	esac

	# _read_nginx_directive only reads http{} top-level (depth 1) directives.
	# Sample mirrors `nginx -T`: main file first, included files afterwards.
	_NGINX_T_CACHE="$(printf '%s\n' \
		'# configuration file /etc/nginx/uci.conf:' \
		'http {' \
		'	server {' \
		'		access_log /var/log/nginx/main.access.log;' \
		'		large_client_header_buffers 2 1k;' \
		'	}' \
		'}' \
		'# configuration file /etc/nginx/conf.d/log.conf:' \
		'access_log on;' \
		'error_log /tmp/log/nginx/error.log;' \
		'# configuration file /etc/nginx/conf.d/luci-manager/00-global.conf:' \
		'access_log off;' \
		'large_client_header_buffers 4 8k;' \
		'# configuration file /etc/nginx/conf.d/luci-manager/sites/site.conf:' \
		'server {' \
		'    access_log /var/log/nginx/site.access.log;' \
		'    error_log /var/log/nginx/site.error.log;' \
		'}')"
	[ -z "$(_read_nginx_directive error_log)" ] \
		|| fail "server-level error_log leaked into the global directive read"
	[ "$(_read_nginx_directive access_log)" = "off" ] \
		|| fail "site-level access_log leaked into the global directive read"
	[ "$(_read_nginx_directive large_client_header_buffers)" = "4 8k" ] \
		|| fail "included global large_client_header_buffers was not read"
	_NGINX_T_CACHE="$(printf '%s\n' \
		'# configuration file /etc/nginx/uci.conf:' \
		'http {' \
		'	error_log stderr crit;' \
		'	server {' \
		'		error_log /var/log/nginx/site.error.log;' \
		'	}' \
		'}')"
	[ "$(_read_nginx_directive error_log)" = "stderr crit" ] \
		|| fail "global error_log was not read from the http{} block"
	unset _NGINX_T_CACHE
	# Fallback path when nginx -T is unavailable: read the template file and
	# still skip server-level directives.
	_fallback_tpl="$TMP/uci.conf.template.fallback"
	printf '%s\n' \
		'http {' \
		'	client_max_body_size 2048M;' \
		'	server {' \
		'		error_log /var/log/nginx/site.error.log;' \
		'	}' \
		'}' > "$_fallback_tpl"
	_saved_conf_files="$NGINX_CONF_FILES"
	NGINX_CONF_FILES="$_fallback_tpl"
	_NGINX_T_CACHE="# nginx -T unavailable"
	[ "$(_read_nginx_directive client_max_body_size)" = "2048M" ] \
		|| fail "fallback parser did not read a top-level directive from the template"
	[ -z "$(_read_nginx_directive error_log)" ] \
		|| fail "fallback parser leaked a server-level directive from the template"
	unset _NGINX_T_CACHE
	NGINX_CONF_FILES="$_saved_conf_files"

	# ACME HTTP-01 challenge file lives outside the managed tree so a concurrent
	# generate/apply cannot delete it mid-validation, and cleanup removes both
	# the new location and the legacy in-tree file.
	ACME_CHALLENGE_CONF="$TMP/acme-challenge.conf"
	ACME_CHALLENGE_ACTIVE_MARKER="$TMP/acme.active"
	_acme_saved_dir="$ACME_CHALLENGE_DIR"
	ACME_CHALLENGE_DIR="$TMP/acme-challenge"
	mkdir -p "$MANAGED_DIR/sites"
	printf 'challenge\n' > "$ACME_CHALLENGE_CONF"
	printf 'legacy\n' > "$MANAGED_DIR/sites/00-acme-challenge-cert1.conf"
	cleanup_acme_challenge_config "cert1" || true
	[ ! -e "$ACME_CHALLENGE_CONF" ] || fail "cleanup did not remove the ACME challenge config"
	[ ! -e "$ACME_CHALLENGE_ACTIVE_MARKER" ] || fail "cleanup did not remove the ACME marker"
	[ ! -e "$MANAGED_DIR/sites/00-acme-challenge-cert1.conf" ] \
		|| fail "cleanup did not remove the legacy in-tree ACME challenge config"

	# prepare writes the challenge config + active marker, and removes both on failure.
	nginx() { return 0; }
	_acme_reload_nginx() { return 0; }
	prepare_acme_challenge_config "certx" "challenge.example.com" > "$TMP/acme-prep.out" 2>&1 \
		|| fail "prepare_acme_challenge_config failed: $(cat "$TMP/acme-prep.out")"
	grep -q 'server_name challenge.example.com;' "$ACME_CHALLENGE_CONF" 2>/dev/null \
		|| fail "prepare did not write the ACME challenge server block"
	[ -f "$ACME_CHALLENGE_ACTIVE_MARKER" ] || fail "prepare did not create the active marker"
	cleanup_acme_challenge_config "certx" || true
	[ ! -e "$ACME_CHALLENGE_CONF" ] || fail "cleanup after prepare left the challenge config"
	[ ! -e "$ACME_CHALLENGE_ACTIVE_MARKER" ] || fail "cleanup after prepare left the marker"

	nginx() { printf 'nginx: [emerg] simulated\n'; return 1; }
	if prepare_acme_challenge_config "certx" "challenge.example.com" > "$TMP/acme-prep-fail.out" 2>&1; then
		fail "prepare_acme_challenge_config succeeded although nginx -t failed"
	fi
	[ ! -e "$ACME_CHALLENGE_CONF" ] || fail "failed prepare left the challenge config behind"
	[ ! -e "$ACME_CHALLENGE_ACTIVE_MARKER" ] || fail "failed prepare left the active marker behind"
	unset -f nginx _acme_reload_nginx
	ACME_CHALLENGE_DIR="$_acme_saved_dir"
	unset _acme_saved_dir
	ACME_CHALLENGE_CONF="/etc/nginx/conf.d/luci-manager-acme-challenge.conf"
	ACME_CHALLENGE_ACTIVE_MARKER="/var/run/nginx-manager-acme.active"
	ok "RPC: audit checks reject bad ssl_cert/gRPC/custom/cert input and manage ACME challenge state"

	[ "$(nginx_time_to_seconds 1)" = "1" ] || fail "nginx_time_to_seconds 1"
	[ "$(nginx_time_to_seconds 10s)" = "10" ] || fail "nginx_time_to_seconds 10s"
	[ "$(nginx_time_to_seconds 500ms)" = "0" ] || fail "nginx_time_to_seconds 500ms"
	[ "$(nginx_time_to_seconds 2m)" = "120" ] || fail "nginx_time_to_seconds 2m"
	[ "$(nginx_time_to_seconds 1m30s)" = "999999" ] || fail "nginx_time_to_seconds compound"
	ok "RPC: site validation rejects short timeouts, empty required fields and directive injection"

	# --- B (issue #16): listen_addr round-trip, legacy migration ----------
	idx=0
	for addr in 100.1.1.1 127.0.0.1 ::1 '[::1]' localhost; do
		idx=$((idx + 1))
		uci_reset
		set_global managed_dir "$TMP/managed"
		reset_in
		IN_id="listen_test_${idx}"
		IN_name="listen.example.com"
		IN_mode="static"
		IN_server_name="listen.example.com"
		IN_root="/www/listen"
		IN_listen_addr="$addr"
		IN_listen_port="8080"
		IN_redirect_https="0"
		IN_enabled="1"
		IN_create="1"
		handle_set_site > "$TMP/listen-set.out" 2>&1
		set_listen="$(cat "$TMP/listen-set.out")"
		case "$set_listen" in
			*'result=ok'*) ;;
			*) fail "set_site rejected valid listen_addr ${addr}: ${set_listen}" ;;
		esac
		listen_key="nginx_manager.listen_test_${idx}.listen_addr"
		[ "${UCI_STORE[$listen_key]:-}" = "${addr}" ] \
			|| fail "set_site did not persist listen_addr ${addr}"
		reset_in
		IN_id="listen_test_${idx}"
		get_listen="$(handle_get_site)"
		case "$get_listen" in
			*"listen_addr=${addr}"*) ;;
			*) fail "get_site did not return listen_addr ${addr}: ${get_listen}" ;;
		esac
	done
	reset_in
	IN_id="listen_invalid"
	IN_name="listen.example.com"
	IN_mode="static"
	IN_server_name="listen.example.com"
	IN_root="/www/listen"
	IN_listen_addr="127.0.0.1;rm -rf /"
	IN_listen_port="8080"
	IN_redirect_https="0"
	IN_enabled="1"
	IN_create="1"
	invalid_listen="$(handle_set_site)"
	case "$invalid_listen" in
		*'error=invalid listen_addr'*) ;;
		*) fail "set_site accepted an invalid listen_addr: ${invalid_listen}" ;;
	esac

	uci_reset
	set_global managed_dir "$TMP/managed"
	UCI_TYPE[nginx_manager.legacy]="site"
	UCI_STORE[nginx_manager.legacy.name]="legacy.example.com"
	UCI_STORE[nginx_manager.legacy.mode]="static"
	UCI_STORE[nginx_manager.legacy.server_name]="legacy.example.com"
	UCI_STORE[nginx_manager.legacy.root]="/www/legacy"
	UCI_STORE[nginx_manager.legacy.enabled]="1"
	UCI_STORE[nginx_manager.legacy.listen]="127.0.0.1:8443"
	reset_in
	IN_id="legacy"
	legacy_get="$(handle_get_site)"
	case "$legacy_get" in
		*'listen_addr=127.0.0.1'*) ;;
		*) fail "get_site did not migrate the legacy listen list: ${legacy_get}" ;;
	esac
	case "$legacy_get" in
		*'listen_port=8443'*) ;;
		*) fail "get_site legacy listen port migration failed: ${legacy_get}" ;;
	esac
	reset_in
	IN_id="legacy"
	IN_name="legacy.example.com"
	IN_mode="static"
	IN_server_name="legacy.example.com"
	IN_root="/www/legacy"
	IN_listen_addr="127.0.0.1"
	IN_listen_port="8443"
	IN_redirect_https="0"
	IN_enabled="1"
	IN_create="0"
	handle_set_site > "$TMP/listen-set.out" 2>&1
	legacy_save="$(cat "$TMP/listen-set.out")"
	case "$legacy_save" in
		*'result=ok'*) ;;
		*) fail "set_site failed after legacy listen migration: ${legacy_save}" ;;
	esac
	[ -z "${UCI_STORE[nginx_manager.legacy.listen]:-}" ] \
		|| fail "set_site did not delete the legacy listen list"
	[ "${UCI_STORE[nginx_manager.legacy.listen_addr]:-}" = "127.0.0.1" ] \
		|| fail "set_site did not persist listen_addr after migration"
	[ "${UCI_STORE[nginx_manager.legacy.listen_port]:-}" = "8443" ] \
		|| fail "set_site did not persist listen_port after migration"
	ok "B (issue #16): listen_addr IPv4/IPv6/bracketed/hostname and legacy migration"

	# --- RPC file mutations validate the path ----------------------------
	uci_reset
	set_global managed_dir "$TMP/rpc-managed"
	rm -rf "$TMP/rpc-managed"
	mkdir -p "$TMP/rpc-managed"
	reset_in
	IN_path="$TMP/rpc-managed/newdir"
	handle_mkdir_file > "$TMP/mkdir.out"
	[ -d "$TMP/rpc-managed/newdir" ] || fail "mkdir_file did not create the directory"

	reset_in
	IN_path="$TMP/rpc-managed/newdir"
	IN_target="$TMP/rpc-managed/renamed"
	handle_rename_file > "$TMP/rename.out"
	[ -d "$TMP/rpc-managed/renamed" ] || fail "rename_file did not move the directory"

	reset_in
	IN_path="$TMP/rpc-managed/renamed"
	handle_delete_file > "$TMP/rm.out"
	[ ! -e "$TMP/rpc-managed/renamed" ] || fail "delete_file did not remove the directory"

	reset_in
	IN_path="/etc/passwd"
	delete_denied="$(handle_delete_file)"
	case "$delete_denied" in
		*'error=path not allowed'*) ;;
		*) fail "delete_file accepted a path outside /etc/nginx: $delete_denied" ;;
	esac
	reset_in
	IN_path="$TMP/rpc-managed"
	delete_root="$(handle_delete_file)"
	case "$delete_root" in
		*'error=refusing to delete a managed root'*) ;;
		*) fail "delete_file accepted the managed root: $delete_root" ;;
	esac
	ok "RPC: delete/mkdir/rename enforce the managed path allowlist"

	# --- F1: file RPCs reject traversal and symlink escapes ---------------
	uci_reset
	set_global managed_dir "$TMP/f1-managed"
	set_global cert_dir "$TMP/f1-certs"
	set_global backup_dir "$TMP/f1-backups"
	rm -rf "$TMP/f1-managed" "$TMP/f1-backups" "$TMP/f1-certs"
	mkdir -p "$TMP/f1-managed" "$TMP/f1-backups" "$TMP/f1-certs"
	printf 'top-secret\n' > "$TMP/secret.txt"
	printf 'inside\n' > "$TMP/f1-managed/site.conf"
	ln -sf "$TMP/secret.txt" "$TMP/f1-managed/escape.conf"
	ln -sf "$TMP/f1-managed" "$TMP/f1-linkdir"

	# get_file_readonly: $MANAGED_DIR/../secret.txt and in-tree symlink escape
	reset_in
	IN_path="$TMP/f1-managed/../secret.txt"
	f1_read_dotdot="$(handle_get_file_readonly)"
	case "$f1_read_dotdot" in
		*'error=path not allowed'*) ;;
		*) fail "get_file_readonly followed ..: $f1_read_dotdot" ;;
	esac
	case "$f1_read_dotdot" in
		*'content='*) fail "get_file_readonly leaked content through ..: $f1_read_dotdot" ;;
	esac
	reset_in
	IN_path="$TMP/f1-managed/escape.conf"
	f1_read_symlink="$(handle_get_file_readonly)"
	case "$f1_read_symlink" in
		*'error=path not allowed'*) ;;
		*) fail "get_file_readonly followed an escaping symlink: $f1_read_symlink" ;;
	esac
	case "$f1_read_symlink" in
		*'content='*) fail "get_file_readonly leaked symlink target content: $f1_read_symlink" ;;
	esac
	# Allowed in-managed reads still work.
	reset_in
	IN_path="$TMP/f1-managed/site.conf"
	f1_read_ok="$(handle_get_file_readonly)"
	case "$f1_read_ok" in
		*'content=inside'*) ;;
		*) fail "get_file_readonly rejected an allowed managed file: $f1_read_ok" ;;
	esac

	# set_file_dangerous: traversal and symlink writes must be denied cleanly
	UCI_STORE[nginx_manager.global.dangerous_core_edit]="1"
	reset_in
	IN_path="$TMP/f1-managed/../escape-write.txt"
	IN_content="mutated"
	f1_write_dotdot="$(handle_set_file_dangerous)"
	case "$f1_write_dotdot" in
		*'error=path not allowed'*) ;;
		*) fail "set_file_dangerous accepted traversal: $f1_write_dotdot" ;;
	esac
	[ ! -e "$TMP/escape-write.txt" ] || fail "set_file_dangerous created a file outside the managed dir"
	reset_in
	IN_path="$TMP/f1-managed/escape.conf"
	IN_content="mutated"
	f1_write_symlink="$(handle_set_file_dangerous)"
	case "$f1_write_symlink" in
		*'error=path not allowed'*) ;;
		*) fail "set_file_dangerous followed an escaping symlink: $f1_write_symlink" ;;
	esac
	[ "$(cat "$TMP/secret.txt")" = "top-secret" ] \
		|| fail "set_file_dangerous modified an out-of-root file through a symlink"
	[ -z "$(ls -A "$TMP/f1-backups")" ] \
		|| fail "rejected set_file_dangerous left backup side effects"

	# list_files: arbitrary directory enumeration must be rejected
	reset_in
	IN_dir="$TMP"
	f1_list_outside="$(handle_list_files)"
	case "$f1_list_outside" in
		*'error=path not allowed'*) ;;
		*) fail "list_files enumerated outside the allowed roots: $f1_list_outside" ;;
	esac
	case "$f1_list_outside" in
		*'secret.txt'*) fail "list_files leaked directory entries" ;;
	esac
	reset_in
	IN_dir="$TMP/f1-managed/.."
	f1_list_dotdot="$(handle_list_files)"
	case "$f1_list_dotdot" in
		*'error=path not allowed'*) ;;
		*) fail "list_files accepted a traversal path: $f1_list_dotdot" ;;
	esac
	reset_in
	IN_dir="$TMP/f1-linkdir/.."
	f1_list_symlink_dir="$(handle_list_files)"
	case "$f1_list_symlink_dir" in
		*'error=path not allowed'*) ;;
		*) fail "list_files escaped through a symlinked directory: $f1_list_symlink_dir" ;;
	esac
	reset_in
	IN_dir="$TMP/f1-managed"
	f1_list_ok="$(handle_list_files)"
	case "$f1_list_ok" in
		*"path=$TMP/f1-managed"*) ;;
		*) fail "list_files rejected the managed root: $f1_list_ok" ;;
	esac
	ok "F1: file RPCs canonicalize paths and reject traversal/symlink escapes"

	# --- A: dangerous_core_edit=1 does not widen save_file/chmod_file ------
	uci_reset
	set_global managed_dir "$TMP/f1-managed"
	set_global cert_dir "$TMP/f1-certs"
	set_global backup_dir "$TMP/f1-backups"
	UCI_STORE[nginx_manager.global.dangerous_core_edit]="1"
	printf 'outside-original\n' > "$TMP/outside-save.txt"
	printf 'chmod-original\n' > "$TMP/outside-chmod.txt"
	chmod 644 "$TMP/outside-chmod.txt"
	ln -sf "$TMP/outside-save.txt" "$TMP/f1-managed/escape-save.conf"
	ln -sf "$TMP/outside-chmod.txt" "$TMP/f1-managed/escape-chmod.conf"

	reset_in
	IN_path="$TMP/outside-save.txt"
	read_outside="$(handle_get_file_readonly)"
	case "$read_outside" in
		*'error=path not allowed'*) ;;
		*) fail "get_file_readonly allowed an out-of-root path with dangerous=1: ${read_outside}" ;;
	esac
	reset_in
	IN_path="$TMP/f1-managed/escape-save.conf"
	read_symlink="$(handle_get_file_readonly)"
	case "$read_symlink" in
		*'error=path not allowed'*) ;;
		*) fail "get_file_readonly followed an escaping symlink with dangerous=1: ${read_symlink}" ;;
	esac
	reset_in
	IN_path="$TMP/outside-save.txt"
	IN_content="mutated"
	save_outside="$(handle_save_file)"
	case "$save_outside" in
		*'error=path not allowed'*) ;;
		*) fail "save_file allowed an out-of-root path with dangerous=1: ${save_outside}" ;;
	esac
	[ "$(cat "$TMP/outside-save.txt")" = "outside-original" ] \
		|| fail "save_file modified an out-of-root file with dangerous=1"
	reset_in
	IN_path="$TMP/f1-managed/escape-save.conf"
	IN_content="mutated"
	save_symlink="$(handle_save_file)"
	case "$save_symlink" in
		*'error=path not allowed'*) ;;
		*) fail "save_file followed an escaping symlink with dangerous=1: ${save_symlink}" ;;
	esac
	[ "$(cat "$TMP/outside-save.txt")" = "outside-original" ] \
		|| fail "save_file wrote through an escaping symlink with dangerous=1"
	reset_in
	IN_path="$TMP/f1-managed/site.conf"
	IN_content="updated-via-save"
	save_allowed="$(handle_save_file)"
	case "$save_allowed" in
		*'result=ok'*) ;;
		*) fail "save_file rejected an allowed managed path: ${save_allowed}" ;;
	esac
	[ "$(cat "$TMP/f1-managed/site.conf")" = "updated-via-save" ] \
		|| fail "save_file did not write the resolved managed path"

	reset_in
	IN_path="$TMP/outside-chmod.txt"
	IN_perms="600"
	chmod_outside="$(handle_chmod_file)"
	case "$chmod_outside" in
		*'error=path not allowed'*) ;;
		*) fail "chmod_file allowed an out-of-root path with dangerous=1: ${chmod_outside}" ;;
	esac
	[ "$(stat -c '%a' "$TMP/outside-chmod.txt")" = "644" ] \
		|| fail "chmod_file changed an out-of-root file with dangerous=1"
	reset_in
	IN_path="$TMP/f1-managed/escape-chmod.conf"
	IN_perms="600"
	chmod_symlink="$(handle_chmod_file)"
	case "$chmod_symlink" in
		*'error=path not allowed'*) ;;
		*) fail "chmod_file followed an escaping symlink with dangerous=1: ${chmod_symlink}" ;;
	esac
	[ "$(stat -c '%a' "$TMP/outside-chmod.txt")" = "644" ] \
		|| fail "chmod_file changed an out-of-root target through a symlink"
	reset_in
	IN_path="$TMP/f1-managed/site.conf"
	IN_perms="640"
	chmod_allowed="$(handle_chmod_file)"
	case "$chmod_allowed" in
		*'result=ok'*) ;;
		*) fail "chmod_file rejected an allowed managed path: ${chmod_allowed}" ;;
	esac
	[ "$(stat -c '%a' "$TMP/f1-managed/site.conf")" = "640" ] \
		|| fail "chmod_file did not change the resolved managed path"
	ok "A: save_file/chmod_file reject out-of-root paths even with dangerous=1"

	# --- RPC restore_backup: validation and rollback ---------------------
	uci_reset
	set_global managed_dir "$TMP/rpc-managed"
	set_global backup_dir "$TMP/rpc-backups"
	set_global cert_dir "$TMP/rpc-certs"
	rm -rf "$TMP/rpc-managed" "$TMP/rpc-backups"
	mkdir -p "$TMP/rpc-managed" "$TMP/rpc-backups"
	printf 'current\n' > "$TMP/rpc-managed/keep.conf"

	reset_in
	restore_missing="$(handle_restore_backup)"
	case "$restore_missing" in
		*'error=missing id'*) ;;
		*) fail "restore_backup accepted a missing id: $restore_missing" ;;
	esac
	reset_in
	IN_id="../etc"
	restore_invalid="$(handle_restore_backup)"
	case "$restore_invalid" in
		*'error=invalid id'*) ;;
		*) fail "restore_backup accepted an invalid id: $restore_invalid" ;;
	esac
	reset_in
	IN_id="2020-01-01-000000"
	restore_notfound="$(handle_restore_backup)"
	case "$restore_notfound" in
		*'error=backup not found'*) ;;
		*) fail "restore_backup did not reject a missing backup: $restore_notfound" ;;
	esac

	# A failed reload after a restore must roll the live managed tree back.
	mkdir -p "$TMP/rpc-backups/2020-01-02-000000/managed"
	printf 'from-backup\n' > "$TMP/rpc-backups/2020-01-02-000000/managed/keep.conf"
	printf '#!/bin/sh\nexit 0\n' > "$TMP/fake-gen"
	chmod +x "$TMP/fake-gen"
	mkdir -p "$TMP/rpc-bin"
	printf '#!/bin/sh\nexit 0\n' > "$TMP/rpc-bin/nginx"
	chmod +x "$TMP/rpc-bin/nginx"
	NGINX_MANAGER_GEN="$TMP/fake-gen"
	reset_in
	IN_id="2020-01-02-000000"
	restore_reload="$(export PATH="$TMP/rpc-bin:$PATH"; handle_restore_backup 2>&1)"
	case "$restore_reload" in
		*'error=nginx reload failed after restore'*|*'error=nginx -t failed after restore'*|*'error=generate failed after restore'*) ;;
		*) fail "restore_backup did not report the reload failure: $restore_reload" ;;
	esac
	case "$restore_reload" in
		*'rolled_back=1'*) ;;
		*) fail "restore_backup did not roll back after a failure: $restore_reload" ;;
	esac
	[ "$(cat "$TMP/rpc-managed/keep.conf")" = "current" ] \
		|| fail "restore_backup did not restore the pre-restore managed tree"
	ok "RPC: restore_backup validates ids and rolls back failed restores"

	# --- restore failures are propagated and reported honestly ----------
	# restore_managed_dir_from_backup must fail when clearing managed_dir fails.
	chmod 500 "$TMP/rpc-managed"
	f1_rm_propagated=0
	if restore_managed_dir_from_backup "$TMP/rpc-backups/2020-01-02-000000"; then
		f1_rm_propagated=1
	fi
	chmod 700 "$TMP/rpc-managed"
	[ "$f1_rm_propagated" = "0" ] \
		|| fail "restore_managed_dir_from_backup masked an rm failure with || true"

	# A failed rollback must report rolled_back=0 instead of a hard-coded 1.
	chmod 500 "$TMP/rpc-managed"
	reset_in
	IN_id="2020-01-02-000000"
	restore_rollback_failed="$(handle_restore_backup 2>&1)"
	chmod 700 "$TMP/rpc-managed"
	chmod -R u+rwX "$TMP/rpc-backups" 2>/dev/null || true
	case "$restore_rollback_failed" in
		*'error=failed to restore managed directory'*) ;;
		*) fail "restore_backup did not report the managed restore failure: $restore_rollback_failed" ;;
	esac
	case "$restore_rollback_failed" in
		*'rolled_back=0'*) ;;
		*) fail "restore_backup still claimed rolled_back=1 after a failed rollback: $restore_rollback_failed" ;;
	esac
	case "$restore_rollback_failed" in
		*'rollback_error='*) ;;
		*) fail "restore_backup omitted the rollback error detail: $restore_rollback_failed" ;;
	esac
	ok "RPC: restore failures propagate and rolled_back reflects the real outcome"


	# --- redirect_owner validation, conflict and list status ---------------
	uci_reset
	set_global managed_dir "$TMP/managed"
	set_global cert_dir "$TMP/certs"
	UCI_TYPE[nginx_manager.cert_ok]="cert"
	UCI_STORE[nginx_manager.cert_ok.type]="manual"
	UCI_TYPE[nginx_manager.owner_a]="site"
	UCI_STORE[nginx_manager.owner_a.name]="owner-a"
	UCI_STORE[nginx_manager.owner_a.mode]="reverse_proxy"
	UCI_STORE[nginx_manager.owner_a.server_name]="Conflict.Example.com."
	UCI_STORE[nginx_manager.owner_a.listen_addr]="[::1]"
	UCI_STORE[nginx_manager.owner_a.listen_port]="5686"
	UCI_STORE[nginx_manager.owner_a.proxy_pass]="http://127.0.0.1:8080"
	UCI_STORE[nginx_manager.owner_a.ssl_cert]="cert_ok"
	UCI_STORE[nginx_manager.owner_a.redirect_https]="1"
	UCI_STORE[nginx_manager.owner_a.redirect_http_port]="080"
	UCI_STORE[nginx_manager.owner_a.redirect_owner]="1"
	UCI_STORE[nginx_manager.owner_a.enabled]="1"

	reset_in
	IN_id="owner_b"; IN_name="owner-b"; IN_mode="reverse_proxy"
	IN_server_name="conflict.example.com"; IN_listen_addr="::1"; IN_listen_port="9083"
	IN_proxy_pass="http://127.0.0.1:9090"; IN_ssl_cert="cert_ok"
	IN_redirect_https="1"; IN_redirect_owner="1"; IN_enabled="1"; IN_create="1"
	run_set
	case "$r" in
		*'error=redirect_owner_conflict'*) ;;
		*) fail "set_site accepted a conflicting redirect_owner: $r" ;;
	esac
	case "$r" in
		*'detail=owner_a'*) ;;
		*) fail "redirect_owner_conflict did not name the owning site: $r" ;;
	esac

	reset_in
	IN_id="owner_b"; IN_name="owner-b"; IN_mode="reverse_proxy"
	IN_server_name="conflict.example.com"; IN_listen_port="9083"
	IN_proxy_pass="http://127.0.0.1:9090"; IN_ssl_cert="cert_ok"
	IN_redirect_https="1"; IN_redirect_owner="yes"; IN_enabled="1"; IN_create="1"
	run_set
	case "$r" in
		*'error=invalid redirect_owner'*) ;;
		*) fail "set_site accepted an invalid redirect_owner value: $r" ;;
	esac

	UCI_TYPE[nginx_manager.plain_site]="site"
	UCI_STORE[nginx_manager.plain_site.name]="plain-site"
	reset_in
	IN_id="plain_site"
	get_out="$(handle_get_site 2>&1)"
	case "$get_out" in
		*'redirect_owner=0'*) ;;
		*) fail "get_site did not default redirect_owner to 0: $get_out" ;;
	esac

	reset_in
	IN_id="owner_a"
	get_out="$(handle_get_site 2>&1)"
	case "$get_out" in
		*'redirect_owner=1'*) ;;
		*) fail "get_site omitted redirect_owner: $get_out" ;;
	esac

	cat > "$TMP/plan-gen" <<'SH'
#!/bin/sh
if [ "$1" = "redirect-plan" ]; then
	printf 'owner_a\tactive\t\n'
fi
exit 0
SH
	chmod +x "$TMP/plan-gen"
	NGINX_MANAGER_GEN="$TMP/plan-gen"
	uci_reset
	UCI_TYPE[nginx_manager.owner_a]="site"
	UCI_STORE[nginx_manager.owner_a.name]="owner-a"
	UCI_STORE[nginx_manager.owner_a.redirect_owner]="1"
	list_out="$(handle_list_sites 2>&1)"
	case "$list_out" in
		*'redirect_status=active'*) ;;
		*) fail "list_sites omitted active redirect plan status: $list_out" ;;
	esac
	case "$list_out" in
		*'redirect_owner=1'*) ;;
		*) fail "list_sites omitted redirect_owner: $list_out" ;;
	esac
	uci_reset
	UCI_TYPE[nginx_manager.owner_b]="site"
	UCI_STORE[nginx_manager.owner_b.name]="owner-b"
	cat > "$TMP/plan-gen" <<'SH'
#!/bin/sh
if [ "$1" = "redirect-plan" ]; then
	printf 'owner_b\tskipped\towner_a\n'
fi
exit 0
SH
	list_out="$(handle_list_sites 2>&1)"
	case "$list_out" in
		*'redirect_status=skipped'*) ;;
		*) fail "list_sites omitted skipped redirect status: $list_out" ;;
	esac
	case "$list_out" in
		*'redirect_skip_owner=owner_a'*) ;;
		*) fail "list_sites omitted skipped redirect owner: $list_out" ;;
	esac
	NGINX_MANAGER_GEN="$TMP/fake-gen"
	ok "RPC: redirect_owner validation, conflict detection, get/list reporting"

	# --- ACL: no generic exec and no root-wide read ----------------------
	acl="$ROOT/root/usr/share/rpcd/acl.d/luci-app-nginx-manager.json"
	grep -q '"list_files"' "$acl" && fail "ACL read still exposes list_files"
	mkfile="$ROOT/Makefile"
	pkg_version="$(tr -d '[:space:]' < "$ROOT/VERSION")"
	pkg_release="$(sed -n 's/^PKG_RELEASE:=//p' "$mkfile" | head -n1)"
	grep -q "^## ${pkg_version}-r${pkg_release}$" "$ROOT/CHANGELOG.md" \
		|| fail "VERSION/PKG_RELEASE does not match the top CHANGELOG release"
	grep -q "max_backups='5'" "$mkfile" && fail "postinst still seeds max_backups=5"
	grep -q "max_backups='20'" "$mkfile" && fail "postinst still backfills max_backups=20"
	[ "$(grep -c "max_backups='10'" "$mkfile")" -ge 2 ] \
		|| fail "postinst max_backups defaults are not unified at 10"
	for asset in "$ROOT"/www/luci-static/resources/nginx-manager/* \
	             "$ROOT"/www/luci-static/resources/view/nginx-manager/*; do
		[ -f "$asset" ] || continue
		rel="${asset#"$ROOT"/}"
		grep -qF "./${rel}" "$mkfile" \
			|| fail "Makefile does not install ${rel}"
	done
	ok "ACL/Makefile: list_files removed from read ACL, max_backups and release metadata aligned"
	acl="$ROOT/root/usr/share/rpcd/acl.d/luci-app-nginx-manager.json"
	grep -q '"exec"' "$acl" && fail "ACL still grants file exec"
	grep -q '"/\*": \[ "list", "read" \]' "$acl" && fail "ACL still grants read on the whole filesystem"
	grep -q '"/var/log/nginx/\*"' "$acl" || fail "ACL does not grant log read access"
	grep -q '"delete_file"' "$acl" || fail "ACL is missing delete_file"
	ok "ACL: exec removed and read narrowed"
) || exit 1

printf 'generator and rpc behaviour tests passed\n'
