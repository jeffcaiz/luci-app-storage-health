#!/bin/sh

set -eu

ROOT="${1:-/tmp/fixture}"
rm -rf "$ROOT"

w() {
	mkdir -p "$(dirname "$ROOT$1")"
	printf '%s\n' "$2" >"$ROOT$1"
}

w /proc/mounts 'tmpfs /tmp tmpfs rw 0 0'

# eMMC /sys/class/block/mmcblk0
w /sys/class/block/mmcblk0/device/manfid '0x000015'
w /sys/class/block/mmcblk0/device/name '8GTF4R'
w /sys/class/block/mmcblk0/device/type 'MMC'
w /sys/class/block/mmcblk0/device/life_time '0x01 0x01'
w /sys/class/block/mmcblk0/device/pre_eol_info '0x01'
w /sys/class/block/mmcblk0/size '250069680'

# MTD: mtd0 is attached to UBI, mtd1 is SPI NOR, mtd2 is a raw NAND partition
w /sys/class/mtd/mtd0/name 'rootfs'
w /sys/class/mtd/mtd0/type 'nand'
w /sys/class/mtd/mtd0/size '134217728'
w /sys/class/mtd/mtd0/erasesize '131072'
w /sys/class/mtd/mtd0/writesize '2048'
w /sys/class/mtd/mtd0/bad_blocks '0'
w /sys/class/mtd/mtd0/ecc_failures '0'
w /sys/class/mtd/mtd0/corrected_bits '12'
w /sys/class/mtd/mtd0/ecc_strength '8'
w /sys/class/mtd/mtd0/bitflip_threshold '8'
w /sys/class/mtd/mtd0/flags '0x400'

w /sys/class/mtd/mtd1/name 'firmware'
w /sys/class/mtd/mtd1/type 'nor'
w /sys/class/mtd/mtd1/size '16777216'
w /sys/class/mtd/mtd1/erasesize '65536'
w /sys/class/mtd/mtd1/bad_blocks '0'
w /sys/class/mtd/mtd1/ecc_failures '0'
w /sys/class/mtd/mtd1/corrected_bits '0'
w /sys/class/mtd/mtd1/ecc_strength '0'
w /sys/class/mtd/mtd1/flags '0x400'

w /sys/class/mtd/mtd2/name 'u-boot'
w /sys/class/mtd/mtd2/type 'nand'
w /sys/class/mtd/mtd2/size '8388608'
w /sys/class/mtd/mtd2/erasesize '131072'
w /sys/class/mtd/mtd2/bad_blocks '0'
w /sys/class/mtd/mtd2/ecc_failures '0'
w /sys/class/mtd/mtd2/corrected_bits '0'
w /sys/class/mtd/mtd2/ecc_strength '8'
w /sys/class/mtd/mtd2/flags '0x0'

# UBI device ubi0 on mtd0
w /sys/class/ubi/ubi0/mtd_num '0'
w /sys/class/ubi/ubi0/bad_peb_count '0'
w /sys/class/ubi/ubi0/reserved_for_bad '20'
w /sys/class/ubi/ubi0/max_ec '100'
w /sys/class/ubi/ubi0/total_eraseblocks '1021'
w /sys/class/ubi/ubi0/avail_eraseblocks '12'
w /sys/class/ubi/ubi0/eraseblock_size '131072'
w /sys/class/ubi/ubi0/min_io_size '2048'
w /sys/class/ubi/ubi0/ro_mode '0'
w /sys/class/ubi/ubi0/volumes_count '5'

# Realistic UBI volumes: data_bytes is always usable_eb_size * reserved_ebs
w /sys/class/ubi/ubi0_0/name 'ubootenv'
w /sys/class/ubi/ubi0_0/type 'dynamic'
w /sys/class/ubi/ubi0_0/corrupted '0'
w /sys/class/ubi/ubi0_0/data_bytes '253952'
w /sys/class/ubi/ubi0_0/usable_eb_size '126976'
w /sys/class/ubi/ubi0_0/reserved_ebs '2'

w /sys/class/ubi/ubi0_1/name 'ubootenv2'
w /sys/class/ubi/ubi0_1/type 'dynamic'
w /sys/class/ubi/ubi0_1/corrupted '0'
w /sys/class/ubi/ubi0_1/data_bytes '253952'
w /sys/class/ubi/ubi0_1/usable_eb_size '126976'
w /sys/class/ubi/ubi0_1/reserved_ebs '2'

w /sys/class/ubi/ubi0_2/name 'recovery'
w /sys/class/ubi/ubi0_2/type 'static'
w /sys/class/ubi/ubi0_2/corrupted '0'
w /sys/class/ubi/ubi0_2/data_bytes '21078016'
w /sys/class/ubi/ubi0_2/usable_eb_size '126976'
w /sys/class/ubi/ubi0_2/reserved_ebs '166'

w /sys/class/ubi/ubi0_3/name 'fit'
w /sys/class/ubi/ubi0_3/type 'static'
w /sys/class/ubi/ubi0_3/corrupted '0'
w /sys/class/ubi/ubi0_3/data_bytes '11808768'
w /sys/class/ubi/ubi0_3/usable_eb_size '126976'
w /sys/class/ubi/ubi0_3/reserved_ebs '93'

w /sys/class/ubi/ubi0_4/name 'rootfs_data'
w /sys/class/ubi/ubi0_4/type 'dynamic'
w /sys/class/ubi/ubi0_4/corrupted '0'
w /sys/class/ubi/ubi0_4/data_bytes '79106048'
w /sys/class/ubi/ubi0_4/usable_eb_size '126976'
w /sys/class/ubi/ubi0_4/reserved_ebs '623'

# SMART test disks: /dev/nvme0n1 (NVMe) and /dev/sda (SATA SSD)
w /sys/class/block/nvme0n1/queue/rotational '0'
w /sys/class/block/sda/queue/rotational '0'
mkdir -p "$ROOT/dev"
: >"$ROOT/dev/nvme0"
: >"$ROOT/dev/nvme0n1"
: >"$ROOT/dev/sda"
