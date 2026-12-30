# Storage Health — Technical Details

Detailed reference for `luci-app-storage-health`. For user-facing installation, see the [README](../README.md).

## Directory layout

The package layout follows the official LuCI application convention (`applications/luci-app-example`):

```
Makefile
htdocs/luci-static/resources/view/storage-health/   # LuCI JS views
po/templates/storage-health.pot                     # translation template
po/zh_Hans/storage-health.po                        # Simplified Chinese catalog
root/etc/config/storage-health                      # default UCI config
root/etc/init.d/storage-health                      # procd service
root/etc/uci-defaults/90_luci-app-storage-health    # first-install setup
root/usr/libexec/storage-health                     # CLI/daemon wrapper
root/usr/share/ucode/storage-health/storage-health.uc # collector/alerts implementation
root/usr/share/luci/menu.d/luci-app-storage-health.json
root/usr/share/rpcd/acl.d/luci-app-storage-health.json
tests/                                             # integration tests
tests/fixtures/                                    # mocked sysfs/SMART fixtures
docs/DETAILS.md                                    # technical reference
README.md
```

The implementation file lives under `/usr/share/ucode/<app>/`, matching `luci-app-wifihistory`, while the executable entry point uses `/usr/libexec/<name>`, matching other official LuCI helpers.

## Storage types and monitoring coverage

The collector is storage-agnostic: onboard flash and traditional disks can appear together, each supported medium gets its own device card, and no extra package is required except optional SMART support.

| Storage type / combination | Card grouping | Data source / dependency | Key metrics | Alerts | Life Used Estimate |
| --- | --- | --- | --- | --- | --- |
| eMMC | One card per whole `/dev/mmcblkN` | sysfs; optional `mmc-utils` / debugfs | Life Time A/B, Pre EOL, flash space pressure, per-filesystem usage, capacity, MMC version | Life thresholds, Pre EOL warning/critical, flash pressure thresholds, filesystem usage thresholds | Larger known Life Time A/B value (the worse die) |
| NAND managed by UBI | One card per UBI device (e.g. `ubi0`) | `/sys/class/ubi`, attached MTD; built-in | Bad PEBs, bad-block reserve, `max_ec`, ECC errors, volumes, mounted filesystem usage | Reserve exhausted, read-only mode, corrupted volume, bad-block ratio/growth, wear (when `nand_pe_cycles` set), ECC errors/growth, filesystem usage thresholds | `max_ec` divided by configured `nand_pe_cycles`; unavailable if P/E cycles are not configured |
| Raw NAND through MTD | NAND partitions not attached to UBI aggregate into one `NAND (MTD)` card | `/sys/class/mtd`; built-in | Bad blocks/ratio, uncorrectable ECC, partitions | Bad-block ratio/growth, ECC failure/growth | Not available (MTD exposes no wear counter) |
| SPI NOR | NOR partitions aggregate into one `SPI NOR` card | `/sys/class/mtd`; built-in | Bad blocks/ratio, uncorrectable ECC, partitions | Bad-block ratio/growth, ECC failure/growth | Not available (NOR exposes no wear counter) |
| NVMe SSD | One card per whole NVMe disk | `smartctl -j`; `smartmontools` optional | SMART status, `percentage_used`, temperature, media errors, spare/critical warning, flash space pressure, per-filesystem usage | SMART failed, wear thresholds, Critical Warning, available spare, media errors/growth, temperature, flash pressure thresholds, filesystem usage thresholds | `percentage_used` |
| SATA / SCSI / SAS SSD | One card per whole `/dev/sd*` SSD | `smartctl -j`; `smartmontools` optional; USB-SATA retries `-d sat` | SMART status, temperature, vendor wear attribute, sector errors, CRC, flash space pressure, per-filesystem usage | SMART failed, wear thresholds, sector errors/growth, CRC, temperature, flash pressure thresholds, filesystem usage thresholds | Recognized firmware wear attribute (e.g. `SSD_Life_Left`, `Media_Wearout`) |
| SATA / SCSI / SAS HDD | One card per whole `/dev/sd*` rotational disk | `smartctl -j`; `smartmontools` optional | SMART status, temperature, sector errors, CRC, per-filesystem usage | SMART failed, sector errors/growth, CRC, temperature, filesystem usage thresholds | Usually unavailable unless firmware exposes a wear attribute |
| USB SSD / HDD | One card per whole USB `/dev/sd*` disk | `smartctl -j`; SAT bridge retried with `-d sat`; USB-NVMe depends on bridge driver | Same as the disk protocol | Same as the disk protocol | Same as the disk firmware |

