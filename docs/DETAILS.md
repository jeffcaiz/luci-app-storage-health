# Flash Monitor — Technical Details

Detailed reference for `luci-app-flash-monitor`. For user-facing installation, see the [README](../README.md).

## Directory layout

The package layout follows the official LuCI application convention (`applications/luci-app-example`):

```
Makefile
htdocs/luci-static/resources/view/flash-monitor/   # LuCI JS views
po/templates/flash-monitor.pot                     # translation template
po/zh_Hans/flash-monitor.po                        # Simplified Chinese catalog
root/etc/config/flash-monitor                      # default UCI config
root/etc/init.d/flash-monitor                      # procd service
root/etc/uci-defaults/90_luci-app-flash-monitor    # first-install setup
root/usr/libexec/flash-monitor                     # CLI/daemon wrapper
root/usr/share/ucode/flash-monitor/flash-monitor.uc # collector/alerts implementation
root/usr/share/luci/menu.d/luci-app-flash-monitor.json
root/usr/share/rpcd/acl.d/luci-app-flash-monitor.json
tests/                                             # integration tests
tests/fixtures/                                    # mocked sysfs/SMART fixtures
docs/DETAILS.md                                    # technical reference
README.md
```

The implementation file lives under `/usr/share/ucode/<app>/`, matching `luci-app-wifihistory`, while the executable entry point uses `/usr/libexec/<name>`, matching other official LuCI helpers.

## Data sources and health evaluation

### eMMC

- Scans whole `/dev/mmcblkN` devices and excludes partitions, boot, and RPMB areas.
- Reads brand/model/MID, capacity and usage, MMC standard, EXT_CSD rev, `Life Time A/B`, and `Pre EOL`.
- Data source priority: `/sys/class/block/mmcblk*` sysfs first; optional `mmc-utils` (`/sbin/mmc extcsd read`); debugfs `ext_csd` fallback.
- `Life Time A/B` levels: percentage `>= warn_percent` triggers warning, `>= crit_percent` or `0x0b` (beyond design life) triggers critical, `>= 55%` shows attention.
- Pre EOL `0x02` triggers warning; `0x03` triggers critical.
- Some vendors define internal life regions differently; treat values as health references and keep backups.

### NAND (MTD / UBI)

- UBI sysfs: `bad_peb_count`, `reserved_for_bad`, `max_ec`, total/available erase blocks, read-only mode, and volume corruption.
- Attached MTD partition: `bad_blocks`, `ecc_failures`, `corrected_bits`, and ECC strength.
- NAND partitions not attached to UBI are aggregated into one `NAND (MTD)` card.
- Alerts:
  - UBI read-only mode, corrupted volume, or bad blocks with zero reserve: critical.
  - Bad block ratio reaches `nand_bad_ratio_warn` / `nand_bad_ratio_crit`; bad block count grows relative to baseline: warning/critical.
  - `max_ec` wear percentage reaches `warn_percent` / `crit_percent` (requires `nand_pe_cycles`).
  - MTD `ecc_failures > 0` or growth relative to baseline: warning.
- NAND wear percentage requires datasheet P/E cycles in `nand_pe_cycles`. `0` disables the conversion and only displays `max_ec`.

### SPI NOR

- Shows type, capacity, partitions, bad blocks, and ECC errors. NOR flash has no wear counters.

### NVMe / SATA SSD/HDD (optional SMART)

- Enabled automatically when `/usr/sbin/smartctl` (package `smartmontools`) is present.
- Without `smartmontools`, no error is shown; the status page displays a hint when eligible disks are detected.
- Standby disks are skipped with `smartctl -n standby` to avoid spin-up; USB-SATA retries with `-d sat`; USB-NVMe support depends on smartctl bridge drivers.
- NVMe fields: `percentage_used`, `critical_warning`, `media_errors`, available spare, temperature, data written, power-on time, unsafe shutdowns.
- SATA fields: `smart_status`, reallocated/pending/uncorrectable/reported sectors, UDMA CRC errors, temperature, power-on time, total written, and recognized vendor wear attributes (`SSD_Life_Left`, `Media_Wearout`, etc.).
- Alerts:
  - `smart_status.passed=false`: critical.
  - `percentage_used` / vendor wear attribute reaches `warn_percent` / `crit_percent`.
  - NVMe `critical_warning` non-zero (reliability degraded or read-only modes are critical), `media_errors` or growth, available spare below threshold.
  - SATA sector error counters non-zero or growing; UDMA CRC errors are attention.

