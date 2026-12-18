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
			unset "UCI_STORE[${1:-}]" 2>/dev/null || true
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

config_list_foreach() { :; }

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
	log_warn() { :; }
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
		rm -rf "$MANAGED_DIR" "$BUILD_DIR" "$TMP/gen.log"
		mkdir -p "$MANAGED_DIR"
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

	# --- disabled sites keep section-id naming -----------------------------
	add_site "second_site" "second site" 0
	generate_all || fail "generate_all failed with a disabled site"
	[ -f "$MANAGED_DIR/disabled/second_site.conf.disabled" ] \
		|| fail "disabled site is not stored as <section>.conf.disabled"
	[ ! -e "$MANAGED_DIR/sites/second_site.conf" ] \
		|| fail "disabled site leaked into sites/"
	ok "disabled sites use the section-id naming"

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

	uci_reset
	set_global managed_dir "$TMP/managed"
	set_global cert_dir "$TMP/certs"
	set_global backup_dir "$TMP/backups"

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
) || exit 1

printf 'generator and rpc behaviour tests passed\n'