Common combinations:

- **Router with eMMC only** — one eMMC card (Life Time A/B, Pre EOL).
- **Router with eMMC + SPI NOR** — eMMC card plus one aggregated `SPI NOR` card for bootloader/ART partitions.
- **Router with NAND + UBI** — `ubi0` card for UBI volumes (`rootfs_data`) plus MTD sibling partitions attached to UBI; non-UBI NAND partitions aggregate into `NAND (MTD)`.
- **Raw NAND without UBI** — one aggregated `NAND (MTD)` card; no UBI wear counters, so Life Used Estimate is unavailable.
- **Onboard flash + NVMe/SATA/SCSI/SAS disks** — onboard flash cards and one card per whole disk; mounted partitions are summarized on the disk card and listed in Raw data.
- **USB storage** — whole disk cards appear when the bridge exposes SMART; USB flash drives commonly do not. USB-SATA bridges are retried with `-d sat`; USB-NVMe support depends on `smartctl`.
- **No `smartctl` installed** — flash cards still work; the page shows a hint when NVMe/SATA-class disks are detected, and disk cards appear automatically once `smartmontools` is installed.
- **Standby disks** — skipped with `smartctl -n standby` so polling does not spin them up.

All polling is read-only. Alert state is kept in `/tmp`; no flash writes are performed during monitoring.

## Data sources and health evaluation

### eMMC

- Scans whole `/dev/mmcblkN` devices and excludes partitions, boot, and RPMB areas.
- Reads brand/model/MID, capacity and usage, MMC standard, EXT_CSD rev, `Life Time A/B`, and `Pre EOL`.
- Data source priority: `/sys/class/block/mmcblk*` sysfs first; optional `mmc-utils` (`/sbin/mmc extcsd read`); debugfs `ext_csd` fallback.
- `Life Time A/B` levels: percentage `>= warn_percent` triggers warning, `>= crit_percent` or `0x0b` (beyond design life) triggers critical, `>= 55%` shows attention.
- Pre EOL `0x02` triggers warning; `0x03` triggers critical.
- Flash space pressure (`sum of mounted filesystem used bytes / whole device capacity`) reaches `flash_warn_percent` / `flash_crit_percent`: warning/critical (`flash_pressure`). This keeps free headroom for FTL garbage collection and wear leveling.
- Each mounted writable filesystem is checked independently against `usage_warn_percent` / `usage_crit_percent` (`fs_usage`). Read-only mounts such as `/rom` are skipped. The card shows the worst filesystem and mountpoint; Raw data lists all mounted filesystems.
- Some vendors define internal life regions differently; treat values as health references and keep backups.

### NAND (MTD / UBI)

- UBI sysfs: `bad_peb_count`, `reserved_for_bad`, `max_ec`, total/available erase blocks, read-only mode, and volume corruption.
- Attached MTD partition: `bad_blocks`, `ecc_failures`, `corrected_bits`, and ECC strength.
- NAND partitions not attached to UBI are aggregated into one `NAND (MTD)` card.
- Alerts:
  - UBI read-only mode, corrupted volume, or bad blocks with zero reserve: critical.
  - Bad block ratio reaches `nand_bad_ratio_warn` / `nand_bad_ratio_crit`; bad block count grows relative to baseline: warning/critical.
  - `max_ec` wear percentage reaches `warn_percent` / `crit_percent` (requires `nand_pe_cycles`).
  - Volume sources such as `/dev/ubi0_4`, `ubi0_4`, `ubi0:rootfs_data` and `ubi:rootfs_data` (UBI device 0) are matched by exact volume ID or name. Multiple aliases of one volume count once.
  - Mounted writable filesystems on UBI volumes (for example UBIFS on `rootfs_data`) are evaluated by the same per-filesystem usage check (`fs_usage`) against `usage_warn_percent` / `usage_crit_percent`. Unmounted or read-only UBI volumes have no usage metric and do not trigger usage alerts.
  - MTD `ecc_failures > 0` or growth relative to baseline: warning.