Attention is shown in the UI only; warning and critical trigger external notifications.

## Alerting

- `/etc/init.d/flash-monitor` starts a procd instance running `/usr/libexec/flash-monitor daemon`.
- The daemon runs a check every `interval` seconds, calling the same collector as the status page.
- Channels:
  - syslog via `logger -t flash-monitor` (`daemon.warn` / `daemon.err` / `daemon.notice`)
  - Webhook: JSON POST using `curl`, BusyBox `wget`, or `uclient-fetch`
  - Notification script: absolute path executed with arguments `level message json_file`
- Alert state lives in `/tmp/flash-monitor/state.json`; no flash writes are made.
- Deduplication uses an alert signature (level + device + code). Active alerts repeat every `repeat_interval` seconds.
- Delivery failures set `needs_retry` and are retried on the next check.
- When all alerts clear, a single `recovery` notification is sent if `notify_recovery` is enabled.

## Configuration (`/etc/config/flash-monitor`)

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `1` | Start the background procd monitoring service |
| `interval` | `3600` | Check interval in seconds |
| `warn_percent` | `75` | Warning threshold for eMMC Life Time / NAND wear percentage |
| `crit_percent` | `95` | Critical threshold for eMMC Life Time / NAND wear percentage |
| `nand_pe_cycles` | `0` | NAND rated P/E cycles; `0` disables wear percentage conversion |
| `nand_bad_ratio_warn` | `2` | NAND/UBI bad block ratio warning threshold (%) |
| `nand_bad_ratio_crit` | `5` | NAND/UBI bad block ratio critical threshold (%) |
| `repeat_interval` | `86400` | Minimum interval before repeating an active alert (seconds) |
| `webhook_url` | empty | Webhook URL; empty disables it |
| `notify_script` | empty | Absolute path of notification script; empty disables it |
| `notify_recovery` | `1` | Send a recovery notification when alerts return to normal |

## Webhook JSON

Alert payload example:

```json
{
  "title": "Flash Monitor",
  "hostname": "OpenWrt",
  "timestamp": 1798441546,
  "time": "2026-12-28 15:05:46",
  "level": "warning",
  "message": "/dev/mmcblk0 Life Time B estimate 70%-80% (about 75%), reached Warning threshold 70%",
  "alerts": [
    {
      "device_id": "emmc:mmcblk0",
      "device": "/dev/mmcblk0",
      "kind": "emmc",
      "level": "warning",
      "code": "emmc_life_b",
      "text": "Life Time B estimate 70%-80% (about 75%), reached Warning threshold 70%",
      "params": { "slot": "B", "percent": 75, "threshold": 70 }
    }
  ]
}
```

`level` is `warning`, `critical`, or `recovery`. Backend text messages are English; the LuCI status page localizes alert text using `code` and `params`.

## Notification script

Configure `notify_script` as an absolute executable path:

```sh
/path/to/script "warning" "Alert message" "/tmp/flash-monitor/webhook.json"
```

## Internationalization

- UI source strings are English and wrapped with `_()`.
- Simplified Chinese translations live in `po/zh_Hans/flash-monitor.po` and are built into `luci-i18n-flash-monitor-zh-cn`.
- The translation template is `po/templates/flash-monitor.pot`.

## Build

### GitHub Actions

- `.github/workflows/unsigned-packages.yml`: lint + SDK matrix building 24.10 ipk and 25.12 apk (including the zh-cn translation package) + release on tags
- `.github/workflows/tests.yml`: Docker integration tests for both versions

