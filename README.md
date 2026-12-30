# luci-app-storage-health

Storage health monitoring for OpenWrt / iStoreOS, compatible with **25.12+ (apk)** and **24.10 (ipk)**.

The LuCI app reports health and life estimates for eMMC, NAND (MTD/UBI), SPI NOR, and optional NVMe/SATA/SCSI/SAS SMART disks (SSD/HDD), and sends alerts from a background procd service. The UI is bilingual (English and Simplified Chinese).

## Features

- eMMC: brand/model, capacity/usage, MMC standard, Life Time A/B, Pre EOL
- NAND: UBI bad blocks/reserve/max erase count, MTD bad blocks and ECC errors, optional wear percentage
- SPI NOR: type, capacity, partitions, bad blocks and ECC errors
- NVMe / SATA / SCSI / SAS: optional SMART health, wear, temperature, written data and error counters
- Alerts: life/wear, bad blocks/ECC, SMART errors, disk temperature thresholds, flash space pressure thresholds, and per-filesystem usage thresholds (including HDDs); syslog, Webhook JSON, Telegram, WeCom group bot, email (`mbsmtp` or `msmtp` sendmail-compatible helper), or a script channel
- No flash writes during polling; alert state stays in `/tmp`

## Install

Download the package matching your OpenWrt release from the GitHub Actions artifacts or Releases page:

```sh
# OpenWrt 25.12+ (apk)
apk add --allow-untrusted luci-app-storage-health-*.apk
apk add --allow-untrusted luci-i18n-storage-health-zh-cn-*.apk   # optional Chinese UI

# OpenWrt 24.10 (opkg)
opkg install luci-app-storage-health_*.ipk
opkg install luci-i18n-storage-health-zh-cn_*.ipk                # optional Chinese UI

/etc/init.d/rpcd reload
/etc/init.d/uhttpd reload
```

Optional tools:

- `mmc-utils`: adds eMMC EXT_CSD/MMC version details
- `smartmontools`: enables NVMe/SATA/SCSI/SAS SMART monitoring (about 2.7 MiB with dependencies)
- `mbsmtp` or `msmtp`: optional sendmail-compatible helper required only for email notifications

## LuCI

```text
Status -> Storage -> Status
                    -> Thresholds
                    -> Alerts
                    -> Monitoring
```

Use **Thresholds** for device limits, **Alerts** for notification behavior and channels, and **Monitoring** for the background service and the saved-configuration **Test** action.

## Documentation

Detailed configuration, alert rules, Webhook format, build instructions, tests, and measured size are in [docs/DETAILS.md](docs/DETAILS.md).

## License

[No Anthropic License 1.0](LICENSE) (`LicenseRef-NoAnthropic`): the MIT License with one added exclusion. Everyone other than Anthropic, PBC and its affiliates receives the standard MIT permissions; Anthropic and its affiliates receive no rights.