- NAND wear percentage requires datasheet P/E cycles in `nand_pe_cycles`. `0` disables the conversion and only displays `max_ec`.

### SPI NOR

- Shows type, capacity, partitions, bad blocks, and ECC errors. NOR flash has no wear counters.

### NVMe / SATA / SCSI / SAS SSD/HDD (optional SMART)

- Enabled automatically when `/usr/sbin/smartctl` (package `smartmontools`) is present.
- Without `smartmontools`, no error is shown; the status page displays a hint when eligible disks are detected.
- Both the initial SMART probe and the USB-SATA retry with `-d sat` use `-n standby` to avoid spin-up. If either reports standby, sleep or idle without SMART data, the disk remains listed and counted with SMART status **Skipped (standby)**. Filesystem usage and space pressure checks continue. USB-NVMe support depends on smartctl bridge drivers.
- NVMe fields: `percentage_used`, `critical_warning`, `media_errors`, available spare, temperature, data written, power-on time, unsafe shutdowns.
- SATA fields: `smart_status`, reallocated/pending/uncorrectable/reported sectors, UDMA CRC errors, temperature, power-on time, total written, and recognized vendor wear attributes (`SSD_Life_Left`, `Media_Wearout`, etc.).
- SCSI/SAS disks are reported through the same `/dev/sd*` path and labeled `SCSI/SAS SSD` or `SCSI/SAS HDD` when `smartctl` reports the SCSI protocol.
- Alerts:
  - `smart_status.passed=false`: critical.
  - `percentage_used` / vendor wear attribute reaches `warn_percent` / `crit_percent`.
  - NVMe `critical_warning` non-zero (reliability degraded or read-only modes are critical), `media_errors` or growth, available spare below threshold.
  - SATA sector error counters non-zero or growing; UDMA CRC errors are attention.
  - Disk temperature reaches `temp_warn_c` / `temp_crit_c`: warning/critical (`smart_temp`).
  - NVMe/SSD flash space pressure (`sum of mounted filesystem used bytes / disk capacity`) reaches `flash_warn_percent` / `flash_crit_percent` (`flash_pressure`); HDDs do not have flash pressure alerts.
  - Each mounted writable filesystem on NVMe/SSD/SCSI/SATA disks, including HDDs, is checked independently against `usage_warn_percent` / `usage_crit_percent` (`fs_usage`). The device card shows the worst filesystem and mountpoint; Raw data lists all mounted filesystems.

Attention is shown in the UI only; warning and critical trigger external notifications.

## Status semantics

- The `Normal` badge on a device card means every supported check for that device type is within thresholds. It is not derived from the Life Used Estimate bar alone; the bar is a separate wear summary.
- Metric rows shown on a card are the monitored indicators for that device type; there is no separate hover list. A problematic metric row is marked directly with a colored `!` next to its value (blue attention, amber warning, red critical).
- The `Overall Status` badge in Overview uses the highest severity across all devices; any device alert raises the overall status.
- The status view uses LuCI's native `poll` module for automatic refresh and the header refresh/pause indicator; there is no manual check button on the status page. The `Storage` page title is shown above the top-level tabs, and a one-shot full check is available on the **Monitoring** tab via **Test**.
- Known coverage gaps: eMMC/NAND temperature is not collected; MTD/NOR filesystem usage is not checked; HDD wear is unavailable unless firmware reports it; SMART disks are only checked when `smartmontools` is installed.

## Alerting

- `/etc/init.d/storage-health` starts a procd instance running `/usr/libexec/storage-health daemon`.
- The daemon runs a check every `interval` seconds, calling the same collector as the status page.
- Channels:
  - syslog via `logger -t storage-health` (`daemon.warn` / `daemon.err` / `daemon.notice`)
  - Generic webhook: raw alert JSON POST using `curl`, BusyBox `wget`, or `uclient-fetch`
  - Telegram Bot API (`sendMessage`)
  - WeCom group bot webhook (`msgtype: text`)
  - Email through an optional sendmail-compatible helper (`mbsmtp` or `msmtp`)
  - Script channel: absolute path executed with arguments `level message json_file`
