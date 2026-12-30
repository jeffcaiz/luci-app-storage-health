#!/bin/sh
# SPDX-License-Identifier: LicenseRef-NoAnthropic
# Integration tests for the ephemeral OpenWrt container.
# Set OPENWRT_VERSION=24.10.8 (ipk) or 25.12.7 (apk, default).
set -eu
cd "$(dirname "$0")/.."

OPENWRT_VERSION="${OPENWRT_VERSION:-25.12.7}"
case "$OPENWRT_VERSION" in
	25.12.7)
		pkg_mgr=apk
		pkg_ext=apk
		;;
	24.10.8)
		pkg_mgr=opkg
		pkg_ext=ipk
		;;
	*)
		echo "Unsupported OPENWRT_VERSION: $OPENWRT_VERSION" >&2
		exit 1
		;;
esac

tmp="$(mktemp -d)"
name="storage-health-test-$$"
cleanup() {
	docker rm -f "$name" >/dev/null 2>&1 || true
	rm -rf "$tmp"
}
trap cleanup EXIT

if [ -n "${TEST_IMAGE:-}" ]; then
	image="$TEST_IMAGE"
elif docker image inspect "owrt-${OPENWRT_VERSION}-test:latest" >/dev/null 2>&1; then
	image="owrt-${OPENWRT_VERSION}-test:latest"
else
	base="https://downloads.openwrt.org/releases/${OPENWRT_VERSION}/targets/x86/64"
	rootfs="openwrt-${OPENWRT_VERSION}-x86-64-rootfs.tar.gz"
	curl -fsSL "$base/sha256sums" -o "$tmp/sha256sums"
	curl -fsSL "$base/$rootfs" -o "$tmp/$rootfs"
	grep -F "$rootfs" "$tmp/sha256sums" | (cd "$tmp" && sha256sum -c -)
	image="$(docker import "$tmp/$rootfs")"
fi

docker run -d --name "$name" -p 127.0.0.1:18982:80 "$image" \
	/bin/sh -c 'mkdir -p /var/run/ubus /var/lock /tmp/etc /tmp/luci-sessions; sleep 900' >/dev/null
run() { docker exec "$name" "$@"; }

pkg_add() {
	if [ "$pkg_mgr" = apk ]; then run apk add "$@"; else run opkg install "$@"; fi
}
pkg_add_local() {
	if [ "$pkg_mgr" = apk ]; then run apk add --allow-untrusted "$@"; else run opkg install "$@"; fi
}

run sh -c 'mkdir -p /etc/config'
if [ "$pkg_mgr" = apk ]; then
	run sed -i -e '/\/video\//d' -e '/\/telephony\//d' -e '/\/routing\//d' /etc/apk/repositories.d/distfeeds.list 2>/dev/null || true
	run apk update || run apk update || true
else
	run sed -i -e '/\/video\//d' -e '/\/telephony\//d' -e '/\/routing\//d' /etc/opkg/distfeeds.conf 2>/dev/null || true
	run opkg update || run opkg update || true
fi

install_deps() {
	pkg_add luci-base luci-theme-bootstrap uhttpd uhttpd-mod-ubus rpcd-mod-luci ucode-mod-uloop luci-mod-admin-full
}
install_deps || install_deps || install_deps
run sh -c '[ ! -f /etc/uci-defaults/30_luci-theme-bootstrap ] || sh /etc/uci-defaults/30_luci-theme-bootstrap'

app_pkg="${APP_PKG:-$(ls dist/luci-app-storage-health*."$pkg_ext" 2>/dev/null | head -n1)}"
zh_pkg="${ZH_PKG:-$(ls dist/luci-i18n-storage-health-zh-cn*."$pkg_ext" 2>/dev/null | head -n1)}"
if [ ! -f "$app_pkg" ]; then
	echo "Package not found in dist/. Build it first or set APP_PKG." >&2
	exit 1
fi
docker cp "$app_pkg" "$name:/tmp/plugin.$pkg_ext"
if [ -n "$zh_pkg" ] && [ -f "$zh_pkg" ]; then
	docker cp "$zh_pkg" "$name:/tmp/plugin-zh.$pkg_ext"
	pkg_add_local "/tmp/plugin.$pkg_ext" "/tmp/plugin-zh.$pkg_ext"
else
	pkg_add_local "/tmp/plugin.$pkg_ext"
fi

run sh -c 'test -x /usr/libexec/storage-health && test -f /usr/share/ucode/storage-health/storage-health.uc && test -f /etc/config/storage-health'
run sh -c 'test -f /usr/share/luci/menu.d/luci-app-storage-health.json && test -f /usr/share/rpcd/acl.d/luci-app-storage-health.json'
run sh -c 'test -f /www/luci-static/resources/view/storage-health/status.js && test -f /www/luci-static/resources/view/storage-health/devices.js && test -f /www/luci-static/resources/view/storage-health/alert.js && test -f /www/luci-static/resources/view/storage-health/monitor.js && test -f /www/luci-static/resources/storage-health/settings-common.js'

docker cp tests/fixtures/make_fixture.sh "$name:/tmp/make_fixture.sh"
docker cp tests/fixtures/fake-smartctl "$name:/tmp/fake-smartctl"
docker cp tests/fixtures/smart_nvme.json "$name:/tmp/smart_nvme.json"
docker cp tests/fixtures/smart_nvme_media.json "$name:/tmp/smart_nvme_media.json"
docker cp tests/fixtures/smart_ssd.json "$name:/tmp/smart_ssd.json"
docker cp tests/fixtures/board.uc "$name:/tmp/board.uc"
python3 tests/test_helper.py "$name"

# LuCI UI test with a fixture-backed helper
TEST_PASSWORD="$(openssl rand -hex 16)"
export TEST_PASSWORD
printf '%s\n%s\n' "$TEST_PASSWORD" "$TEST_PASSWORD" | docker exec -i "$name" passwd root >/dev/null
docker cp tests/fixtures/fixture-wrapper "$name:/usr/libexec/storage-health"
run chmod 0755 /usr/libexec/storage-health
run sh /tmp/make_fixture.sh /tmp/fixture
docker cp tests/fixtures/ui_config "$name:/etc/config/storage-health"
run sh -c 'printf "ok\n" > /www/test-hook; printf "ok2\n" > /www/test-hook2'

docker exec -d "$name" ubusd
sleep 1
docker exec -d "$name" rpcd
docker exec -d "$name" ucode /tmp/board.uc
docker exec -d "$name" uhttpd -f -p 0.0.0.0:80 -h /www -x /cgi-bin -u /ubus
sleep 2

if [ "${SKIP_UI:-0}" != "1" ]; then
	NODE_PATH="${NODE_PATH:-/tmp/pw/node_modules}" node tests/e2e.cjs
	run sh -c 'test -s /tmp/storage-health/state.json'
	interval="$(run uci -q get storage-health.main.interval)"
	[ "$interval" = "7200" ] || { echo "Expected interval 7200, got $interval" >&2; exit 1; }
	if [ -n "$zh_pkg" ] && [ -f "$zh_pkg" ]; then
		run uci set luci.languages.zh_cn='简体中文'
		run uci set luci.main.lang='zh_cn'
		run uci commit luci
		run sh -c 'rm -rf /tmp/storage-health; rm -f /tmp/luci-indexcache.*; killall -HUP rpcd 2>/dev/null || true'
		docker cp tests/fixtures/ui_config "$name:/etc/config/storage-health"
		sleep 1
		NODE_PATH="${NODE_PATH:-/tmp/pw/node_modules}" node tests/e2e.cjs --zh
	fi
	echo "UI tests PASS"
fi
