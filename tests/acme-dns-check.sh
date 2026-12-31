#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# Behaviour tests for acme_check_dns provider validation. curl is replaced by a
# local shim so the suite is deterministic and offline, while still covering
# each provider's success, rejected-credential, missing-zone, network-error and
# rate-limit paths plus request shape (signing, region, source IP).
set -uo pipefail

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
RPC="$ROOT/root/usr/libexec/rpcd/nginx_manager"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT INT TERM

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
ok() { printf 'ok: %s\n' "$*"; }

sed -e '/^\. \/usr\/share\/libubox\/jshn.sh$/d' \
    -e '/^\. \/lib\/functions.sh$/d' "$RPC" \
	| awk '/^case "\$1" in$/{exit} {print}' > "$TMP/rpc.sh"
[ -s "$TMP/rpc.sh" ] || fail "failed to extract rpc functions"

mkdir -p "$TMP/bin"
cat > "$TMP/bin/curl" <<'CURL'
#!/bin/bash
out="" hdr="" method="GET" url=""
data=() headers=()
if [ -n "${FAKE_CURL_ARGV_LOG:-}" ]; then printf '%s\n' "$@" >> "$FAKE_CURL_ARGV_LOG"; fi
while [ $# -gt 0 ]; do
	case "$1" in
		-o) out="$2"; shift 2 ;;
		-D) hdr="$2"; shift 2 ;;
		-w) shift 2 ;;
		-X) method="$2"; shift 2 ;;
		-H)
			if [[ "$2" == @* && -f "${2#@}" ]]; then
				while IFS= read -r line || [ -n "$line" ]; do headers+=("$line"); done < "${2#@}"
			else
				headers+=("$2")
			fi
			shift 2 ;;
		--connect-timeout|--max-time) shift 2 ;;
		--data-urlencode|-d|--data-binary)
			v="$2"
			case "$v" in
				@/*) [ -f "${v#@}" ] && v="$(cat "${v#@}")" ;;
				*@/*) f="${v#*@}"; [ -f "$f" ] && v="${v%%@*}=$(cat "$f")" ;;
			esac
			data+=("$v"); shift 2 ;;
		-sS) shift ;;
		*) url="$1"; shift ;;
	esac
done
[ -n "$FAKE_CURL_LOG" ] && {
	printf 'REQ %s %s\n' "$method" "$url" >> "$FAKE_CURL_LOG"
	for h in "${headers[@]}"; do printf 'HDR %s\n' "$h" >> "$FAKE_CURL_LOG"; done
	for d in "${data[@]}"; do printf 'DATA %s\n' "$d" >> "$FAKE_CURL_LOG"; done
}
respond() {
	local code="$1" body="$2" h="${3:-}"
	[ -n "$out" ] && printf '%s' "$body" > "$out"
	[ -n "$hdr" ] && printf '%b' "$h" > "$hdr"
	printf '%s' "$code"
	exit 0
}
netfail() {
	printf 'curl: (7) Failed to connect to provider\n' >&2
	exit 7
}
case "$FAKE_CURL_MODE" in
	network) netfail ;;
	ratelimit) respond 429 '{"message":"rate limited"}' ;;
esac
case "$url" in
	*api.cloudflare.com/client/v4/user/tokens/verify*)
		case "$FAKE_CURL_MODE" in
			invalid) respond 401 '{"success":false,"errors":[{"code":1000,"message":"Invalid API Token"}]}' ;;
			*) respond 200 '{"success":true,"result":{"status":"active"}}' ;;
		esac ;;
	*api.cloudflare.com/client/v4/zones?name=*)
		if [ "$FAKE_CURL_MODE" = "domain_not_found" ]; then
			respond 200 '{"success":true,"result":[],"result_info":{"total_count":0}}'
		fi
		case "$url" in
			*name=example.com*) respond 200 '{"success":true,"result":[{"id":"z1","name":"example.com"}],"result_info":{"total_count":1}}' ;;
			*) respond 200 '{"success":true,"result":[],"result_info":{"total_count":0}}' ;;
		esac ;;
	*api.cloudflare.com/client/v4/zones/z1)
		respond 200 '{"success":true,"result":{"id":"z1","name":"other.com"}}' ;;
	*api.cloudflare.com/client/v4/zones/z2)
		respond 200 '{"success":true,"result":{"id":"z2","name":"example.com"}}' ;;
	*dnsapi.cn/Domain.List*)
		if [ "$FAKE_CURL_MODE" = "invalid" ]; then
			respond 200 '{"status":{"code":"10004","message":"Token verification failed"}}'
		fi
		respond 200 '{"status":{"code":"1","message":"1"},"info":{"domain_total":1}}' ;;
	*dnsapi.cn/Domain.Info*)
		if [ "$FAKE_CURL_MODE" = "domain_not_found" ]; then
			respond 200 '{"status":{"code":"6","message":"Domain not found"}}'
		fi
		case "${data[*]}" in
			*domain=example.com*) respond 200 '{"status":{"code":"1","message":"1"},"domain":{"id":"42","name":"example.com"}}' ;;
			*) respond 200 '{"status":{"code":"6","message":"Domain not found"}}' ;;
		esac ;;
	*alidns.aliyuncs.com/*)
		if [ "$FAKE_CURL_MODE" = "invalid" ]; then
			respond 404 '{"Code":"InvalidAccessKeyId.NotFound","Message":"Specified access key is not found."}'
		fi
		if [ "$FAKE_CURL_MODE" = "domain_not_found" ] && [[ "$url" == *Action=DescribeDomainRecords* ]]; then
			respond 400 '{"Code":"InvalidDomainName.NoExist","Message":"The domain name does not exist."}'
		fi
		case "$url" in
			*Action=DescribeDomains*) respond 200 '{"RequestId":"r1","TotalCount":1,"PageNumber":1,"PageSize":20,"Domains":{"Domain":[]}}' ;;
			*Action=DescribeDomainRecords*DomainName=example.com*) respond 200 '{"RequestId":"r2","PageNumber":1,"PageSize":1,"DomainRecords":{"Record":[]}}' ;;
			*) respond 400 '{"Code":"InvalidDomainName.NoExist","Message":"The domain name does not exist."}' ;;
		esac ;;
	*iam.myhuaweicloud.com/v3/auth/tokens*)
		if [ "$FAKE_CURL_MODE" = "invalid" ]; then
			respond 401 '{"error":{"code":401,"message":"The username or password is wrong.","title":"Unauthorized"}}'
		fi
		respond 201 '{}' 'HTTP/1.1 201 Created\r\nX-Subject-Token: tok123\r\n\r\n' ;;
	*myhuaweicloud.com/v2/zones?name=*)
		if [ "$FAKE_CURL_MODE" = "domain_not_found" ]; then
			respond 200 '{"zones":[]}'
		fi
		case "$url" in
			*name=example.com*) respond 200 '{"zones":[{"id":"z1","name":"example.com."}]}' ;;
			*) respond 200 '{"zones":[]}' ;;
		esac ;;
	*route53.amazonaws.com/2013-04-01/hostedzone*)
		if [ "$FAKE_CURL_MODE" = "aws_many_pages" ]; then
			case "$url" in
				*marker=p2*) respond 200 '<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/Z1</Id><Name>other.com.</Name><PrivateZone>false</PrivateZone></HostedZone></HostedZones><IsTruncated>true</IsTruncated><NextMarker>p3</NextMarker></ListHostedZonesResponse>' ;;
				*marker=p3*) respond 200 '<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/Z1</Id><Name>other.com.</Name><PrivateZone>false</PrivateZone></HostedZone></HostedZones><IsTruncated>true</IsTruncated><NextMarker>p4</NextMarker></ListHostedZonesResponse>' ;;
				*marker=p4*) respond 200 '<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/Z1</Id><Name>other.com.</Name><PrivateZone>false</PrivateZone></HostedZone></HostedZones><IsTruncated>true</IsTruncated><NextMarker>p5</NextMarker></ListHostedZonesResponse>' ;;
				*marker=p5*) respond 200 '<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/Z1</Id><Name>other.com.</Name><PrivateZone>false</PrivateZone></HostedZone></HostedZones><IsTruncated>true</IsTruncated><NextMarker>p6</NextMarker></ListHostedZonesResponse>' ;;
				*marker=p6*) respond 200 '<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/Z1</Id><Name>example.com.</Name><PrivateZone>false</PrivateZone></HostedZone></HostedZones><IsTruncated>false</IsTruncated></ListHostedZonesResponse>' ;;
				*) respond 200 '<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/Z1</Id><Name>other.com.</Name><PrivateZone>false</PrivateZone></HostedZone></HostedZones><IsTruncated>true</IsTruncated><NextMarker>p2</NextMarker></ListHostedZonesResponse>' ;;
			esac
		fi
		if [ "$FAKE_CURL_MODE" = "aws_multiline" ]; then
			respond 200 $'<ListHostedZonesResponse>\n<HostedZones>\n<HostedZone>\n<Id>/hostedzone/Z1</Id>\n<Name>EXAMPLE.COM.</Name>\n<Config><PrivateZone>false</PrivateZone></Config>\n</HostedZone>\n</HostedZones>\n<IsTruncated>false</IsTruncated>\n</ListHostedZonesResponse>'
		fi
		if [ "$FAKE_CURL_MODE" = "invalid" ]; then
			respond 403 '<?xml version="1.0"?><ErrorResponse><Error><Code>InvalidClientTokenId</Code><Message>The security token included in the request is invalid.</Message></Error></ErrorResponse>'
		fi
		if [ "$FAKE_CURL_MODE" = "aws_paginated" ] && [[ "$url" != *marker=* ]]; then
			respond 200 '<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/Z1</Id><Name>other.com.</Name><PrivateZone>false</PrivateZone></HostedZone></HostedZones><IsTruncated>true</IsTruncated><NextMarker>m1/2</NextMarker></ListHostedZonesResponse>'
		fi
		if [ "$FAKE_CURL_MODE" = "domain_not_found" ]; then
			respond 200 '<ListHostedZonesResponse><HostedZones></HostedZones><IsTruncated>false</IsTruncated></ListHostedZonesResponse>'
		fi
		if [ "$FAKE_CURL_MODE" = "aws_private" ]; then
			respond 200 '<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/Z1</Id><Name>example.com.</Name><PrivateZone>true</PrivateZone></HostedZone></HostedZones><IsTruncated>false</IsTruncated></ListHostedZonesResponse>'
		fi
		respond 200 '<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/Z1</Id><Name>example.com.</Name><PrivateZone>false</PrivateZone></HostedZone></HostedZones><IsTruncated>false</IsTruncated></ListHostedZonesResponse>' ;;
	*api.godaddy.com/v1/domains?limit=1*)
		if [ "$FAKE_CURL_MODE" = "invalid" ]; then respond 401 ''; fi
		respond 200 '["example.com"]' ;;
	*api.godaddy.com/v1/domains/*/records/TXT/@*)
		case "$FAKE_CURL_MODE" in
			domain_not_found|gd_fallback) respond 404 '{"code":"UNKNOWN_DOMAIN","message":"Domain not found"}' ;;
		esac
		case "$url" in
			*domains/example.com/*) respond 200 '[]' ;;
			*) respond 404 '{"code":"UNKNOWN_DOMAIN","message":"Domain not found"}' ;;
		esac ;;
	*api.godaddy.com/v1/domains/*)
		if [ "$FAKE_CURL_MODE" = "domain_not_found" ]; then
			respond 404 '{"code":"UNKNOWN_DOMAIN","message":"Domain not found"}'
		fi
		if [ "$FAKE_CURL_MODE" = "gd_fallback" ]; then
			case "$url" in
				*domains/example.com) respond 200 '{"domainId":12345,"domain":"example.com"}' ;;
				*) respond 404 '{"code":"UNKNOWN_DOMAIN","message":"Domain not found"}' ;;
			esac
		fi
		respond 200 '{"domainId":12345,"domain":"example.com"}' ;;
	*api.namecheap.com/xml.response*)
		case "$FAKE_CURL_MODE" in
			invalid) respond 200 '<?xml version="1.0"?><ApiResponse Status="ERROR"><Errors><Error Number="1011102">API Key is invalid or API access has not been enabled</Error></Errors></ApiResponse>' ;;
			whitelist) respond 200 '<?xml version="1.0"?><ApiResponse Status="ERROR"><Errors><Error Number="1011150">IP address 1.2.3.4 is not whitelisted for API access</Error></Errors></ApiResponse>' ;;
			nc_page2)
				case "${data[*]}" in
					*Command=namecheap.domains.getList*Page=1*) respond 200 '<ApiResponse Status="OK"><CommandResponse><DomainGetListResult><Domain ID="2" Name="other.com" IsOurDNS="true" /></DomainGetListResult><Paging><TotalItems>150</TotalItems><CurrentPage>1</CurrentPage><PageSize>100</PageSize></Paging></CommandResponse></ApiResponse>' ;;
					*Command=namecheap.domains.getList*Page=2*) respond 200 '<ApiResponse Status="OK"><CommandResponse><DomainGetListResult><Domain ID="1" Name="example.com" IsOurDNS="true" /></DomainGetListResult><Paging><TotalItems>150</TotalItems><CurrentPage>2</CurrentPage><PageSize>100</PageSize></Paging></CommandResponse></ApiResponse>' ;;
					*) respond 500 "unexpected namecheap page: ${data[*]}" ;;
				esac ;;
			nc_admin)
				case "${data[*]}" in
					*Command=namecheap.domains.getList*) respond 200 '<ApiResponse Status="OK"><CommandResponse><DomainGetListResult><Domain ID="2" Name="other.com" IsOurDNS="true" /></DomainGetListResult></CommandResponse></ApiResponse>' ;;
					*Command=namecheap.domains.dns.getHosts*SLD=example*TLD=com*) respond 200 '<ApiResponse Status="OK"><CommandResponse><DomainDNSGetHostsResult Domain="example.com" /></CommandResponse></ApiResponse>' ;;
					*) respond 200 '<ApiResponse Status="ERROR"><Errors><Error Number="2019166">Domain name not found</Error></Errors></ApiResponse>' ;;
				esac ;;
			domain_not_found)
				case "${data[*]}" in
					*Command=namecheap.domains.getList*) respond 200 '<ApiResponse Status="OK"><CommandResponse><DomainGetListResult><Domain ID="2" Name="other.com" IsOurDNS="true" /></DomainGetListResult></CommandResponse></ApiResponse>' ;;
					*) respond 200 '<ApiResponse Status="ERROR"><Errors><Error Number="2019166">Domain name not found</Error></Errors></ApiResponse>' ;;
				esac ;;
			*) respond 200 '<ApiResponse Status="OK"><CommandResponse><DomainGetListResult><Domain ID="1" Name="example.com" IsOurDNS="true" /></DomainGetListResult></CommandResponse></ApiResponse>' ;;
		esac ;;
	*ifconfig.test/ip*)
		respond 200 '203.0.113.9\n' ;;
	*) respond 500 "unexpected url: $url" ;;
esac
CURL
chmod +x "$TMP/bin/curl"
export PATH="$TMP/bin:$PATH"
REAL_DATE="$(command -v date)"
cat > "$TMP/bin/date" <<EOF
#!/bin/bash
if [ "\$1" = "-u" ] && [ "\$2" = "+%Y%m%dT%H%M%SZ" ]; then
	echo "20261231T120000Z"
	exit 0
fi
exec "$REAL_DATE" "\$@"
EOF
chmod +x "$TMP/bin/date"

export FAKE_CURL_LOG="$TMP/curl.log"
ACME_HTTP_TMP="$TMP/http"
mkdir -p "$ACME_HTTP_TMP"
# shellcheck disable=SC1091
. "$TMP/rpc.sh"

reset() { : > "$FAKE_CURL_LOG"; rm -f "$ACME_HTTP_TMP"/*; }
expect_check() {
	local dns="$1" creds="$2" domain="$3" mode="$4" exp_status="$5" exp_code="$6"
	reset
	FAKE_CURL_MODE="$mode" _acme_dns_check "$dns" "$creds" "$domain"
	if [ "$ACME_CHECK_STATUS" != "$exp_status" ] || [ "$ACME_CHECK_CODE" != "$exp_code" ]; then
		fail "$dns/$mode/$domain: expected ${exp_status}/${exp_code}, got ${ACME_CHECK_STATUS}/${ACME_CHECK_CODE} (${ACME_CHECK_MESSAGE})"
	fi
	ok "$dns [$mode] -> $exp_status/$exp_code"
}

CREDS_CF='CF_Token=0123456789abcdef0123456789abcdef01234567'
CREDS_DP=$'DP_Id=12345\nDP_Key=secretkey'
CREDS_ALI=$'Ali_Key=LTAIdummy\nAli_Secret=secret'
CREDS_HW=$'HUAWEICLOUD_Username=user\nHUAWEICLOUD_Password=pass\nHUAWEICLOUD_DomainName=acct'
CREDS_GD=$'GD_Key=key\nGD_Secret=secret'
CREDS_NC=$'NAMECHEAP_USERNAME=user\nNAMECHEAP_API_KEY=key\nNAMECHEAP_SOURCEIP=198.51.100.20'
CREDS_AWS=$'AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE\nAWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'

# --- success paths ---------------------------------------------------------
expect_check dns_cf "$CREDS_CF" "www.example.com" success ok ""
expect_check dns_dp "$CREDS_DP" "www.example.com" success ok ""
expect_check dns_ali "$CREDS_ALI" "www.example.com" success ok ""
expect_check dns_huaweicloud "$CREDS_HW" "www.example.com" success ok ""
expect_check dns_gd "$CREDS_GD" "www.example.com" success ok ""
expect_check dns_namecheap "$CREDS_NC" "www.example.com" success ok ""
expect_check dns_aws "$CREDS_AWS" "www.example.com" success ok ""

# --- rejected credentials --------------------------------------------------
expect_check dns_cf "$CREDS_CF" "www.example.com" invalid invalid auth_failed
expect_check dns_dp "$CREDS_DP" "www.example.com" invalid invalid auth_failed
expect_check dns_ali "$CREDS_ALI" "www.example.com" invalid invalid auth_failed
expect_check dns_huaweicloud "$CREDS_HW" "www.example.com" invalid invalid auth_failed
expect_check dns_gd "$CREDS_GD" "www.example.com" invalid invalid auth_failed
expect_check dns_namecheap "$CREDS_NC" "www.example.com" invalid invalid auth_failed
expect_check dns_aws "$CREDS_AWS" "www.example.com" invalid invalid auth_failed

# --- network errors (blocking callers must offer continue anyway) ----------
expect_check dns_cf "$CREDS_CF" "www.example.com" network network_error network_error
expect_check dns_dp "$CREDS_DP" "www.example.com" network network_error network_error
expect_check dns_ali "$CREDS_ALI" "www.example.com" network network_error network_error
expect_check dns_huaweicloud "$CREDS_HW" "www.example.com" network network_error network_error
expect_check dns_gd "$CREDS_GD" "www.example.com" network network_error network_error
expect_check dns_namecheap "$CREDS_NC" "www.example.com" network network_error network_error
expect_check dns_aws "$CREDS_AWS" "www.example.com" network network_error network_error

# --- rate limits are transient, not auth failures --------------------------
expect_check dns_cf "$CREDS_CF" "www.example.com" ratelimit network_error http_429
expect_check dns_dp "$CREDS_DP" "www.example.com" ratelimit network_error http_429

# --- credentials valid but domain not in the account -----------------------
expect_check dns_cf "$CREDS_CF" "www.example.com" domain_not_found invalid domain_not_found
expect_check dns_dp "$CREDS_DP" "www.example.com" domain_not_found invalid domain_not_found
expect_check dns_ali "$CREDS_ALI" "www.example.com" domain_not_found invalid domain_not_found
expect_check dns_huaweicloud "$CREDS_HW" "www.example.com" domain_not_found invalid domain_not_found
expect_check dns_gd "$CREDS_GD" "www.example.com" domain_not_found invalid domain_not_found
expect_check dns_namecheap "$CREDS_NC" "www.example.com" domain_not_found invalid domain_not_found
expect_check dns_aws "$CREDS_AWS" "www.example.com" domain_not_found invalid domain_not_found

# --- provider-specific paths -----------------------------------------------
expect_check dns_namecheap "$CREDS_NC" "www.example.com" whitelist invalid ip_not_whitelisted
expect_check dns_aws "$CREDS_AWS" "www.example.com" aws_private invalid domain_not_found
expect_check dns_aws "$CREDS_AWS" "www.example.com" aws_paginated ok ""
expect_check dns_aws "$CREDS_AWS" "www.example.com" aws_multiline ok ""
expect_check dns_aws "$CREDS_AWS" "www.example.com" aws_many_pages ok ""
expect_check dns_gd "$CREDS_GD" "www.example.com" gd_fallback ok ""
expect_check dns_namecheap "$CREDS_NC" "www.example.com" nc_page2 ok ""
expect_check dns_namecheap "$CREDS_NC" "www.example.com" nc_admin ok ""

# explicit zone id must match the requested domain
FAKE_CURL_MODE=success _acme_dns_check dns_cf "${CREDS_CF}"$'\nCF_Zone_ID=z1' "example.com"
[ "$ACME_CHECK_STATUS/$ACME_CHECK_CODE" = "invalid/domain_not_found" ] || \
	fail "CF_Zone_ID mismatch should be domain_not_found, got $ACME_CHECK_STATUS/$ACME_CHECK_CODE"
ok "dns_cf explicit CF_Zone_ID mismatch rejected"
FAKE_CURL_MODE=success _acme_dns_check dns_cf "${CREDS_CF}"$'\nCF_Zone_ID=z2' "example.com"
[ "$ACME_CHECK_STATUS" = "ok" ] || fail "CF_Zone_ID match should pass, got $ACME_CHECK_STATUS/$ACME_CHECK_CODE"
ok "dns_cf explicit CF_Zone_ID match accepted"

# wildcard DNS-01 record only checks the base domain
expect_check dns_cf "$CREDS_CF" "*.example.com" success ok ""

# --- missing / malformed credentials ---------------------------------------
expect_check dns_cf "CF_Account_ID=abc" "example.com" success invalid missing_credential
expect_check dns_dp "DP_Id=12345" "example.com" success invalid missing_credential
expect_check dns_ali "Ali_Key=id" "example.com" success invalid missing_credential
expect_check dns_huaweicloud $'HUAWEICLOUD_Username=u\nHUAWEICLOUD_Password=p' "example.com" success invalid missing_credential
expect_check dns_gd "GD_Key=k" "example.com" success invalid missing_credential
expect_check dns_namecheap $'NAMECHEAP_USERNAME=u\nNAMECHEAP_API_KEY=k' "example.com" success invalid missing_credential
expect_check dns_aws "AWS_ACCESS_KEY_ID=AKIA" "example.com" success invalid missing_credential
expect_check dns_myapi "KEY=value" "example.com" success skipped unsupported_provider

# --- request shape assertions ----------------------------------------------
reset
FAKE_CURL_MODE=success _acme_dns_check dns_ali "$CREDS_ALI" "example.com"
grep -q 'Action=DescribeDomains' "$FAKE_CURL_LOG" || fail "ali did not call DescribeDomains"
grep -q 'Signature=' "$FAKE_CURL_LOG" || fail "ali request is missing Signature"
grep -q 'SignatureMethod=HMAC-SHA1' "$FAKE_CURL_LOG" || fail "ali request is missing SignatureMethod"
! grep -q 'Ali_Secret\|secret' "$FAKE_CURL_LOG" || fail "ali secret leaked into request URL"
ok "dns_ali request is signed and does not leak the secret"

reset
FAKE_CURL_MODE=success _acme_dns_check dns_huaweicloud "${CREDS_HW}"$'\nHUAWEICLOUD_Region=cn-north-4' "example.com"
grep -q 'https://dns.cn-north-4.myhuaweicloud.com/v2/zones?name=example.com' "$FAKE_CURL_LOG" || \
	fail "huawei did not use configured region endpoint"
grep -q 'X-Auth-Token: tok123' "$FAKE_CURL_LOG" || fail "huawei did not send subject token"
ok "dns_huaweicloud honours region and X-Auth-Token"

reset
FAKE_CURL_MODE=success _acme_dns_check dns_aws "$CREDS_AWS" "example.com"
grep -q '^HDR Authorization: AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/' "$FAKE_CURL_LOG" || \
	fail "route53 request missing SigV4 Authorization header"
grep -q '^HDR x-amz-date: 20261231T120000Z$' "$FAKE_CURL_LOG" || fail "route53 request missing x-amz-date"
grep -qF 'SignedHeaders=host;x-amz-date, Signature=5f9e5df3a0f22bc35180a8e8a3fac43c81491b276b9e47bdf0c1ed716ffc6d6c' "$FAKE_CURL_LOG" || \
	fail "route53 request did not match reference SigV4 signature"
ok "dns_aws signs request with SigV4"

reset
FAKE_CURL_MODE=aws_paginated _acme_dns_check dns_aws "$CREDS_AWS" "www.example.com"
grep -qF 'SignedHeaders=host;x-amz-date, Signature=9b872940dd25d623220dba0ebb002030268c61464fd69ba3a957829b10e20219' "$FAKE_CURL_LOG" || \
	fail "route53 paginated request did not match reference SigV4 signature"
ok "dns_aws paginated query matches reference SigV4 signature"

reset
FAKE_CURL_MODE=success _acme_dns_check dns_namecheap "$CREDS_NC" "example.com"
grep -q '^DATA ClientIp=198.51.100.20$' "$FAKE_CURL_LOG" || fail "namecheap did not send whitelisted ClientIp"
grep -q '^DATA Command=namecheap.domains.getList$' "$FAKE_CURL_LOG" || fail "namecheap command missing"
ok "dns_namecheap sends ClientIp and getList command"

# Credentials must travel through private files, not curl argv.
ARGV_LOG="$TMP/curl-argv.log"
: > "$ARGV_LOG"
export FAKE_CURL_ARGV_LOG="$ARGV_LOG"
FAKE_CURL_MODE=success _acme_dns_check dns_cf "$CREDS_CF" "example.com"
FAKE_CURL_MODE=success _acme_dns_check dns_dp "$CREDS_DP" "example.com"
FAKE_CURL_MODE=success _acme_dns_check dns_huaweicloud "$CREDS_HW" "example.com"
FAKE_CURL_MODE=success _acme_dns_check dns_gd "$CREDS_GD" "example.com"
FAKE_CURL_MODE=success _acme_dns_check dns_namecheap "$CREDS_NC" "example.com"
FAKE_CURL_MODE=success _acme_dns_check dns_aws "$CREDS_AWS" "example.com"
if grep -qE '0123456789abcdef0123456789abcdef01234567|12345,secretkey|"password":"pass"|sso-key key:secret|ApiKey=key|AKIAIOSFODNN7EXAMPLE|Bearer 0123456789' "$ARGV_LOG"; then
	fail "provider credentials leaked into curl arguments"
fi
if ls "$ACME_HTTP_TMP"/arg_* >/dev/null 2>&1; then
	fail "credential temp files were not cleaned up"
fi
ok "provider credentials are passed to curl through private files, not argv"

reset
FAKE_CURL_MODE=success _acme_dns_check dns_namecheap "${CREDS_NC%%NAMECHEAP_SOURCEIP=*}"$'NAMECHEAP_SOURCEIP=https://ifconfig.test/ip' "example.com"
grep -q 'https://ifconfig.test/ip' "$FAKE_CURL_LOG" || fail "namecheap source IP URL not fetched"
grep -q '^DATA ClientIp=203.0.113.9$' "$FAKE_CURL_LOG" || fail "namecheap did not resolve source IP URL"
ok "dns_namecheap resolves source IP URL to whitelisted IP"

# --- handle_acme_check_dns request validation and stored credential fallback
json_get_var() {
	case "$2" in
		dns_api) eval "$1=\${TEST_DNS_API:-}" ;;
		credentials) eval "$1=\${TEST_CREDENTIALS:-}" ;;
		domain) eval "$1=\${TEST_DOMAIN:-}" ;;
		id) eval "$1=\${TEST_ID:-}" ;;
		*) eval "$1=" ;;
	esac
}
json_init() { TEST_OUT=""; }
json_add_string() { TEST_OUT="${TEST_OUT}${1}=${2}"$'\n'; }
json_dump() { :; }
validate_uci_id() { echo "$1" | grep -qE '^[a-zA-Z0-9_]+$'; }

TEST_DNS_API="bad api"; TEST_CREDENTIALS=""; TEST_DOMAIN="example.com"; TEST_ID=""
handle_acme_check_dns
case "$TEST_OUT" in *"status=invalid"*"provider_code=invalid_dns_api"*) ;; *) fail "invalid dns api not rejected" ;; esac
ok "handle_acme_check_dns rejects invalid provider name"

TEST_DNS_API="dns_cf"; TEST_CREDENTIALS="not_a_key_value"; TEST_DOMAIN="example.com"; TEST_ID=""
handle_acme_check_dns
case "$TEST_OUT" in *"status=invalid"*"provider_code=invalid_credentials_format"*) ;; *) fail "bad credential format not rejected" ;; esac
ok "handle_acme_check_dns rejects malformed credential lines"

TEST_DNS_API="dns_cf"; TEST_CREDENTIALS=""; TEST_DOMAIN="example.com"; TEST_ID=""
handle_acme_check_dns
case "$TEST_OUT" in *"provider_code=missing_credentials"*) ;; *) fail "missing credentials not rejected" ;; esac
ok "handle_acme_check_dns rejects empty credentials without cert id"

uci() { printf 'DP_Id=12345 DP_Key=secretkey\n'; }
TEST_DNS_API="dns_dp"; TEST_CREDENTIALS=""; TEST_DOMAIN="example.com"; TEST_ID="cert_1"
reset
FAKE_CURL_MODE=success handle_acme_check_dns
case "$TEST_OUT" in *"status=ok"*) ;; *) fail "stored credentials fallback failed: $TEST_OUT" ;; esac
grep -q '^DATA login_token=12345,secretkey$' "$FAKE_CURL_LOG" || fail "stored credentials were not sent to provider"
ok "handle_acme_check_dns falls back to stored acme credentials on edit"

printf 'all acme_check_dns behaviour tests passed\n'
