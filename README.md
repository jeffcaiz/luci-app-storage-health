# luci-app-flash-monitor

OpenWrt / iStoreOS 的存储健康监控 LuCI 插件，兼容最新 **25.12+（apk）** 与 **24.10（ipk）**。

用于图形化查看设备上的 eMMC、NAND（MTD/UBI）、SPI NOR 以及 NVMe / SATA 磁盘（可选 SMART）的健康状态和寿命估算，并通过后台 procd 服务主动告警。

## 功能

- **eMMC**
  - 自动扫描整盘 `/dev/mmcblkN`，过滤分区、boot/rpmb 特殊区域
  - 品牌 / 型号 / MID、容量与使用空间、MMC 标准、EXT_CSD rev
  - 解析 `Life Time A`、`Life Time B`、`Pre EOL`
  - 数据源：`/sys/class/block/mmcblk*`（内核 sysfs）优先；可选 `mmc-utils`（`/sbin/mmc extcsd read`）；debugfs `ext_csd` 兜底
- **NAND（MTD / UBI）**
  - UBI 设备：坏块数 `bad_peb_count`、坏块储备 `reserved_for_bad`、最大擦除计数 `max_ec`、PEB 数量、只读模式、UBI 卷状态
  - 关联 MTD 分区：`bad_blocks`、`ecc_failures`（不可纠正 ECC 错误）、`corrected_bits`、ECC 强度
  - 可选按数据手册 P/E 次数换算 `max_ec` 磨损百分比
  - 未挂载 UBI 的 NAND 分区聚合成一个 `NAND (MTD)` 卡片
- **SPI NOR**
  - 展示类型、容量、分区、坏块与 ECC 错误（NOR 无磨损计数）
- **NVMe / SATA SSD（可选 SMART）**
  - 设备上安装 `smartmontools`（`smartctl`）后自动启用，不安装不报错，仅在检测到磁盘时页面提示
  - NVMe：`percentage_used`、`critical_warning`、`media_errors`、可用备用块、温度、写入量、通电时间、异常关机
  - SATA SSD/HDD：`smart_status`、重映射/待映射/不可纠正扇区、UDMA CRC、温度、通电时间、总写入量，以及识别到的厂商寿命属性（如 `SSD_Life_Left`、`Media_Wearout` 等）
  - 休眠盘使用 `smartctl -n standby` 跳过，不主动唤醒；USB-SATA 自动尝试 `-d sat`，USB-NVMe 桥接支持取决于 smartctl 桥接驱动
- **健康评估**
  - 等级：正常 / 注意 / 警告 / 危险
  - eMMC Life Time、Pre EOL、NAND 坏块占比/储备、ECC 错误、磨损百分比、坏块/ECC 数量相对上次检查的增长
- **主动告警**
  - 后台 procd 服务周期检查，配置保存在 UCI `/etc/config/flash-monitor`
  - 本地 syslog（`logger -t flash-monitor`）
  - 可选 Webhook（JSON POST，支持 `curl` / BusyBox `wget` / `uclient-fetch`）
  - 可选通知脚本（参数：级别、消息、JSON 文件路径）
  - 告警去重、重复间隔、失败重试、恢复正常通知；状态仅写入 `/tmp`（不写闪存）

## 安装

### 从 GitHub Actions 构建产物安装

`.github/workflows/unsigned-packages.yml` 使用官方 OpenWrt SDK 分别构建：

| OpenWrt | 包格式 | 文件 |
| --- | --- | --- |
| 25.12.7 | apk | `luci-app-flash-monitor-*.apk` |
| 24.10.8 | ipk | `luci-app-flash-monitor_*.ipk` |

上传到设备后安装：

```sh
# OpenWrt 25.12+ (apk)
apk add --allow-untrusted luci-app-flash-monitor-*.apk

# OpenWrt 24.10 (opkg)
opkg install luci-app-flash-monitor_*.ipk

/etc/init.d/rpcd reload
/etc/init.d/uhttpd reload
```

如果设备上没有安装 `mmc-utils`，eMMC 仍可通过内核 sysfs 读取寿命；安装 `mmc-utils` 可获得更完整的 EXT_CSD 信息：

```sh
apk add mmc-utils     # 25.12+
opkg install mmc-utils # 24.10
```

