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


def helper_args(args, *, check=True):
    proc = subprocess.run(
        ["docker", "exec", "-e", f"STORAGE_HEALTH_SYSROOT={FIXTURE}", CONTAINER,
         "/usr/libexec/storage-health", *args],
        check=check,
        text=True,
        capture_output=True,
    )
    if proc.returncode != 0:
        raise AssertionError(f"helper {args} failed: {proc.stderr}\n{proc.stdout}")
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise AssertionError(f"invalid json from helper {args}: {proc.stdout}") from exc


def helper(action, *, check=True):
    return helper_args([action], check=check)


def write_fixture(path, value):
    dexec(f"printf '%s\\n' {shquote(value)} > {FIXTURE}{path}")


def shquote(value):
    return "'" + value.replace("'", "'\\''") + "'"


def set_config(script="/tmp/notify.sh", extra=""):
    script_section = ""
    if script:
        script_section = f"""
config channel 'script1'
	option type 'script'
	option enabled '1'
	option path '{script}'
"""
    cfg = f"""config storage-health 'main'
	option enabled '1'
	option interval '3600'
	option warn_percent '70'
	option crit_percent '90'
	option nand_pe_cycles '1000'
	option nand_bad_ratio_warn '2'
	option nand_bad_ratio_crit '5'
	option repeat_interval '60'
	option notify_recovery '1'
{extra}
{script_section}"""
    dexec("cat >/etc/config/storage-health", input_text=cfg)


