#!/usr/bin/env python3
import json
import subprocess
import sys

CONTAINER = sys.argv[1]
FIXTURE = "/tmp/fixture"


def run(args, **kwargs):
    return subprocess.run(args, check=True, text=True, **kwargs)


def dexec(script, *, check=True, input_text=None):
    return subprocess.run(
        ["docker", "exec", "-i", CONTAINER, "sh", "-c", script],
        check=check,
        text=True,
        input=input_text,
        capture_output=True,
    )


def helper(action, *, check=True):
    proc = subprocess.run(
        ["docker", "exec", "-e", f"STORAGE_HEALTH_SYSROOT={FIXTURE}", CONTAINER,
         "/usr/libexec/storage-health", action],
        check=check,
        text=True,
        capture_output=True,
    )
    if proc.returncode != 0:
        raise AssertionError(f"helper {action} failed: {proc.stderr}\n{proc.stdout}")
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise AssertionError(f"invalid json from helper {action}: {proc.stdout}") from exc


def write_fixture(path, value):
    dexec(f"printf '%s\\n' {shquote(value)} > {FIXTURE}{path}")


def shquote(value):
    return "'" + value.replace("'", "'\\''") + "'"


def set_config(url="", script="/tmp/notify.sh"):
    cfg = f"""config storage-health 'main'
	option enabled '1'
	option interval '3600'
	option warn_percent '70'
	option crit_percent '90'
	option nand_pe_cycles '1000'
	option nand_bad_ratio_warn '2'
	option nand_bad_ratio_crit '5'
	option repeat_interval '60'
	option webhook_url '{url}'
	option notify_script '{script}'
	option notify_recovery '1'
"""
    dexec("cat >/etc/config/storage-health", input_text=cfg)


def reset_state():
    dexec("rm -rf /tmp/storage-health /tmp/notify.log /tmp/wget.log /tmp/webhook_payload.json")


def read_state():
    out = dexec("cat /tmp/storage-health/state.json").stdout
    return json.loads(out)


def notify_lines():
    p = dexec("cat /tmp/notify.log 2>/dev/null || true").stdout.strip()
    return p.splitlines() if p else []


def device_by_id(data, dev_id):
    for dev in data["devices"]:
        if dev["id"] == dev_id:
            return dev
    raise AssertionError(f"missing device {dev_id}: {[d['id'] for d in data['devices']]}")


def alert_codes(data):
    return {a["code"] for a in data["alerts"]}