- Generic webhook treats any successful HTTP response as delivery; Telegram and WeCom validate the API response (`ok` / `errcode`).
- Alert state lives in `/tmp/storage-health/state.json`; no flash writes are made.
- Deduplication uses an alert signature (level + device + code). Active alerts repeat every `repeat_interval` seconds.
- Delivery failures set `needs_retry` and are retried on the next check.
- Filesystem usage uses `100 × Used / (Used + Available)` from `df -kP`, excluding reserved space. Thresholds use the unrounded value. Raw total bytes and whole-device flash pressure retain their original denominators.
- If the mount table is unreadable or a monitored filesystem cannot be measured, `fs_unavailable` appears as attention. The affected disk's aggregate usage and flash pressure are unavailable. Other valid readings can still trigger alerts. Recovery waits for a complete filesystem check.
- When all alerts clear, a single `recovery` notification is sent if `notify_recovery` is enabled.

## Configuration UI

**Status → Storage** exposes four parallel top-level tabs:

- **Status**: health overview, device cards, and current alerts.
- **Thresholds**: Life, Flash Space Pressure, Filesystem Usage, Temperature, and NAND/UBI threshold sections.
- **Alerts**: Alert Behavior (repeat notification interval, recovery notification) and the Notification Channels list.
- **Monitoring**: Background Service section with the service switch and check interval, plus a separate **Test** section.

Notification Channels uses a table with Type and Parameters columns and row actions **Test**, **Enable/Disable**, **Edit**, and **Delete**. Adding or editing a channel opens a modal whose visible fields depend on the selected type (`webhook`, `telegram`, `wecom`, `email`, or `script`). Add, edit, enable/disable, and delete changes are staged by the LuCI form and take effect after **Save & Apply**. The row **Test** action sends a test message immediately using the last saved channel configuration, so save and apply a new or edited channel before testing it.

The **Monitoring → Test** section runs one complete check with the saved configuration, including threshold evaluation and real notification delivery. It explicitly does not use unsaved form values; save and apply changes first. The result notification reports whether alerts were required, which alert level was found, whether a notification was sent, and whether delivery failed.

## Configuration (`/etc/config/storage-health`)

### Main section (`config storage-health 'main'`)

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `1` | Start the background procd monitoring service |
| `interval` | `3600` | Check interval in seconds |
| `warn_percent` | `75` | Warning threshold for eMMC Life Time / NAND wear percentage |
| `crit_percent` | `95` | Critical threshold for eMMC Life Time / NAND wear percentage |
| `usage_warn_percent` | `85` | Warning threshold for each mounted writable filesystem (including HDDs and UBIFS volumes on UBI) |
| `usage_crit_percent` | `95` | Critical threshold for each mounted writable filesystem (including HDDs and UBIFS volumes on UBI) |
| `flash_warn_percent` | `80` | Warning threshold for whole-device flash space pressure on eMMC and SSDs |
| `flash_crit_percent` | `90` | Critical threshold for whole-device flash space pressure on eMMC and SSDs |
| `temp_warn_c` | `60` | Warning threshold (°C) for SMART disk temperature |
| `temp_crit_c` | `75` | Critical threshold (°C) for SMART disk temperature |
| `nand_pe_cycles` | `0` | NAND rated P/E cycles; `0` disables wear percentage conversion |
| `nand_bad_ratio_warn` | `2` | NAND/UBI bad block ratio warning threshold (%) |
| `nand_bad_ratio_crit` | `5` | NAND/UBI bad block ratio critical threshold (%) |
| `repeat_interval` | `86400` | Minimum interval before repeating an active alert (seconds) |
| `notify_recovery` | `1` | Send a recovery notification when alerts return to normal |

### Notification channels (`config channel '<id>'`)

Each notification channel is a separate `channel` section:

```uci
config channel 'telegram1'
	option type 'telegram'
	option enabled '1'
	option token '123456:ABC...'
	option chat_id '-1001234567890'
```