def reset_state():
    dexec("rm -rf /tmp/storage-health /tmp/notify.log /tmp/wget.log /tmp/channel_payload.json /tmp/mbsmtp.log")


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
    assert [v["name"] for v in ubi["volumes"]] == [
        "ubootenv", "ubootenv2", "recovery", "fit", "rootfs_data"]
    assert all(v["data_bytes"] == v["usable_eb_size"] * v["reserved_ebs"]
               for v in ubi["volumes"])
    assert all("usage_percent" not in v for v in ubi["volumes"])
    assert ubi["filesystems"] == [] and ubi["fs_usage_percent"] is None, ubi
    assert "ubi_vol_usage" not in alert_codes(data), alert_codes(data)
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
    assert data["notification"]["channels"] == 1
    assert len(notify_lines()) == 1
    script_args = notify_lines()[0].split("|")
    assert script_args[0] == "warning" and "Life Time B" in script_args[1], script_args
    assert script_args[2] == "/tmp/storage-health/webhook.json", script_args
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

    # Per-filesystem usage and flash space pressure on eMMC
    dexec("sh /tmp/make_fixture.sh /tmp/fixture")
    dexec("mkdir -p /tmp/fixture/proc")
    dexec("mv /bin/df /bin/df.real")
    dexec("""cat >/bin/df <<'SH'
#!/bin/sh
mp=""
for arg in "$@"; do mp="$arg"; done
while read m t u a; do
	if [ "$m" = "$mp" ]; then
		printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n'
		printf 'fake %s %s %s 0%% %s\n' "$t" "$u" "${a:-$((t-u))}" "$mp"
		exit 0
	fi
done </tmp/fake-df.map
exit 1
SH
chmod +x /bin/df""")
    write_fixture("/proc/mounts",
        "/dev/mmcblk0p1 / ext4 rw 0 0\n"
        "/dev/mmcblk0p2 /data ext4 rw 0 0\n"
        "/dev/mmcblk0p3 /rom squashfs ro 0 0")
    write_fixture("/sys/class/block/mmcblk0/size", "2097152")
    dexec("cat >/tmp/fake-df.map <<'EOF'\n/ 500000 450000\n/data 500000 480000\n/rom 100000 100000\nEOF")
    data = helper("status")
    codes = alert_codes(data)
    assert "fs_usage" in codes and "flash_pressure" in codes, codes
    emmc = device_by_id(data, "emmc:mmcblk0")
    assert emmc["fs_usage_percent"] == 96.0, emmc
    assert emmc["fs_usage_mountpoint"] == "/data", emmc
    assert len(emmc["filesystems"]) == 2, emmc["filesystems"]
    assert emmc["flash_pressure_percent"] > 80, emmc["flash_pressure_percent"]
    fs_alerts = [a for a in emmc["alerts"] if a["code"] == "fs_usage"]
    assert sorted(a["level"] for a in fs_alerts) == ["critical", "warning"], fs_alerts
    fp_alerts = [a for a in emmc["alerts"] if a["code"] == "flash_pressure"]
    assert len(fp_alerts) == 1 and fp_alerts[0]["level"] == "warning", fp_alerts

    # A missing partition reading makes whole-disk pressure incomplete.
    dexec("echo '/data 500000 480000' >/tmp/fake-df.map")
    emmc = device_by_id(helper("status"), "emmc:mmcblk0")
    assert emmc["flash_pressure_percent"] is None, emmc
    assert alert_codes(emmc) == {"fs_usage", "fs_unavailable"}, emmc

    # UBI volumes have no usage metric; capacity ratio never alerts
    dexec("sh /tmp/make_fixture.sh /tmp/fixture")
    write_fixture("/sys/class/ubi/ubi0_4/data_bytes", "40000000")
    data = helper("status")
    assert "ubi_vol_usage" not in alert_codes(data), alert_codes(data)
    ubi = device_by_id(data, "ubi:ubi0")
    assert ubi["health_level"] == "normal", ubi
    assert ubi["filesystems"] == [] and ubi["fs_usage_percent"] is None, ubi

    # Mounted UBIFS on a UBI volume feeds the existing fs_usage check
    dexec("mkdir -p /tmp/fixture/proc")
    write_fixture("/proc/mounts",
        "/dev/ubi0_4 /overlay ubifs rw 0 0\n"
        "/dev/ubi0_2 /rom ubifs ro 0 0")
    dexec("cat >/tmp/fake-df.map <<'EOF'\n/overlay 100000 67000\n/rom 100000 100000\nEOF")
    data = helper("status")
    ubi = device_by_id(data, "ubi:ubi0")
    assert "ubi_vol_usage" not in alert_codes(data), alert_codes(data)
    assert "fs_usage" not in alert_codes(ubi), alert_codes(ubi)
    assert ubi["fs_usage_percent"] == 67.0, ubi
    assert ubi["fs_usage_mountpoint"] == "/overlay", ubi
    assert ubi["fs_usage_source"] == "/dev/ubi0_4", ubi
    assert len(ubi["filesystems"]) == 1, ubi["filesystems"]
    assert ubi["filesystems"][0]["percent"] == 67.0, ubi["filesystems"]
    assert ubi["filesystems"][0]["source"] == "/dev/ubi0_4"
    assert ubi["filesystems"][0]["mountpoint"] == "/overlay"
    assert ubi["filesystems"][0]["fstype"] == "ubifs"

    dexec("cat >/tmp/fake-df.map <<'EOF'\n/overlay 100000 86000\n/rom 100000 100000\nEOF")
    data = helper("status")
    ubi = device_by_id(data, "ubi:ubi0")
    assert ubi["health_level"] == "warning", ubi
    assert [a["code"] for a in ubi["alerts"]] == ["fs_usage"], ubi["alerts"]
    assert ubi["alerts"][0]["level"] == "warning"
    assert ubi["alerts"][0]["params"]["mountpoint"] == "/overlay"

    dexec("cat >/tmp/fake-df.map <<'EOF'\n/overlay 100000 96000\n/rom 100000 100000\nEOF")
    data = helper("status")
    ubi = device_by_id(data, "ubi:ubi0")
    assert ubi["health_level"] == "critical", ubi
    assert any(a["code"] == "fs_usage" and a["level"] == "critical" for a in ubi["alerts"]), ubi["alerts"]
    assert "ubi_vol_usage" not in alert_codes(data), alert_codes(data)

    # Reserved space from the router report is excluded from usable capacity.
    dexec("echo '/overlay 69496 44000 21904' >/tmp/fake-df.map")
    for src in ("ubi0:rootfs_data", "ubi0_4", "ubi:rootfs_data", "/dev/ubi0_4"):
        write_fixture("/proc/mounts", f"{src} /overlay ubifs rw 0 0")
        ubi = device_by_id(helper("status"), "ubi:ubi0")
        assert ubi["fs_usage_source"] == src, ubi
        assert abs(ubi["fs_usage_percent"] - 44000 * 100 / 65904) < 0.001, ubi
        assert ubi["filesystems"][0]["total_bytes"] == 69496 * 1024

    # ubi0_10 must not match ubi0_1. Aliases of the same volume count once.
    write_fixture("/proc/mounts",
        "/dev/ubi0_10 /data ubifs rw 0 0\n"
        "ubi0:data /mnt/data ubifs rw 0 0\n"
        "ubi0:rootfs_data /overlay ubifs rw 0 0")
    dexec("mkdir -p /tmp/fixture/sys/class/ubi/ubi0_10")
    write_fixture("/sys/class/ubi/ubi0_10/name", "data")
    dexec("printf '/data 1000 900\\n/overlay 69496 65000 904\\n' >/tmp/fake-df.map")
    ubi = device_by_id(helper("status"), "ubi:ubi0")
    assert [f["mountpoint"] for f in ubi["filesystems"]] == ["/overlay", "/data"], ubi
    assert [a["level"] for a in ubi["alerts"]] == ["critical", "warning"], ubi

    # A partial sample must still surface a valid critical alert.
    reset_state()
    dexec("echo '/overlay 69496 65000 904' >/tmp/fake-df.map")
    data = helper("check")
    assert data["notification"]["level"] == "critical", data
    assert alert_codes(data) == {"fs_usage", "fs_unavailable"}, data
    previous = read_state()
    dexec("mv /tmp/fixture/proc/mounts /tmp/mounts.saved")
    data = helper("check")
    assert "fs_unavailable" in alert_codes(data) and not data["notification"]["attempted"]
    dexec("mv /tmp/mounts.saved /tmp/fixture/proc/mounts")
    for row in ("", "/overlay 69496 65000 invalid"):
        dexec(f"echo '{row}' >/tmp/fake-df.map")
        data = helper("check")
        assert data["overall"]["level"] == "attention", data
        assert not data["notification"]["attempted"]
        assert read_state()["last_level"] == "critical"
        assert read_state()["last_signature"] == previous["last_signature"]
    dexec("printf '/data 1000 100\\n/overlay 69496 65000 904\\n' >/tmp/fake-df.map")
    assert not helper("check")["notification"]["attempted"]
    dexec("printf '/data 1000 100\\n/overlay 69496 44000 21904\\n' >/tmp/fake-df.map")
    assert helper("check")["notification"]["level"] == "recovery"
    assert not helper("check")["notification"]["attempted"]
    assert len(notify_lines()) == 2

    # Telegram notification
    dexec("sh /tmp/make_fixture.sh /tmp/fixture")
    set_config(script="", extra="""config channel 'telegram1'
\toption type 'telegram'
\toption enabled '1'
\toption token '123456:TESTTOKEN'
\toption chat_id '-1001234567890'""")
    reset_state()
    dexec("if [ -x /usr/bin/curl ]; then mv /usr/bin/curl /usr/bin/curl.real; fi")
    dexec("""mv /usr/bin/wget /usr/bin/wget.real
cat >/usr/bin/wget <<'SH'
#!/bin/sh
printf '%s\\n' "$*" >>/tmp/wget.log
out=""
prev=""
url=""
for arg in "$@"; do
	if [ "$prev" = "-O" ]; then out="$arg"; fi
	case "$arg" in
		--post-file=*) cp "${arg#--post-file=}" /tmp/channel_payload.json ;;
		http*) url="$arg" ;;
	esac
	prev="$arg"
done
case "$url" in
	*api.telegram.org*) [ -n "$out" ] && printf '%s\\n' '{"ok":true}' > "$out" ;;
	*qyapi.weixin.qq.com*) [ -n "$out" ] && printf '%s\\n' '{"errcode":0,"errmsg":"ok"}' > "$out" ;;
	*) [ -n "$out" ] && printf '%s\\n' '{}' > "$out" ;;
esac
exit 0
SH
chmod +x /usr/bin/wget""")
    write_fixture("/sys/class/block/mmcblk0/device/life_time", "0x01 0x08")

    data = helper("check")
    assert data["notification"]["attempted"] is True
    assert data["notification"]["delivered"] is True
    args = dexec("cat /tmp/wget.log").stdout.strip()
    assert "api.telegram.org/bot123456:TESTTOKEN/sendMessage" in args, args
    assert "--post-file=/tmp/storage-health/telegram.json" in args, args
    payload = json.loads(dexec("cat /tmp/channel_payload.json").stdout)
    assert payload["chat_id"] == "-1001234567890"
    assert "[Storage Health] WARNING" in payload["text"], payload["text"]
    assert "Life Time B" in payload["text"], payload["text"]

    # Test channel action (including script channels) and disabled channel behavior
    result = helper_args(["test-channel", "telegram1"])
    assert result["ok"] is True, result
    result = helper_args(["test-channel", "missing"])
    assert result["ok"] is False, result
    set_config(script="", extra="""config channel 'script1'
	option type 'script'
	option enabled '1'
	option path '/tmp/notify.sh'""")
    result = helper_args(["test-channel", "script1"])
    assert result["ok"] is True, result
    set_config(script="", extra="""config channel 'telegram1'
	option type 'telegram'
	option enabled '0'
	option token '123456:TESTTOKEN'
	option chat_id '-1001234567890'""")
    reset_state()
    dexec("rm -f /tmp/wget.log")
    data = helper("check")
    assert data["notification"]["delivered"] is True
    assert data["notification"]["channels"] == 0
    assert dexec("test ! -e /tmp/wget.log").returncode == 0

    # WeCom group bot notification
    set_config(script="", extra="""config channel 'wecom1'
\toption type 'wecom'
\toption enabled '1'
\toption url 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=TESTKEY'""")
    reset_state()
    data = helper("check")
    assert data["notification"]["attempted"] is True
    assert data["notification"]["delivered"] is True
    args = dexec("cat /tmp/wget.log").stdout.strip()
    assert "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=TESTKEY" in args, args
    payload = json.loads(dexec("cat /tmp/channel_payload.json").stdout)
    assert payload["msgtype"] == "text"
    assert "[Storage Health] WARNING" in payload["text"]["content"], payload["text"]["content"]
    assert "Life Time B" in payload["text"]["content"], payload["text"]["content"]

    # Email notification through a sendmail-compatible mbsmtp helper
    dexec("""cat >/usr/bin/mbsmtp <<'SH'
#!/bin/sh
cat >/tmp/mbsmtp.stdin
printf '%s\\n' "$*" >/tmp/mbsmtp.log
exit 0
SH
chmod +x /usr/bin/mbsmtp""")
    set_config(script="", extra="""config channel 'email1'
\toption type 'email'
\toption enabled '1'
\toption from 'sender@example.com'
\toption to 'admin@example.com,ops@example.com'""")
    reset_state()
    data = helper("check")
    assert data["notification"]["attempted"] is True
    assert data["notification"]["delivered"] is True
    assert dexec("cat /tmp/mbsmtp.log").stdout.strip() == "-t -f sender@example.com"
    mail = dexec("cat /tmp/mbsmtp.stdin").stdout
    assert "From: sender@example.com" in mail, mail
    assert "To: admin@example.com,ops@example.com" in mail, mail
    assert "Subject: [Storage Health] WARNING" in mail, mail
    assert "Life Time B" in mail, mail

    # Email notification through msmtp (same sendmail contract)
    dexec("mv /usr/bin/mbsmtp /usr/bin/mbsmtp.saved")
    dexec("""cat >/usr/bin/msmtp <<'SH'
#!/bin/sh
cat >/tmp/mbsmtp.stdin
printf '%s\\n' "$*" >/tmp/mbsmtp.log
exit 0
SH
chmod +x /usr/bin/msmtp""")
    reset_state()
    data = helper("check")
    assert data["notification"]["attempted"] is True
    assert data["notification"]["delivered"] is True
    assert dexec("cat /tmp/mbsmtp.log").stdout.strip() == "-t -f sender@example.com"
    assert "Life Time B" in dexec("cat /tmp/mbsmtp.stdin").stdout
    dexec("mv /usr/bin/mbsmtp.saved /usr/bin/mbsmtp")

    # Generic webhook notification
    set_config(script="", extra="""config channel 'webhook1'
\toption type 'webhook'
\toption enabled '1'
\toption url 'http://example.test/hook'""")
    reset_state()
    data = helper("check")
    assert data["notification"]["attempted"] is True
    assert data["notification"]["delivered"] is True
    assert data["notification"]["channels"] == 1
    args = dexec("cat /tmp/wget.log").stdout.strip()
    assert "http://example.test/hook" in args, args
    assert "--post-file=/tmp/storage-health/webhook.json" in args, args
    payload = json.loads(dexec("cat /tmp/storage-health/webhook.json").stdout)
    assert payload["level"] == "warning"
    assert payload["alerts"][0]["code"] == "emmc_life_b"
    assert payload["message"]

    # HTTP delivery failure sets needs_retry and retries on the next check
    set_config(script="", extra="""config channel 'telegram1'
\toption type 'telegram'
\toption enabled '1'
\toption token '123456:TESTTOKEN'
\toption chat_id '-1001234567890'""")
    dexec("""cat >/usr/bin/wget <<'SH'
#!/bin/sh
printf '%s\\n' "$*" >>/tmp/wget.log
exit 1
SH
chmod +x /usr/bin/wget""")
    write_fixture("/sys/class/block/mmcblk0/device/life_time", "0x0a 0x01")
    reset_state()
    before = 0
    data = helper("check")
    assert data["notification"]["attempted"] is True
    assert data["notification"]["delivered"] is False
    assert read_state()["needs_retry"] is True
    data = helper("check")
    assert data["notification"]["attempted"] is True
    after = len(dexec("cat /tmp/wget.log").stdout.splitlines())
    assert after >= before + 2, (before, after)

    dexec("mv /usr/bin/wget.real /usr/bin/wget")
    dexec("if [ -x /usr/bin/curl.real ]; then mv /usr/bin/curl.real /usr/bin/curl; fi")

    # Daemon wrapper runs an immediate check and stops cleanly on SIGTERM
    set_config(script="")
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
    set_config(script="/tmp/notify.sh")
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

    # USB-SATA bridge: only the SAT retry reports the sleeping disk.
    dexec("mkdir -p /tmp/fixture/sys/devices/usb1/sda && "
          "ln -s /tmp/fixture/sys/devices/usb1/sda /tmp/fixture/sys/class/block/sda/device")
    write_fixture("/sys/class/block/sda/device/model", "Kingston A400")
    write_fixture("/sys/class/block/sda/size", "2000000")
    write_fixture("/proc/mounts", "/dev/sda1 /data ext4 rw 0 0")
    dexec("echo '/data 900000 450000' >/tmp/fake-df.map")
    baseline = read_state()["baseline"]["smart"]["sda"]
    for mode, expected in (
        ({"ata_value": 0, "name": "STANDBY"}, "standby"),  # smartctl 7.5
        ("STANDBY", "standby"),
        ("Sleep", "sleep"),
        ("idle", "idle"),
    ):
        dexec("cat >/tmp/sat-response.json; : >/tmp/sat-probes.log",
              input_text=json.dumps({"power_mode": mode}))
        data = helper("check" if mode == "STANDBY" else "status")
        assert data["overall"]["device_count"] == 6, data["overall"]
        disk = device_by_id(data, "smart:sda")
        assert disk["standby"] is True and disk["note_code"] == "smart_standby", disk
        assert disk["note_arg"] == expected and disk["model"] == "Kingston A400"
        assert disk["health_level"] == "normal" and not disk["alerts"], disk
        assert disk["fs_usage_percent"] == 50 and disk["fs_usage_mountpoint"] == "/data"
        assert all(disk[k] is None for k in (
            "smart_passed", "temperature_c", "power_on_hours", "data_written_bytes",
            "wear_percent", "wear_source", "media_errors", "critical_warning",
            "available_spare", "available_spare_threshold", "unsafe_shutdowns",
            "reallocated_sectors", "pending_sectors", "uncorrectable_sectors",
            "reported_uncorrect", "crc_errors")), disk
        assert dexec("cat /tmp/sat-probes.log").stdout.splitlines() == [
            "-j -n standby -a /tmp/fixture/dev/sda",
            "-j -n standby -d sat -a /tmp/fixture/dev/sda"]
    assert read_state()["baseline"]["smart"]["sda"] == baseline
    dexec("echo '/data 900000 870000' >/tmp/fake-df.map")
    disk = device_by_id(helper("status"), "smart:sda")
    assert alert_codes(disk) == {"fs_usage", "flash_pressure"}, disk
    dexec("echo '{\"power_mode\":\"ACTIVE\"}' >/tmp/sat-response.json")
    assert helper("status")["overall"]["device_count"] == 5
    dexec("cp /tmp/smart_ssd.json /tmp/sat-response.json")
    disk = device_by_id(helper("status"), "smart:sda")
    assert disk["standby"] is False and disk["smart_passed"] is True, disk
    dexec("rm /tmp/sat-response.json /tmp/fixture/sys/class/block/sda/device")

    # HDD filesystem usage (multi-partition) without flash pressure
    dexec("mkdir -p /tmp/fixture/proc")
    write_fixture("/sys/class/block/sda/queue/rotational", "1")
    write_fixture("/proc/mounts",
        "/dev/sda1 /hdd1 ext4 rw 0 0\n"
        "/dev/sda2 /hdd2 ext4 rw 0 0")
    dexec("cat >/tmp/fake-df.map <<'EOF'\n/hdd1 1000000 600000\n/hdd2 1000000 960000\nEOF")
    data = helper("status")
    hdd = device_by_id(data, "smart:sda")
    assert hdd["kind"] == "hdd", hdd
    assert len(hdd["filesystems"]) == 2, hdd["filesystems"]
    assert hdd["fs_usage_percent"] == 96.0, hdd
    assert hdd["fs_usage_mountpoint"] == "/hdd2", hdd
    assert hdd["flash_pressure_percent"] is None, hdd
    hdd_codes = alert_codes(hdd)
    assert "fs_usage" in hdd_codes and "flash_pressure" not in hdd_codes, hdd_codes
    dexec("mv /bin/df.real /bin/df")

    print("helper tests PASS")


if __name__ == "__main__":
    main()