如需监控 NVMe / SATA SSD，安装 `smartmontools`（可选，不安装不影响 eMMC/NAND 功能）：

```sh
apk add smartmontools     # 25.12+
opkg install smartmontools # 24.10
```

### 依赖

- 必需：`luci-base`、`rpcd`、`ucode-mod-fs`、`ucode-mod-uci`（`luci-base` 已依赖 ucode 模块）
- 可选：`mmc-utils`（eMMC 扩展 CSD）
- 可选：`smartmontools`（NVMe/SATA SMART；含依赖 `libstdcpp` 安装约 2.7 MB）

## 体积（x86_64 实测）

| 项目 | 体积 |
| --- | --- |
| **默认镜像豁免后净增依赖** | **0 个依赖包**（25.12.7 / 24.10.8 的 x86-64、mediatek-filogic、armsr-armv8 默认 manifest 均包含闭包内全部依赖） |
| **净新增本包** 25.12 apk | 85,032 B ≈ **83 KiB**（installed）；压缩包 25 KiB |
| **净新增本包** 24.10 ipk | Installed-Size 100 KiB（实际数据文件 82.6 KiB）；压缩包 25 KiB |
| 仅作参考：未豁免的完整依赖闭包 | 25.12 apk 25 个包 2.21 MiB；24.10 ipk 23 个包 2.35 MiB |
| 可选 `smartmontools`（含 `libstdcpp`，非默认） | 约 **2.7 MiB** |

说明：闭包里的 `luci-base`（约 0.7–0.8 MiB）、`libc`（约 0.5 MiB）、`ucode`/`libucode`、`rpcd` 及模块、`libubox`/`libubus`/`libuci`/`libjson-c`/`libnl-tiny` 等均为 OpenWrt 默认镜像已安装包；官方 25.12/24.10 默认 manifest 中闭包依赖命中率为 100%，因此实际净增只有本插件包本体约 83–100 KiB。只有裁剪掉 LuCI 运行时的非常规最小系统才会拉取完整依赖闭包。`smartmontools` 仅在需要读取 NVMe/SATA SMART 时手动安装。

## LuCI 入口

后台进入：

```text
服务 -> 闪存健康 -> 状态
                  -> 告警设置
```

- **状态**：整体健康、每块闪存设备指标、当前告警、原始数据（eMMC）
- **告警设置**：监控间隔、阈值、NAND P/E 次数、Webhook、通知脚本、恢复通知

## 配置说明（`/etc/config/flash-monitor`）

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `1` | 是否启动后台 procd 监控服务 |
| `interval` | `3600` | 检查间隔（秒） |
| `warn_percent` | `75` | eMMC Life Time / NAND 磨损百分比警告阈值 |
| `crit_percent` | `95` | eMMC Life Time / NAND 磨损百分比危险阈值 |
| `nand_pe_cycles` | `0` | NAND 预计 P/E 次数；`0` 表示不把 `max_ec` 换算成百分比 |
| `nand_bad_ratio_warn` | `2` | NAND/UBI 坏块占比警告阈值（%） |
| `nand_bad_ratio_crit` | `5` | NAND/UBI 坏块占比危险阈值（%） |
| `repeat_interval` | `86400` | 持续告警时的重复通知间隔（秒） |
| `webhook_url` | 空 | Webhook 地址，留空禁用 |
| `notify_script` | 空 | 通知脚本绝对路径，留空禁用 |
| `notify_recovery` | `1` | 恢复正常时是否发送恢复通知 |

### 告警规则

- eMMC：
  - Life Time A/B 百分比 `>= warn_percent` → 警告；`>= crit_percent` 或 `0x0b`（超过设计寿命）→ 危险；`>= 55%` → 注意
  - Pre EOL `0x02` → 警告；`0x03` → 危险
- UBI/NAND：
  - `ro_mode=1`、UBI 卷 `corrupted=1`、坏块储备为 0 且已有坏块 → 危险
  - 坏块占比达到阈值；坏块数相对 baseline 增加 → 警告/危险
  - `max_ec` 换算磨损百分比达到阈值（需配置 `nand_pe_cycles`）
  - MTD `ecc_failures > 0` 或相对 baseline 增加 → 警告