| Option | Description |
| --- | --- |
| `type` | `webhook`, `telegram`, `wecom`, `email`, or `script` |
| `enabled` | `1` enables the channel, `0` disables it (default `1`) |
| `url` | Generic webhook URL or WeCom group bot webhook URL |
| `token` | Telegram Bot API token |
| `chat_id` | Telegram chat ID (user, group, or channel) |
| `from` | Email sender address; empty uses the helper's configured account |
| `to` | Email recipient address (comma-separated list supported) |
| `path` | Absolute script path for `script` channels |

Upgrading from v0.1.1 migrates the former flat notification options (`webhook_url`, `notify_telegram`, `notify_wecom`, `notify_email`, and their parameters) into named channel sections (`webhook1`, `telegram1`, `wecom1`, `email1`) during first boot. A former `notify_script` option is migrated into a named `script1` channel and removed from the main section.

## Notification channels

- **Generic webhook**: posts the raw alert JSON payload to the configured URL and treats HTTP success as delivery. This payload is app-specific, not a universal standard; it is intended for custom integrations and relay scripts.
- **Telegram**: posts `{"chat_id":"...","text":"..."}` to `https://api.telegram.org/bot<token>/sendMessage` and checks `ok: true` in the response.
- **WeCom group bot**: posts `{"msgtype":"text","text":{"content":"..."}}` to the configured webhook URL and checks `errcode: 0`.
- **Email**: uses a sendmail-compatible helper in sendmail mode (message on stdin, `-t`, optional `-f from`). It discovers `/usr/sbin/sendmail`, `/usr/lib/sendmail`, `mbsmtp`, `msmtp`, or `sendmail` in `PATH`. Install either `mbsmtp-mta` / `msmtp-mta` (which provide the `sendmail` symlink) or the base `mbsmtp` / `msmtp` binary, and configure SMTP server, TLS, and credentials in `/etc/mbsmtprc` or `/etc/msmtprc`. The helper is optional and is not a dependency of this package.
- **Script channel**: executes an absolute path with arguments `level`, `message`, and the path to a JSON payload file. The JSON payload is app-specific (not a universal webhook standard); it is intended for scripts and custom integrations.

Generic webhook and script channel payload example:

```json
{
  "title": "Storage Health",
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

## Script channel

Add a channel with `type 'script'` and an absolute executable path:

```uci
config channel 'script1'
	option type 'script'
	option enabled '1'
	option path '/path/to/script'
```

The script receives `level`, `message`, and the JSON payload file path:

```sh
/path/to/script "warning" "Alert message" "/tmp/storage-health/webhook.json"
```

Use the script channel for unsupported services such as Bark, DingTalk, Feishu, Server酱, ntfy, or Gotify.

## Internationalization

- UI source strings are English and wrapped with `_()`.
- Simplified Chinese translations live in `po/zh_Hans/storage-health.po` and are built into `luci-i18n-storage-health-zh-cn`.
- The translation template is `po/templates/storage-health.pot`.

## Build

### GitHub Actions

- `.github/workflows/unsigned-packages.yml`: lint + SDK matrix building 24.10 ipk and 25.12 apk (including the zh-cn translation package) + release on tags
- `.github/workflows/tests.yml`: Docker integration tests for both versions

### Local SDK build

In the matching OpenWrt SDK:

```sh
./scripts/feeds update base luci
mkdir -p feeds/luci/applications/luci-app-storage-health
cp -a /path/to/luci-app-storage-health/{Makefile,htdocs,root,po} feeds/luci/applications/luci-app-storage-health/
sed -i '/^include \.\.\/\.\.\/luci\.mk/i PKG_VERSION:=0.1.0\nPKG_RELEASE:=1\nPKG_PO_VERSION:=0.1.0-r1' feeds/luci/applications/luci-app-storage-health/Makefile
./scripts/feeds update -i
./scripts/feeds install luci-app-storage-health
printf 'CONFIG_PACKAGE_luci-app-storage-health=m\nCONFIG_PACKAGE_luci-i18n-storage-health-zh-cn=m\n' >> .config
make defconfig
make package/luci-app-storage-health/compile V=s
find bin/packages -name 'luci-app-storage-health*' -o -name 'luci-i18n-storage-health*'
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
- Polling only reads kernel sysfs/UBI/MTD interfaces and never erases or writes flash; alert state lives in `/tmp/storage-health`.