### Local SDK build

In the matching OpenWrt SDK:

```sh
./scripts/feeds update base luci
mkdir -p feeds/luci/applications/luci-app-flash-monitor
cp -a /path/to/luci-app-flash-monitor/{Makefile,htdocs,root,po} feeds/luci/applications/luci-app-flash-monitor/
sed -i '/^include \.\.\/\.\.\/luci\.mk/i PKG_VERSION:=0.1.0\nPKG_RELEASE:=1\nPKG_PO_VERSION:=0.1.0-r1' feeds/luci/applications/luci-app-flash-monitor/Makefile
./scripts/feeds update -i
./scripts/feeds install luci-app-flash-monitor
printf 'CONFIG_PACKAGE_luci-app-flash-monitor=m\nCONFIG_PACKAGE_luci-i18n-flash-monitor-zh-cn=m\n' >> .config
make defconfig
make package/luci-app-flash-monitor/compile V=s
find bin/packages -name 'luci-app-flash-monitor*' -o -name 'luci-i18n-flash-monitor*'
```

### Local tests

Requires Docker and Python 3; UI tests require Node and `playwright-core`:

```sh
# Build packages into dist/ first, or set APP_PKG=/path/to/package
NODE_PATH=/tmp/pw/node_modules OPENWRT_VERSION=25.12.7 sh tests/run.sh
NODE_PATH=/tmp/pw/node_modules OPENWRT_VERSION=24.10.8 sh tests/run.sh
```

The test runner imports the OpenWrt rootfs into a temporary Docker container, installs the built packages, and uses mocked sysfs fixtures to verify eMMC/NAND/UBI/NOR/SMART parsing, alert thresholds, deduplication, recovery, Webhook delivery, daemon lifecycle, and the LuCI UI in English and Chinese. Set `SKIP_UI=1` to run backend tests only.

## Size (x86_64 measured)

| Item | Size |
| --- | --- |
| Net added dependencies after default-image exemption | **0 packages** (25.12.7 / 24.10.8 official manifests for x86-64, mediatek-filogic, armsr-armv8 already include every closure package) |
| Net new package 25.12 apk | 85,032 B ≈ **83 KiB** installed; 25 KiB compressed |
| Net new package 24.10 ipk | 100 KiB Installed-Size (82.6 KiB data files); 25 KiB compressed |
| Reference: full dependency closure before exemption | 25.12 apk: 25 packages, 2.21 MiB; 24.10 ipk: 23 packages, 2.35 MiB |
| Optional `smartmontools` (with `libstdcpp`, not installed by default) | about **2.7 MiB** |

The closure contains `luci-base` (~0.7–0.8 MiB), `libc` (~0.5 MiB), `ucode`/`libucode`, `rpcd` and its modules, `libubox`/`libubus`/`libuci`/`libjson-c`/`libnl-tiny`, etc. All are present in official OpenWrt default images, so a standard installation adds only the package itself (~83–100 KiB). Only unusual minimal systems without the LuCI runtime pull the full closure. The Chinese translation package is optional and adds only the compiled `.lmo` catalog.

## Notes and limitations

- Covers eMMC, MTD/UBI NAND, SPI NOR, and (with `smartmontools`) NVMe / SATA SSD/HDD.
- NVMe/SATA support comes from the OpenWrt kernel (x86/64 and armsr enable NVMe and SATA AHCI; rockchip and similar targets enable NVMe); SMART access over USB depends on the enclosure bridge chip.
- SATA SSD vendor wear attributes are not standardized; when none is recognized, evaluation relies only on SMART status and error counters.
- `mmc-utils` is optional: on OpenWrt 24.10/25.12, eMMC life time is available from sysfs without it.
- Polling only reads kernel sysfs/UBI/MTD interfaces and never erases or writes flash; alert state lives in `/tmp/flash-monitor`.