- NVMe / SATA SMART：
  - `smart_status.passed=false` → 危险
  - NVMe `percentage_used` / 厂商寿命属性达到 `warn_percent` / `crit_percent`
  - NVMe `critical_warning` 非 0（可靠性降级/只读模式等为危险）、`media_errors` 或增长、可用备用块低于阈值
  - SATA 重映射/待映射/不可纠正/报告错误扇区非 0 或增长；UDMA CRC 错误为“注意”
- 注意（attention）只在页面显示，不触发外部通知；警告和危险触发 syslog/webhook/脚本。

### Webhook JSON

告警时 POST 示例：

```json
{
  "title": "Flash Monitor",
  "hostname": "OpenWrt",
  "timestamp": 1798441546,
  "time": "2026-12-28 15:05:46",
  "level": "warning",
  "message": "/dev/mmcblk0 Life Time B 寿命估算 70%-80%（约 75%）...",
  "alerts": [
    {
      "device_id": "emmc:mmcblk0",
      "device": "/dev/mmcblk0",
      "kind": "emmc",
      "level": "warning",
      "code": "emmc_life_b",
      "text": "Life Time B 寿命估算 70%-80%（约 75%）..."
    }
  ]
}
```

`level` 为 `warning`、`critical` 或 `recovery`。

### 通知脚本

配置 `notify_script` 为绝对路径且可执行后，每次通知调用：

```sh
/path/to/script "warning" "告警消息" "/tmp/flash-monitor/webhook.json"
```

## 构建

### GitHub Actions

- `.github/workflows/unsigned-packages.yml`：lint + SDK 矩阵构建 24.10 ipk / 25.12 apk + tag 发布
- `.github/workflows/tests.yml`：两个版本的 Docker 集成测试

### 本地 SDK 构建

在对应版本 OpenWrt SDK 中：

```sh
./scripts/feeds update base luci
mkdir -p feeds/luci/applications/luci-app-flash-monitor
cp -a /path/to/luci-app-flash-monitor/{Makefile,htdocs,root} feeds/luci/applications/luci-app-flash-monitor/
sed -i '/^include \.\.\/\.\.\/luci\.mk/i PKG_VERSION:=0.1.0\nPKG_RELEASE:=1' feeds/luci/applications/luci-app-flash-monitor/Makefile
./scripts/feeds update -i
./scripts/feeds install luci-app-flash-monitor
printf 'CONFIG_PACKAGE_luci-app-flash-monitor=m\n' >> .config
make defconfig
make package/luci-app-flash-monitor/compile V=s
find bin/packages -name 'luci-app-flash-monitor*'
```

### 本地测试

需要 Docker 和 Python 3；UI 测试需要 Node 与 `playwright-core`：

```sh
# 先构建包放到 dist/，或设置 APP_PKG=...
NODE_PATH=/tmp/pw/node_modules OPENWRT_VERSION=25.12.7 sh tests/run.sh
NODE_PATH=/tmp/pw/node_modules OPENWRT_VERSION=24.10.8 sh tests/run.sh
```

测试会在临时 Docker 容器中导入 OpenWrt rootfs，安装构建产物，并使用伪造 sysfs fixture 验证 eMMC/NAND/UBI 解析、告警阈值、去重、恢复、Webhook 与 LuCI 页面。也可设置 `SKIP_UI=1` 只跑后端测试。

## 说明与限制

- 当前覆盖 eMMC、MTD/UBI NAND、SPI NOR，以及安装 `smartmontools` 时的 NVMe / SATA SSD/HDD。
- NVMe/SATA 支持由 OpenWrt 内核提供（x86/64、armsr 内建 NVMe 与 SATA AHCI，rockchip 等目标启用 NVMe）；USB 外接盘能否读取 SMART 取决于硬盘盒桥接芯片。
- eMMC 不同厂商对寿命区域的定义可能不同，显示结果作为健康参考，重要数据请定期备份。
- NAND 磨损百分比需要按具体芯片手册配置 `nand_pe_cycles`；未配置时只展示 `max_ec` 和坏块/ECC 指标。
- SATA SSD 厂商寿命属性不统一；识别不到时只依据 SMART 状态和错误计数，不强行估算寿命。
- 所有采样仅读取内核 sysfs/UBI/MTD 接口，不擦写闪存；告警状态保存在 `/tmp/flash-monitor`。

## License

GPL-3.0-only