def main():
    dexec("sh /tmp/make_fixture.sh /tmp/fixture")
    dexec("""cat >/tmp/notify.sh <<'SH'
#!/bin/sh
printf '%s|%s|%s\\n' "$1" "$2" "$3" >>/tmp/notify.log
SH
chmod +x /tmp/notify.sh""")
    set_config()
    reset_state()

    # Healthy fixture: eMMC, UBI NAND, aggregate raw NAND, SPI NOR
    dexec("rm -f /usr/sbin/smartctl /usr/bin/smartctl")
    data = helper("status")
    assert data["ok"] is True
    assert data["overall"]["level"] == "normal", data["overall"]
    assert data["overall"]["device_count"] == 4, data["overall"]
    assert data.get("hints") and "smartctl_missing" in data["hints"], data.get("hints")
    emmc = device_by_id(data, "emmc:mmcblk0")
    assert emmc["manufacturer"] == "Samsung"
    assert emmc["capacity"] == "128 GB"
    assert emmc["life_a_percent"] == 5 and emmc["life_b_percent"] == 5
    ubi = device_by_id(data, "ubi:ubi0")
    assert ubi["kind"] == "nand"
    assert ubi["bad_peb_count"] == 0
    assert ubi["volumes"][0]["name"] == "rootfs_data"
    nor = device_by_id(data, "mtd:nor")
    assert nor["kind"] == "nor"
    assert nor["capacity"] == "16.00 MiB"

    # eMMC warning + notification dedupe
    write_fixture("/sys/class/block/mmcblk0/device/life_time", "0x01 0x08")
    data = helper("status")
    assert data["overall"]["level"] == "warning", data["overall"]
    assert "emmc_life_b" in alert_codes(data)

    data = helper("check")
    assert data["notification"]["attempted"] is True
    assert data["notification"]["delivered"] is True
    assert data["notification"]["level"] == "warning"
    assert len(notify_lines()) == 1
    assert read_state()["last_level"] == "warning"

    data = helper("check")
    assert data["notification"]["attempted"] is False
    assert len(notify_lines()) == 1

    # eMMC escalation to critical
    write_fixture("/sys/class/block/mmcblk0/device/life_time", "0x0a 0x01")
    data = helper("status")
    assert data["overall"]["level"] == "critical"
    assert "emmc_life_a" in alert_codes(data)
    data = helper("check")
    assert data["notification"]["level"] == "critical"
    assert len(notify_lines()) == 2

    # Recovery notification
    write_fixture("/sys/class/block/mmcblk0/device/life_time", "0x01 0x01")
    data = helper("check")
    assert data["overall"]["level"] == "normal"
    assert data["notification"]["level"] == "recovery"
    assert read_state()["last_level"] == "normal"
    assert len(notify_lines()) == 3
    data = helper("check")
    assert data["notification"]["attempted"] is False
    assert len(notify_lines()) == 3

    # UBI bad PEB growth against baseline
    write_fixture("/sys/class/ubi/ubi0/bad_peb_count", "1")
    data = helper("status")
    assert "ubi_bad_growth" in alert_codes(data), alert_codes(data)
    assert data["overall"]["level"] == "warning"
    data = helper("check")
    assert data["notification"]["level"] == "warning"
    assert len(notify_lines()) == 4

    # UBI reserve exhaustion, bad ratio and wear estimate
    write_fixture("/sys/class/ubi/ubi0/bad_peb_count", "30")
    write_fixture("/sys/class/ubi/ubi0/reserved_for_bad", "0")
    write_fixture("/sys/class/ubi/ubi0/max_ec", "990")
    data = helper("status")
    assert data["overall"]["level"] == "critical"
    codes = alert_codes(data)
    assert "ubi_bad_reserve" in codes and "ubi_wear" in codes and "ubi_bad_ratio" in codes, codes
    ubi = device_by_id(data, "ubi:ubi0")
    assert abs(ubi["wear_percent"] - 99.0) < 0.01
    data = helper("check")
    assert data["notification"]["level"] == "critical"
    assert len(notify_lines()) == 5

    # MTD ECC failures and raw NAND bad-block ratio
    write_fixture("/sys/class/mtd/mtd0/ecc_failures", "2")
    write_fixture("/sys/class/mtd/mtd2/bad_blocks", "2")
    data = helper("status")
    codes = alert_codes(data)
    assert "mtd_ecc_growth" in codes, codes
    assert "mtd_bad_ratio" in codes and "mtd_bad_growth" in codes, codes
    helper("check")
    data = helper("status")
    assert "mtd_ecc_failure" in alert_codes(data), alert_codes(data)

    # eMMC filesystem usage threshold
    dexec("sh /tmp/make_fixture.sh /tmp/fixture")
    dexec("mkdir -p /tmp/fixture/proc")
    write_fixture("/proc/mounts", "/dev/mmcblk0p1 / ext4 rw 0 0")
    write_fixture("/sys/class/block/mmcblk0/size", "10000")
    data = helper("status")
    assert "emmc_usage" in alert_codes(data), alert_codes(data)
    emmc = device_by_id(data, "emmc:mmcblk0")
    assert emmc["usage_percent"] is not None and emmc["usage_percent"] >= 85

    # UBI volume usage threshold
    dexec("sh /tmp/make_fixture.sh /tmp/fixture")
    write_fixture("/sys/class/ubi/ubi0_0/data_bytes", "120000000")
    data = helper("status")
    assert "ubi_vol_usage" in alert_codes(data), alert_codes(data)
    ubi = device_by_id(data, "ubi:ubi0")
    assert ubi["volumes"][0]["usage_percent"] > 95

    # Reset fixture for webhook test
    dexec("sh /tmp/make_fixture.sh /tmp/fixture")
    set_config(url="http://example.test/hook", script="")
    reset_state()
    dexec("""mv /usr/bin/wget /usr/bin/wget.real
cat >/usr/bin/wget <<'SH'
#!/bin/sh
printf '%s\\n' "$*" >>/tmp/wget.log
for arg in "$@"; do
	case "$arg" in
		--post-file=*) cp "${arg#--post-file=}" /tmp/webhook_payload.json ;;
	esac
done
exit 0
SH
chmod +x /usr/bin/wget""")
    write_fixture("/sys/class/block/mmcblk0/device/life_time", "0x01 0x08")

    data = helper("check")
    assert data["notification"]["attempted"] is True
    assert data["notification"]["delivered"] is True
    args = dexec("cat /tmp/wget.log").stdout.strip()
    assert "http://example.test/hook" in args, args
    assert "Content-Type: application/json" in args, args
    assert "--post-file=" in args, args
    payload = json.loads(dexec("cat /tmp/webhook_payload.json").stdout)
    assert payload["level"] == "warning"
    assert payload["alerts"][0]["code"] == "emmc_life_b"
    assert payload["message"]

    # Webhook failure sets needs_retry and retries on the next check
    dexec("""cat >/usr/bin/wget <<'SH'
#!/bin/sh
printf '%s\\n' "$*" >>/tmp/wget.log
exit 1
SH
chmod +x /usr/bin/wget""")
    write_fixture("/sys/class/block/mmcblk0/device/life_time", "0x0a 0x01")
    before = len(dexec("cat /tmp/wget.log").stdout.splitlines())
    data = helper("check")
    assert data["notification"]["attempted"] is True
    assert data["notification"]["delivered"] is False
    assert read_state()["needs_retry"] is True
    data = helper("check")
    assert data["notification"]["attempted"] is True
    after = len(dexec("cat /tmp/wget.log").stdout.splitlines())
    assert after >= before + 2, (before, after)

    dexec("mv /usr/bin/wget.real /usr/bin/wget")

    # Daemon wrapper runs an immediate check and stops cleanly on SIGTERM
    set_config(url="", script="")
    reset_state()
    proc = subprocess.run(
        ["docker", "exec", CONTAINER, "sh", "-c",
         "STORAGE_HEALTH_SYSROOT=/tmp/fixture /usr/libexec/storage-health daemon >/tmp/daemon.out 2>&1 & p=$!; "
         "sleep 2; test -s /tmp/storage-health/state.json || exit 2; "
         "kill -TERM $p; wait $p"],
        text=True, capture_output=True, timeout=15
    )
    assert proc.returncode == 0, (proc.returncode, proc.stdout, proc.stderr)
    assert read_state()["last_level"] in ("warning", "critical")

    # Optional SMART collector (fake smartctl)
    dexec("sh /tmp/make_fixture.sh /tmp/fixture")
    dexec("cp /tmp/fake-smartctl /usr/sbin/smartctl && chmod 0755 /usr/sbin/smartctl")
    set_config(url="", script="/tmp/notify.sh")
    dexec("rm -f /tmp/notify.log")
    reset_state()

    data = helper("status")
    assert data["overall"]["device_count"] == 6, data["overall"]
    nvme = device_by_id(data, "smart:nvme0n1")
    assert nvme["kind"] == "nvme" and nvme["kind_label"] == "NVMe"
    assert nvme["smart_protocol"] == "NVMe"
    assert nvme["smart_passed"] is True
    assert nvme["wear_percent"] == 80
    assert nvme["wear_source"] == "percentage_used"
    assert nvme["temperature_c"] == 40
    assert nvme["data_written_bytes"] == 2000000 * 512000
    assert nvme["media_errors"] == 0
    ssd = device_by_id(data, "smart:sda")
    assert ssd["kind"] == "ssd" and ssd["kind_label"] == "SATA SSD"
    assert ssd["smart_passed"] is True
    assert ssd["wear_percent"] == 70
    assert ssd["wear_source"] == "SSD_Life_Left"
    assert ssd["reallocated_sectors"] == 2
    assert ssd["reported_uncorrect"] == 1
    assert ssd["crc_errors"] == 3
    assert ssd["data_written_bytes"] == 2000000 * 512
    codes = alert_codes(data)
    assert "smart_wear" in codes and "smart_bad_sectors" in codes and "smart_crc" in codes, codes
    assert data["overall"]["level"] == "warning"
    assert not data.get("hints"), data.get("hints")

    data = helper("check")
    assert data["notification"]["level"] == "warning"
    assert read_state()["baseline"]["smart"]["nvme0n1"]["media_errors"] == 0

    dexec("cp /tmp/smart_nvme_media.json /tmp/smart_nvme.json")
    data = helper("status")
    assert "smart_media_growth" in alert_codes(data), alert_codes(data)
    data = helper("check")
    assert data["notification"]["level"] == "warning"
    assert len(notify_lines()) >= 2

    # SMART temperature threshold
    dexec("cp /tmp/smart_nvme.json /tmp/smart_nvme.orig.json")
    dexec("sed -i 's/\"current\": 40/\"current\": 78/; s/\"temperature\": 40/\"temperature\": 78/' /tmp/smart_nvme.json")
    data = helper("status")
    assert "smart_temp" in alert_codes(data), alert_codes(data)
    nvme = device_by_id(data, "smart:nvme0n1")
    assert nvme["temperature_c"] == 78
    dexec("mv /tmp/smart_nvme.orig.json /tmp/smart_nvme.json")

    print("helper tests PASS")


if __name__ == "__main__":
    main()
