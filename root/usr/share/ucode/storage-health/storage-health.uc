'use strict';

const fs = require('fs');
const uci = require('uci');

const CONFIG_NAME = 'storage-health';
const STATE_DIR = '/tmp/storage-health';
const STATE_FILE = STATE_DIR + '/state.json';
const WEBHOOK_FILE = STATE_DIR + '/webhook.json';
const SYSROOT = getenv('STORAGE_HEALTH_SYSROOT') || '';

const LEVEL_RANK = { normal: 0, attention: 1, warning: 2, critical: 3 };
const LEVEL_LABEL = { normal: 'Normal', attention: 'Attention', warning: 'Warning', critical: 'Critical' };
const SUGGESTIONS = {
	normal: 'The storage device is healthy. Keep regular backups.',
	attention: 'Monitor wear and reduce high-frequency writes such as logs, downloads, or Docker data.',
	warning: 'Back up configuration and important data soon, and review high-frequency write tasks.',
	critical: 'Back up configuration and important data immediately and prepare to replace or migrate the storage device.'
};

const MID_NAMES = {
	'1': 'Panasonic',
	'2': 'Kingston',
	'5': 'Kingston',
	'112': 'Kingston',
	'159': 'Kingston',
	'3': 'Toshiba/Kioxia',
	'17': 'Toshiba/Kioxia',
	'4': 'SanDisk/Western Digital',
	'69': 'SanDisk/Western Digital',
	'8': 'Fujitsu',
	'9': 'ATP',
	'68': 'ATP',
	'12': 'Macronix',
	'13': 'Winbond',
	'14': 'Phison',
	'15': 'SMI/Silicon Motion',
	'16': 'NEC/Renesas',
	'18': 'GigaStone',
	'19': 'Micron',
	'44': 'Micron',
	'21': 'Samsung',
	'29': 'Toshiba',
	'152': 'Toshiba',
	'39': 'Apacer',
	'45': 'BIWIN',
	'244': 'BIWIN',
	'46': 'GigaDevice',
	'47': 'MMY/Macronix Micro',
	'48': 'Raysun',
	'49': 'Comay',
	'55': 'KingMax',
	'93': 'Swissbit',
	'136': 'FORESEE/Longsys',
	'214': 'FORESEE/Longsys',
	'144': 'SK Hynix',
	'155': 'YMTC',
	'254': 'Micron/Numonyx'
};

const EXT_CSD_REV_LABELS = {
	'0': '1.0', '1': '1.1', '2': '1.2', '3': '1.3',
	'4': '1.4', '5': '1.5', '6': '1.6', '7': '1.7', '8': '1.8'
};
const MMC_VERSION_LABELS = {
	'0': 'MMC 4.0', '1': 'MMC 4.1', '2': 'MMC 4.2', '3': 'MMC 4.3',
	'4': 'MMC 4.4', '5': 'MMC 4.41', '6': 'MMC 4.5', '7': 'MMC 5.0',
	'8': 'MMC 5.1'
};

function spath(p) {
	if (SYSROOT == '' || p == null)
		return p;
	if (p == '/proc/mounts' || substr(p, 0, 5) == '/sys/' || substr(p, 0, 5) == '/dev/')
		return SYSROOT + p;
	return p;
}

function read_text(p) {
	return fs.readfile(spath(p));
}

function read_trim(p) {
	let d = read_text(p);
	return d == null ? null : trim(d);
}

function read_int(p) {
	let s = read_trim(p);
	if (s == null || match(s, /^-?[0-9]+$/) == null)
		return null;
	return int(s);
}

function parse_num_token(tok) {
	if (tok == null)
		return null;
	tok = trim('' + tok);
	if (length(tok) == 0)
		return null;
	if (length(tok) > 2 && (substr(tok, 0, 2) == '0x' || substr(tok, 0, 2) == '0X')) {
		let v = 0;
		for (let i = 2; i < length(tok); i++) {
			let d = index('0123456789abcdef', lc(substr(tok, i, 1)));
			if (d < 0)
				return null;
			v = v * 16 + d;
		}
		return v;
	}
	if (match(tok, /^[0-9]+$/) != null)
		return int(tok);
	return null;
}

function read_token_int(p) {
	return parse_num_token(read_trim(p));
}

function to_int(s, def) {
	if (s == null)
		return def;
	s = trim('' + s);
	if (match(s, /^-?[0-9]+$/) == null)
		return def;
	return int(s);
}

function parse_bool(v, def) {
	if (v == null)
		return def;
	v = lc(trim('' + v));
	if (v == '1' || v == 'true' || v == 'on' || v == 'yes' || v == 'enabled')
		return true;
	if (v == '0' || v == 'false' || v == 'off' || v == 'no' || v == 'disabled')
		return false;
	return def;
}

function shq(s) {
	return "'" + join("'\\''", split('' + s, "'")) + "'";
}

function run_cmd(cmd) {
	let p = fs.popen(cmd, 'r');
	if (p == null)
		return { rc: -1, output: '' };
	let out = p.read('all');
	let rc = p.close();
	return { rc: rc == null ? -1 : rc, output: out == null ? '' : out };
}

function command_exists(path) {
	return fs.access(path, 'x') === true;
}

function find_tool(names) {
	for (let i = 0; i < length(names); i++) {
		if (command_exists(names[i]))
			return names[i];
	}
	return null;
}

function find_tool_in_path(name) {
	let r = run_cmd('command -v ' + shq(name) + ' 2>/dev/null');
	if (r.rc == 0) {
		let p = trim(r.output);
		if (p != '' && command_exists(p))
			return p;
	}
	return null;
}

function pad2(n) {
	return (n < 10 ? '0' : '') + n;
}

function fmt_time(ts) {
	let t = localtime(ts);
	return t.year + '-' + pad2(t.mon) + '-' + pad2(t.mday) + ' ' +
		pad2(t.hour) + ':' + pad2(t.min) + ':' + pad2(t.sec);
}

function base_name(path) {
	if (path == null)
		return '';
	let parts = split(path, '/');
	let last = '';
	for (let i = 0; i < length(parts); i++) {
		if (parts[i] != '')
			last = parts[i];
	}
	return last;
}

function fmt_bytes(bytes) {
	if (bytes == null)
		return 'Unknown';
	if (bytes <= 0)
		return '0 B';
	if (bytes >= 1073741824)
		return sprintf('%.2f GiB', bytes / 1073741824.0);
	if (bytes >= 1048576)
		return sprintf('%.2f MiB', bytes / 1048576.0);
	if (bytes >= 1024)
		return sprintf('%.1f KiB', bytes / 1024.0);
	return sprintf('%d B', bytes);
}

function fmt_capacity(bytes) {
	if (bytes == null || bytes <= 0)
		return 'Unknown';
	let gb = bytes / 1000000000.0;
	let tiers = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
	let best = tiers[0];
	let best_diff = -1;
	for (let i = 0; i < length(tiers); i++) {
		let d = gb - tiers[i];
		if (d < 0)
			d = -d;
		if (best_diff < 0 || d < best_diff) {
			best = tiers[i];
			best_diff = d;
		}
	}
	return sprintf('%.0f GB', best);
}

function channel_str(s, key) {
	let v = s[key];
	return v == null ? '' : trim('' + v);
}

function read_uci_channels(cursor) {
	let channels = [];
	if (cursor == null)
		return channels;
	try {
		cursor.foreach(CONFIG_NAME, 'channel', function(s) {
			let id = s['.name'] != null ? ('' + s['.name']) : '';
			let type = lc(channel_str(s, 'type'));
			if (type != 'webhook' && type != 'telegram' && type != 'wecom' && type != 'email' && type != 'script')
				return;
			let ch = { id: id, type: type, enabled: parse_bool(s.enabled, true) };
			if (type == 'telegram') {
				ch.token = channel_str(s, 'token');
				ch.chat_id = channel_str(s, 'chat_id');
			} else if (type == 'email') {
				ch.from = channel_str(s, 'from');
				ch.to = channel_str(s, 'to');
			} else if (type == 'script') {
				ch.path = channel_str(s, 'path');
			} else {
				ch.url = channel_str(s, 'url');
			}
			channels[length(channels)] = ch;
		});
	} catch (e) {}
	return channels;
}

function load_config() {
	let c = {
		enabled: true,
		interval: 3600,
		warn_percent: 75,
		crit_percent: 95,
		usage_warn_percent: 85,
		usage_crit_percent: 95,
		flash_warn_percent: 80,
		flash_crit_percent: 90,
		temp_warn_c: 60,
		temp_crit_c: 75,
		nand_pe_cycles: 0,
		nand_bad_ratio_warn: 2,
		nand_bad_ratio_crit: 5,
		repeat_interval: 86400,
		channels: [],
		notify_recovery: true
	};
	let cursor = null;
	try { cursor = uci.cursor(); } catch (e) { cursor = null; }

	function get(opt) {
		if (cursor == null)
			return null;
		let v = null;
		try { v = cursor.get(CONFIG_NAME, 'main', opt); } catch (e) { v = null; }
		return v;
	}

	c.enabled = parse_bool(get('enabled'), true);
	c.interval = to_int(get('interval'), 3600);
	if (c.interval < 10)
		c.interval = 3600;

	c.warn_percent = to_int(get('warn_percent'), 75);
	if (c.warn_percent < 1 || c.warn_percent > 99)
		c.warn_percent = 75;
	c.crit_percent = to_int(get('crit_percent'), 95);
	if (c.crit_percent <= c.warn_percent || c.crit_percent > 100)
		c.crit_percent = c.warn_percent + 5 > 100 ? 100 : c.warn_percent + 5;
	if (c.crit_percent <= c.warn_percent)
		c.warn_percent = c.crit_percent - 1;

	c.usage_warn_percent = to_int(get('usage_warn_percent'), 85);
	if (c.usage_warn_percent < 1 || c.usage_warn_percent > 99)
		c.usage_warn_percent = 85;
	c.usage_crit_percent = to_int(get('usage_crit_percent'), 95);
	if (c.usage_crit_percent <= c.usage_warn_percent || c.usage_crit_percent > 100)
		c.usage_crit_percent = c.usage_warn_percent + 5 > 100 ? 100 : c.usage_warn_percent + 5;
	if (c.usage_crit_percent <= c.usage_warn_percent)
		c.usage_warn_percent = c.usage_crit_percent - 1;

	c.flash_warn_percent = to_int(get('flash_warn_percent'), 80);
	if (c.flash_warn_percent < 1 || c.flash_warn_percent > 99)
		c.flash_warn_percent = 80;
	c.flash_crit_percent = to_int(get('flash_crit_percent'), 90);
	if (c.flash_crit_percent <= c.flash_warn_percent || c.flash_crit_percent > 100)
		c.flash_crit_percent = c.flash_warn_percent + 5 > 100 ? 100 : c.flash_warn_percent + 5;
	if (c.flash_crit_percent <= c.flash_warn_percent)
		c.flash_warn_percent = c.flash_crit_percent - 1;

	c.temp_warn_c = to_int(get('temp_warn_c'), 60);
	if (c.temp_warn_c < 0 || c.temp_warn_c > 150)
		c.temp_warn_c = 60;
	c.temp_crit_c = to_int(get('temp_crit_c'), 75);
	if (c.temp_crit_c <= c.temp_warn_c || c.temp_crit_c > 150)
		c.temp_crit_c = c.temp_warn_c + 5 > 150 ? 150 : c.temp_warn_c + 5;
	if (c.temp_crit_c <= c.temp_warn_c)
		c.temp_warn_c = c.temp_crit_c - 1;

	c.nand_pe_cycles = to_int(get('nand_pe_cycles'), 0);
	if (c.nand_pe_cycles < 0)
		c.nand_pe_cycles = 0;

	c.nand_bad_ratio_warn = to_int(get('nand_bad_ratio_warn'), 2);
	if (c.nand_bad_ratio_warn < 0 || c.nand_bad_ratio_warn > 100)
		c.nand_bad_ratio_warn = 2;
	c.nand_bad_ratio_crit = to_int(get('nand_bad_ratio_crit'), 5);
	if (c.nand_bad_ratio_crit <= c.nand_bad_ratio_warn || c.nand_bad_ratio_crit > 100)
		c.nand_bad_ratio_crit = c.nand_bad_ratio_warn < 100 ? c.nand_bad_ratio_warn + 1 : 100;

	c.repeat_interval = to_int(get('repeat_interval'), 86400);
	if (c.repeat_interval < 60)
		c.repeat_interval = 60;

	c.channels = read_uci_channels(cursor);
	c.notify_recovery = parse_bool(get('notify_recovery'), true);

	return c;
}

function read_state() {
	let txt = fs.readfile(STATE_FILE);
	if (txt == null)
		return {};
	let st = null;
	try { st = json(txt); } catch (e) { st = null; }
	if (st == null || type(st) != 'object')
		return {};
	return st;
}

function ensure_state_dir() {
	if (fs.access(STATE_DIR, 'f') !== true)
		fs.mkdir(STATE_DIR, 0o700);
}

function write_state(st) {
	ensure_state_dir();
	fs.writefile(STATE_FILE, sprintf('%J\n', st));
}

function public_alert_state(st) {
	let s = st || {};
	return {
		last_level: s.last_level || 'normal',
		last_sent: s.last_sent ? int(s.last_sent) : 0,
		last_alert_at: s.last_alert_at ? int(s.last_alert_at) : 0,
		last_alert_level: s.last_alert_level || ''
	};
}

function life_from_code(code) {
	if (code == null)
		return { code: null, raw: 'Unknown', range: 'Unknown', percent: 0, known: false };
	if (code >= 1 && code <= 10)
		return {
			code: code,
			raw: sprintf('0x%02x', code),
			range: sprintf('%d%%-%d%%', (code - 1) * 10, code * 10),
			percent: 5 + (code - 1) * 10,
			known: true
		};
	if (code == 11)
		return { code: code, raw: '0x0b', range: 'Beyond design life', percent: 100, known: true };
	return { code: code, raw: sprintf('0x%02x', code), range: 'Unknown', percent: 0, known: false };
}

function pre_eol_from_code(code) {
	if (code == 1)
		return { code: 1, raw: '0x01', status: 'Normal', known: true };
	if (code == 2)
		return { code: 2, raw: '0x02', status: 'Warning', known: true };
	if (code == 3)
		return { code: 3, raw: '0x03', status: 'Critical', known: true };
	if (code == null)
		return { code: null, raw: 'Unknown', status: 'Unknown', known: false };
	return { code: code, raw: sprintf('0x%02x', code), status: 'Unknown', known: false };
}

function ext_csd_label(rev) {
	let k = '' + rev;
	return exists(EXT_CSD_REV_LABELS, k) ? EXT_CSD_REV_LABELS[k] : 'Unknown';
}

function mmc_version_label(rev) {
	let k = '' + rev;
	return exists(MMC_VERSION_LABELS, k) ? MMC_VERSION_LABELS[k] : 'Unknown';
}

function source_belongs_to_dev(src, devname) {
	if (src == '/dev/' + devname)
		return true;
	let prefix = '/dev/' + devname + 'p';
	if (substr(src, 0, length(prefix)) == prefix) {
		let tail = substr(src, length(prefix));
		if (length(tail) > 0 && match(tail, /^[0-9]+$/) != null)
			return true;
	}
	let plain = '/dev/' + devname;
	if (substr(src, 0, length(plain)) == plain) {
		let tail = substr(src, length(plain));
		if (length(tail) > 0 && match(tail, /^[0-9]+$/) != null)
			return true;
	}
	return false;
}

function read_mounts() {
	let data = fs.readfile(spath('/proc/mounts'));
	if (data == null || trim(data) == '')
		return null;
	let out = [];
	let lines = split(data, '\n');
	for (let i = 0; i < length(lines); i++) {
		let line = trim(lines[i]);
		if (line == '')
			continue;
		let f = split(line, /[ \t]+/);
		if (length(f) < 2)
			continue;
		out[length(out)] = {
			source: f[0],
			mountpoint: f[1],
			fstype: length(f) > 2 ? f[2] : '',
			options: length(f) > 3 ? f[3] : ''
		};
	}
	return out;
}

function df_usage(mountpoint) {
	let r = run_cmd('df -kP ' + shq(mountpoint) + ' 2>/dev/null');
	if (r.rc != 0)
		return null;
	let lines = split(r.output, '\n');
	for (let i = 0; i < length(lines); i++) {
		let line = trim(lines[i]);
		if (line == '' || match(line, /^Filesystem/) != null)
			continue;
		let f = split(line, /[ \t]+/);
		if (length(f) >= 6 && match(f[1], /^[0-9]+$/) != null &&
			match(f[2], /^[0-9]+$/) != null && match(f[3], /^-?[0-9]+$/) != null) {
			let available = int(f[3]);
			return { total_kb: int(f[1]), used_kb: int(f[2]), available_kb: available > 0 ? available : 0 };
		}
	}
	return null;
}

function usage_percent_from_bytes(used, total) {
	if (used == null || total == null || total <= 0 || used < 0)
		return null;
	let pct = used * 100.0 / total;
	if (pct > 100.0)
		pct = 100.0;
	return pct;
}


function source_matches_dev(src, devname) {
	if (source_belongs_to_dev(src, devname))
		return true;
	if (src == '/dev/root') {
		let rp = fs.realpath(spath('/dev/root'));
		if (rp != null) {
			let base = rp;
			let slash = rindex(base, '/');
			if (slash >= 0)
				base = substr(base, slash + 1);
			if (source_belongs_to_dev('/dev/' + base, devname))
				return true;
		}
	}
	return false;
}

function sort_fs_usage(fslist) {
	for (let i = 0; i < length(fslist); i++) {
		for (let j = i + 1; j < length(fslist); j++) {
			if (fslist[j].percent > fslist[i].percent ||
				(fslist[j].percent == fslist[i].percent && fslist[j].mountpoint < fslist[i].mountpoint)) {
				let t = fslist[i];
				fslist[i] = fslist[j];
				fslist[j] = t;
			}
		}
	}
	return fslist;
}

// One helper invocation collects one snapshot for all storage devices.
const mounts = read_mounts();

function collect_fs_usage(devname, errors, volumes) {
	let out = [];
	if (mounts == null) {
		errors[length(errors)] = '/proc/mounts';
		return out;
	}

	// UBI volume IDs are exact identifiers, never partition prefixes.
	let aliases = {};
	for (let i = 0; volumes != null && i < length(volumes); i++) {
		let v = volumes[i];
		aliases['/dev/' + v.id] = v.id;
		aliases[v.id] = v.id;
		aliases[devname + ':' + v.name] = v.id;
		if (devname == 'ubi0')
			aliases['ubi:' + v.name] = v.id;
	}
	function source_key(src) {
		if (volumes != null)
			return aliases[src];
		return source_matches_dev(src, devname) ? src : null;
	}

	let loop_names = {};
	let block_dir = fs.lsdir(spath('/sys/class/block'));
	if (block_dir != null) {
		for (let i = 0; i < length(block_dir); i++) {
			let nm = block_dir[i];
			if (match(nm, /^loop[0-9]+$/) == null)
				continue;
			let backing = read_trim('/sys/class/block/' + nm + '/loop/backing_file');
			if (backing == null || backing == '')
				continue;
			if (substr(backing, 0, 1) != '/')
				backing = '/' + backing;
			let best_mnt = null;
			let best_len = -1;
			for (let j = 0; j < length(mounts); j++) {
				let mp = mounts[j].mountpoint;
				if (substr(backing, 0, length(mp)) != mp)
					continue;
				if (length(mp) > best_len) {
					best_len = length(mp);
					best_mnt = mounts[j];
				}
			}
			if (best_mnt != null && source_key(best_mnt.source) != null)
				loop_names[nm] = true;
		}
	}

	let chosen = {};
	for (let i = 0; i < length(mounts); i++) {
		let m = mounts[i];
		let opts = ',' + (m.options != null ? m.options : '') + ',';
		if (index(opts, ',ro,') >= 0)
			continue;
		let src = m.source;
		let key = source_key(src);
		if (key == null && substr(src, 0, 5) == '/dev/' && loop_names[substr(src, 5)] === true)
			key = src;
		if (key == null)
			continue;
		if (!exists(chosen, key) || length(m.mountpoint) < length(chosen[key].mountpoint))
			chosen[key] = m;
	}

	for (let key in chosen) {
		let m = chosen[key];
		let u = df_usage(m.mountpoint);
		// Reserved blocks are not available to ordinary writers.
		let pct = u == null ? null : usage_percent_from_bytes(u.used_kb, u.used_kb + u.available_kb);
		if (pct == null || u.total_kb <= 0) {
			errors[length(errors)] = m.mountpoint;
			continue;
		}
		out[length(out)] = {
			source: m.source,
			mountpoint: m.mountpoint,
			fstype: m.fstype,
			used_bytes: u.used_kb * 1024,
			total_bytes: u.total_kb * 1024,
			percent: pct
		};
	}

	return sort_fs_usage(out);
}

function sum_fs_used(fslist) {
	if (fslist == null)
		return null;
	let total = 0;
	let found = false;
	for (let i = 0; i < length(fslist); i++) {
		if (fslist[i].used_bytes != null) {
			total += fslist[i].used_bytes;
			found = true;
		}
	}
	return found ? total : null;
}

function worst_fs(fslist) {
	if (fslist == null || length(fslist) == 0)
		return null;
	return fslist[0];
}

function parse_mmc_utils(output) {
	let res = {
		ext_csd_rev: null,
		mmc_version: null,
		life_a: null,
		life_b: null,
		pre_eol: null
	};
	let lines = split(output, '\n');
	for (let i = 0; i < length(lines); i++) {
		let line = lines[i];
		let m = match(line, /Extended CSD rev\s+([^ ]+)\s*\(([^)]*)\)/);
		if (m != null) {
			res.ext_csd_rev = m[1];
			res.mmc_version = m[2];
		}
		m = match(line, /EXT_CSD_DEVICE_LIFE_TIME_EST_TYP_A[^:]*:\s*(0x[0-9A-Fa-f]+)/);
		if (m != null)
			res.life_a = parse_num_token(m[1]);
		m = match(line, /EXT_CSD_DEVICE_LIFE_TIME_EST_TYP_B[^:]*:\s*(0x[0-9A-Fa-f]+)/);
		if (m != null)
			res.life_b = parse_num_token(m[1]);
		m = match(line, /EXT_CSD_PRE_EOL_INFO[^:]*:\s*(0x[0-9A-Fa-f]+)/);
		if (m != null)
			res.pre_eol = parse_num_token(m[1]);
	}
	return res;
}

function read_debugfs_extcsd(sys_name) {
	let card_id = '';
	let real = fs.realpath(spath('/sys/class/block/' + sys_name + '/device'));
	if (real != null)
		card_id = base_name(real);
	let paths = [];
	if (card_id != '')
		paths = fs.glob(spath('/sys/kernel/debug/mmc*/' + card_id + '/ext_csd'));
	if (length(paths) == 0)
		paths = fs.glob(spath('/sys/kernel/debug/mmc*/*/ext_csd'));
	for (let i = 0; i < length(paths); i++) {
		let raw = fs.readfile(paths[i]);
		if (raw == null)
			continue;
		let hex = join('', split(raw, /[ \t\r\n]+/));
		if (length(hex) < 386)
			continue;
		let rev_byte = parse_num_token('0x' + substr(hex, 384, 2));
		if (rev_byte == null)
			continue;
		return {
			rev_byte: rev_byte,
			path: paths[i],
			rev_label: ext_csd_label(rev_byte),
			mmc_version: mmc_version_label(rev_byte)
		};
	}
	return null;
}

function add_alert(dev, level, code, text, params) {
	dev.alerts[length(dev.alerts)] = { level: level, code: code, text: text, params: params != null ? params : {} };
	if (LEVEL_RANK[level] > LEVEL_RANK[dev.health_level])
		dev.health_level = level;
}

function finalize_device(dev) {
	dev.health_label = LEVEL_LABEL[dev.health_level] || 'Unknown';
	dev.suggestion = SUGGESTIONS[dev.health_level] || '';
}

function add_life_alert(dev, label, info, cfg, code_a) {
	if (!info.known)
		return;
	let pct = info.percent;
	let level = null;
	if (pct >= cfg.crit_percent)
		level = 'critical';
	else if (pct >= cfg.warn_percent)
		level = 'warning';
	else if (pct >= 55)
		level = 'attention';
	if (level == null)
		return;
	let threshold = level == 'critical' ? cfg.crit_percent : (level == 'warning' ? cfg.warn_percent : 55);
	let slot = code_a ? 'A' : 'B';
	let msg = sprintf('Life Time %s estimate %s (about %d%%), reached %s threshold %d%%',
		slot, info.range, pct, LEVEL_LABEL[level], threshold);
	add_alert(dev, level, code_a ? 'emmc_life_a' : 'emmc_life_b', msg,
		{ slot: slot, percent: pct, threshold: threshold });
}

function add_flash_pressure_alert(dev, pct, cfg) {
	if (pct == null)
		return;
	let p = { percent: pct };
	if (pct >= cfg.flash_crit_percent) {
		p.threshold = cfg.flash_crit_percent;
		add_alert(dev, 'critical', 'flash_pressure',
			sprintf('Flash space pressure %.1f%% reached critical threshold %s%%', pct, cfg.flash_crit_percent), p);
	} else if (pct >= cfg.flash_warn_percent) {
		p.threshold = cfg.flash_warn_percent;
		add_alert(dev, 'warning', 'flash_pressure',
			sprintf('Flash space pressure %.1f%% reached warning threshold %s%%', pct, cfg.flash_warn_percent), p);
	}
}

function add_fs_usage_alerts(dev, cfg, errors) {
	for (let i = 0; i < length(errors); i++)
		add_alert(dev, 'attention', 'fs_unavailable',
			'Unable to read filesystem usage for ' + errors[i], { mountpoint: errors[i] });
	let fslist = dev.filesystems;
	if (fslist == null)
		return;
	for (let i = 0; i < length(fslist); i++) {
		let fs = fslist[i];
		if (fs.percent == null)
			continue;
		let p = {
			mountpoint: fs.mountpoint,
			source: fs.source,
			percent: fs.percent
		};
		if (fs.percent >= cfg.usage_crit_percent) {
			p.threshold = cfg.usage_crit_percent;
			add_alert(dev, 'critical', 'fs_usage',
				sprintf('Filesystem %s (%s) usage %.1f%% reached critical threshold %s%%',
					fs.mountpoint, fs.source, fs.percent, cfg.usage_crit_percent), p);
		} else if (fs.percent >= cfg.usage_warn_percent) {
			p.threshold = cfg.usage_warn_percent;
			add_alert(dev, 'warning', 'fs_usage',
				sprintf('Filesystem %s (%s) usage %.1f%% reached warning threshold %s%%',
					fs.mountpoint, fs.source, fs.percent, cfg.usage_warn_percent), p);
		}
	}
}

function add_temp_alerts(dev, cfg) {
	if (dev.temperature_c == null)
		return;
	let t = int(dev.temperature_c);
	if (t >= cfg.temp_crit_c)
		add_alert(dev, 'critical', 'smart_temp',
			sprintf('SMART temperature %d C reached critical threshold %s C', t, cfg.temp_crit_c),
			{ temp: t, threshold: cfg.temp_crit_c });
	else if (t >= cfg.temp_warn_c)
		add_alert(dev, 'warning', 'smart_temp',
			sprintf('SMART temperature %d C reached warning threshold %s C', t, cfg.temp_warn_c),
			{ temp: t, threshold: cfg.temp_warn_c });
}

function collect_emmc(cfg, state, nextBaseline) {
	let list = fs.lsdir(spath('/sys/class/block'));
	if (list == null)
		return [];
	let devs = [];
	let mmc_bin = find_tool(['/sbin/mmc', '/usr/sbin/mmc', '/bin/mmc', '/usr/bin/mmc']);
	if (mmc_bin == null)
		mmc_bin = find_tool_in_path('mmc');

	for (let i = 0; i < length(list); i++) {
		let name = list[i];
		if (match(name, /^mmcblk[0-9]+$/) == null)
			continue;

		let sysbase = '/sys/class/block/' + name;
		let devbase = sysbase + '/device';
		let card_type = read_trim(devbase + '/type');
		let life_txt = read_trim(devbase + '/life_time');
		let pre_txt = read_trim(devbase + '/pre_eol_info');
		if (card_type != null && card_type != 'MMC' && life_txt == null && pre_txt == null)
			continue;

		let life_a_code = null;
		let life_b_code = null;
		if (life_txt != null) {
			let toks = split(life_txt, /[ \t]+/);
			if (length(toks) >= 1)
				life_a_code = parse_num_token(toks[0]);
			if (length(toks) >= 2)
				life_b_code = parse_num_token(toks[1]);
		}
		let pre_code = pre_txt == null ? null : parse_num_token(pre_txt);

		let raw_output = '';
		let mmc_parsed = null;
		let devnode = spath('/dev/' + name);
		if (mmc_bin != null && fs.access(devnode, 'f') === true) {
			let r = run_cmd(shq(mmc_bin) + ' extcsd read ' + shq(devnode) + ' 2>&1');
			raw_output = r.output;
			if (r.rc == 0)
				mmc_parsed = parse_mmc_utils(r.output);
		}
		if (mmc_parsed != null) {
			if (life_a_code == null)
				life_a_code = mmc_parsed.life_a;
			if (life_b_code == null)
				life_b_code = mmc_parsed.life_b;
			if (pre_code == null)
				pre_code = mmc_parsed.pre_eol;
		}

		let ext_rev = mmc_parsed != null ? mmc_parsed.ext_csd_rev : null;
		let mmc_ver = mmc_parsed != null ? mmc_parsed.mmc_version : null;
		if (ext_rev == null || mmc_ver == null) {
			let dbg = read_debugfs_extcsd(name);
			if (dbg != null) {
				if (ext_rev == null)
					ext_rev = dbg.rev_label;
				if (mmc_ver == null)
					mmc_ver = dbg.mmc_version;
				if (raw_output == '')
					raw_output = dbg.path + ': EXT_CSD rev ' + dbg.rev_label + ' (' + dbg.mmc_version + ')';
			}
		}
		if (ext_rev == null)
			ext_rev = 'Unknown';
		if (mmc_ver == null)
			mmc_ver = 'Unknown';

		if (raw_output == '')
			raw_output = devbase + '/life_time: ' + (life_txt == null ? 'N/A' : life_txt) +
				'\n' + devbase + '/pre_eol_info: ' + (pre_txt == null ? 'N/A' : pre_txt);

		let mid_raw = read_trim(devbase + '/manfid');
		let mid_val = mid_raw == null ? null : parse_num_token(mid_raw);
		let mid_display = mid_raw == null ? 'Unknown' : mid_raw;
		let manufacturer = 'Unknown';
		if (mid_val != null) {
			let key = '' + mid_val;
			if (exists(MID_NAMES, key))
				manufacturer = MID_NAMES[key];
			mid_display = sprintf('0x%02x', mid_val);
		}
		let model = read_trim(devbase + '/name');
		if (model == null || model == '')
			model = 'Unknown';

		let sectors = read_int(sysbase + '/size');
		let bytes = sectors == null ? null : sectors * 512;
		let fs_errors = [];
		let fslist = collect_fs_usage(name, fs_errors);
		let worst = worst_fs(fslist);
		let used_bytes = length(fs_errors) ? null : sum_fs_used(fslist);
		let flash_pct = usage_percent_from_bytes(used_bytes, bytes);

		let life_a = life_from_code(life_a_code);
		let life_b = life_from_code(life_b_code);
		let pre_eol = pre_eol_from_code(pre_code);

		let dev = {
			id: 'emmc:' + name,
			kind: 'emmc',
			kind_label: 'eMMC',
			name: '/dev/' + name,
			sys_name: name,
			manufacturer: manufacturer,
			model: model,
			mid: mid_display,
			capacity: fmt_capacity(bytes),
			used: used_bytes == null ? 'Unknown' : fmt_bytes(used_bytes),
			usable: fmt_bytes(bytes),
			filesystems: fslist,
			fs_usage_percent: worst != null ? worst.percent : null,
			fs_usage_mountpoint: worst != null ? worst.mountpoint : null,
			fs_usage_source: worst != null ? worst.source : null,
			flash_pressure_percent: flash_pct,
			mmc_version: mmc_ver,
			ext_csd_rev: ext_rev,
			life_a_raw: life_a.raw,
			life_a_range: life_a.range,
			life_a_percent: life_a.percent,
			life_a_known: life_a.known,
			life_b_raw: life_b.raw,
			life_b_range: life_b.range,
			life_b_percent: life_b.percent,
			life_b_known: life_b.known,
			pre_eol_raw: pre_eol.raw,
			pre_eol_status: pre_eol.status,
			pre_eol_code: pre_eol.code,
			health_level: 'normal',
			health_label: 'Normal',
			suggestion: '',
			alerts: [],
			raw_output: raw_output,
			telemetry_missing: (life_txt == null && pre_txt == null && mmc_parsed == null),
			note_code: null,
			note_arg: null,
			note: null
		};

		if (life_a.known)
			add_life_alert(dev, 'Life Time A', life_a, cfg, true);
		if (life_b.known)
			add_life_alert(dev, 'Life Time B', life_b, cfg, false);
		if (pre_eol.code == 3)
			add_alert(dev, 'critical', 'emmc_pre_eol',
				'Pre EOL status is critical (0x03); the eMMC is near end of life', { code: 3 });
		else if (pre_eol.code == 2)
			add_alert(dev, 'warning', 'emmc_pre_eol',
				'Pre EOL status is warning (0x02); the eMMC is approaching end of life', { code: 2 });
		add_flash_pressure_alert(dev, flash_pct, cfg);
		add_fs_usage_alerts(dev, cfg, fs_errors);
		if (dev.telemetry_missing) {
			dev.note_code = 'emmc_telemetry_missing';
			dev.note = 'eMMC life time data is unavailable (kernel sysfs fields missing and mmc-utils not installed).';
		}

		finalize_device(dev);
		devs[length(devs)] = dev;
	}
	return devs;
}

function read_mtd_entries() {
	let list = fs.lsdir(spath('/sys/class/mtd'));
	let res = [];
	if (list == null)
		return res;
	for (let i = 0; i < length(list); i++) {
		let nm = list[i];
		if (match(nm, /^mtd[0-9]+$/) == null)
			continue;
		let base = '/sys/class/mtd/' + nm;
		let ecc_fail = read_int(base + '/ecc_failures');
		if (ecc_fail == null)
			ecc_fail = read_int(base + '/ecc_failed');
		res[length(res)] = {
			num: int(substr(nm, 3)),
			name: read_trim(base + '/name') || nm,
			type: read_trim(base + '/type') || 'unknown',
			size: read_int(base + '/size'),
			erasesize: read_int(base + '/erasesize'),
			writesize: read_int(base + '/writesize'),
			bad_blocks: read_int(base + '/bad_blocks'),
			bbt_blocks: read_int(base + '/bbt_blocks'),
			ecc_failures: ecc_fail,
			corrected_bits: read_int(base + '/corrected_bits'),
			ecc_strength: read_int(base + '/ecc_strength'),
			bitflip_threshold: read_int(base + '/bitflip_threshold'),
			offset: read_int(base + '/offset'),
			flags: read_token_int(base + '/flags')
		};
	}
	return res;
}

function read_ubi_entries() {
	let list = fs.lsdir(spath('/sys/class/ubi'));
	let res = [];
	if (list == null)
		return res;
	for (let i = 0; i < length(list); i++) {
		let nm = list[i];
		if (match(nm, /^ubi[0-9]+$/) == null)
			continue;
		let base = '/sys/class/ubi/' + nm;
		let entry = {
			name: nm,
			mtd_num: read_int(base + '/mtd_num'),
			bad_peb_count: read_int(base + '/bad_peb_count'),
			reserved_for_bad: read_int(base + '/reserved_for_bad'),
			max_ec: read_int(base + '/max_ec'),
			total_eraseblocks: read_int(base + '/total_eraseblocks'),
			avail_eraseblocks: read_int(base + '/avail_eraseblocks'),
			eraseblock_size: read_int(base + '/eraseblock_size'),
			min_io_size: read_int(base + '/min_io_size'),
			ro_mode: read_int(base + '/ro_mode'),
			volumes_count: read_int(base + '/volumes_count'),
			volumes: []
		};
		for (let j = 0; j < length(list); j++) {
			let vnm = list[j];
			if (match(vnm, /^ubi[0-9]+_[0-9]+$/) == null)
				continue;
			if (substr(vnm, 0, length(nm) + 1) != nm + '_')
				continue;
			let vbase = '/sys/class/ubi/' + vnm;
			entry.volumes[length(entry.volumes)] = {
				id: vnm,
				name: read_trim(vbase + '/name') || vnm,
				type: read_trim(vbase + '/type') || 'unknown',
				corrupted: read_int(vbase + '/corrupted'),
				data_bytes: read_int(vbase + '/data_bytes'),
				usable_eb_size: read_int(vbase + '/usable_eb_size'),
				reserved_ebs: read_int(vbase + '/reserved_ebs')
			};
		}
		res[length(res)] = entry;
	}
	return res;
}

function mtd_type_category(t) {
	if (t == 'nand' || t == 'mlc-nand')
		return 'nand';
	if (t == 'nor')
		return 'nor';
	return null;
}

function mtd_type_label(t) {
	if (t == 'mlc-nand')
		return 'MLC NAND';
	if (t == 'nand')
		return 'NAND';
	if (t == 'nor')
		return 'NOR';
	return t == null ? 'Unknown' : t;
}

function check_mtd_stats(dev, mtd, state, nextBaseline) {
	let key = 'mtd' + mtd.num;
	let prev = (state.baseline && state.baseline.mtd && exists(state.baseline.mtd, key)) ? state.baseline.mtd[key] : null;
	let bad = mtd.bad_blocks == null ? 0 : mtd.bad_blocks;
	let eccf = mtd.ecc_failures == null ? 0 : mtd.ecc_failures;

	if (prev != null) {
		if (prev.bad_blocks != null && bad > prev.bad_blocks)
			add_alert(dev, 'warning', 'mtd_bad_growth',
				sprintf('MTD %s (mtd%d) bad block count increased: %d -> %d', mtd.name, mtd.num, prev.bad_blocks, bad),
				{ name: mtd.name, num: mtd.num, prev: prev.bad_blocks, cur: bad });
		if (prev.ecc_failures != null && eccf > prev.ecc_failures)
			add_alert(dev, 'warning', 'mtd_ecc_growth',
				sprintf('MTD %s (mtd%d) uncorrectable ECC errors increased: %d -> %d', mtd.name, mtd.num, prev.ecc_failures, eccf),
				{ name: mtd.name, num: mtd.num, prev: prev.ecc_failures, cur: eccf });
	}
	if (eccf > 0 && (prev == null || prev.ecc_failures == null || eccf <= prev.ecc_failures))
		add_alert(dev, 'warning', 'mtd_ecc_failure',
			sprintf('MTD %s (mtd%d) reported %d uncorrectable ECC error(s)', mtd.name, mtd.num, eccf),
			{ name: mtd.name, num: mtd.num, count: eccf });

	if (nextBaseline != null) {
		if (nextBaseline.mtd == null)
			nextBaseline.mtd = {};
		nextBaseline.mtd[key] = { bad_blocks: bad, ecc_failures: eccf };
	}
}

function collect_ubi(cfg, state, nextBaseline, mtdByNum) {
	let ubis = read_ubi_entries();
	let devs = [];
	let usedMtd = {};
	for (let i = 0; i < length(ubis); i++) {
		let u = ubis[i];
		let mtd = null;
		if (u.mtd_num != null && exists(mtdByNum, '' + u.mtd_num))
			mtd = mtdByNum['' + u.mtd_num];
		if (mtd != null)
			usedMtd['' + mtd.num] = true;

		let cat = mtd == null ? null : mtd_type_category(mtd.type);
		let kind = cat == 'nor' ? 'nor' : (cat == 'nand' ? 'nand' : 'ubi');
		let kind_label = kind == 'nor' ? 'NOR / UBI' : (kind == 'nand' ? 'NAND / UBI' : 'UBI');

		let good = u.total_eraseblocks;
		let bad = u.bad_peb_count == null ? 0 : u.bad_peb_count;
		let total_pebs = (good == null ? 0 : good) + bad;
		let bad_ratio = total_pebs > 0 ? bad * 100.0 / total_pebs : 0;
		let reserve = u.reserved_for_bad == null ? 0 : u.reserved_for_bad;
		let wear = (cfg.nand_pe_cycles > 0 && u.max_ec != null) ? u.max_ec * 100.0 / cfg.nand_pe_cycles : null;
		let fs_errors = [];
		let fslist = collect_fs_usage(u.name, fs_errors, u.volumes);
		let worst_fs_entry = worst_fs(fslist);

		let dev = {
			id: 'ubi:' + u.name,
			kind: kind,
			kind_label: kind_label,
			name: u.name,
			ubi_name: u.name,
			mtd_num: mtd == null ? u.mtd_num : mtd.num,
			mtd_name: mtd == null ? 'Unknown' : mtd.name,
			mtd_type: mtd == null ? null : mtd.type,
			mtd_type_label: mtd == null ? 'Unknown' : mtd_type_label(mtd.type),
			capacity: fmt_bytes(mtd == null ? null : mtd.size),
			eraseblock: fmt_bytes(u.eraseblock_size != null ? u.eraseblock_size : (mtd == null ? null : mtd.erasesize)),
			total_eraseblocks: good,
			avail_eraseblocks: u.avail_eraseblocks,
			bad_peb_count: bad,
			reserved_for_bad: reserve,
			bad_peb_ratio: bad_ratio,
			max_ec: u.max_ec,
			wear_percent: wear,
			wear_configured: cfg.nand_pe_cycles > 0,
			ro_mode: u.ro_mode == 1,
			volumes: u.volumes,
			filesystems: fslist,
			fs_usage_percent: worst_fs_entry != null ? worst_fs_entry.percent : null,
			fs_usage_mountpoint: worst_fs_entry != null ? worst_fs_entry.mountpoint : null,
			fs_usage_source: worst_fs_entry != null ? worst_fs_entry.source : null,
			mtd_bad_blocks: mtd == null ? null : mtd.bad_blocks,
			mtd_ecc_failures: mtd == null ? null : mtd.ecc_failures,
			mtd_corrected_bits: mtd == null ? null : mtd.corrected_bits,
			mtd_ecc_strength: mtd == null ? null : mtd.ecc_strength,
			mtd_bitflip_threshold: mtd == null ? null : mtd.bitflip_threshold,
			health_level: 'normal',
			health_label: 'Normal',
			suggestion: '',
			alerts: [],
			note_code: cfg.nand_pe_cycles > 0 ? null : 'nand_pe_cycles_unset',
			note_arg: null,
			note: cfg.nand_pe_cycles > 0 ? null : 'NAND P/E cycles are not configured; only max_ec is shown without a wear percentage.'
		};

		if (u.ro_mode == 1)
			add_alert(dev, 'critical', 'ubi_ro_mode', 'UBI switched to read-only mode; the flash may have serious errors');
		for (let vi = 0; vi < length(u.volumes); vi++) {
			let vol = u.volumes[vi];
			if (vol.corrupted == 1)
				add_alert(dev, 'critical', 'ubi_vol_corrupted',
					'UBI volume ' + vol.name + ' is corrupted', { volume: vol.name });
		}
		if (bad > 0 && reserve == 0)
			add_alert(dev, 'critical', 'ubi_bad_reserve',
				sprintf('UBI bad block reserve is exhausted (%d bad block(s), 0 reserved)', bad),
				{ bad: bad });
		if (bad > 0 && total_pebs > 0) {
			if (bad_ratio >= cfg.nand_bad_ratio_crit)
				add_alert(dev, 'critical', 'ubi_bad_ratio',
					sprintf('UBI bad block ratio %.2f%% (%d/%d), reached critical threshold %s%%', bad_ratio, bad, total_pebs, cfg.nand_bad_ratio_crit),
					{ ratio: bad_ratio, bad: bad, total: total_pebs, threshold: cfg.nand_bad_ratio_crit });
			else if (bad_ratio >= cfg.nand_bad_ratio_warn)
				add_alert(dev, 'warning', 'ubi_bad_ratio',
					sprintf('UBI bad block ratio %.2f%% (%d/%d), reached warning threshold %s%%', bad_ratio, bad, total_pebs, cfg.nand_bad_ratio_warn),
					{ ratio: bad_ratio, bad: bad, total: total_pebs, threshold: cfg.nand_bad_ratio_warn });
		}

		let key = u.name;
		let prev = (state.baseline && state.baseline.ubi && exists(state.baseline.ubi, key)) ? state.baseline.ubi[key] : null;
		if (prev != null && prev.bad_peb_count != null && bad > prev.bad_peb_count)
			add_alert(dev, 'warning', 'ubi_bad_growth',
				sprintf('UBI %s bad block count increased: %d -> %d', u.name, prev.bad_peb_count, bad),
				{ prev: prev.bad_peb_count, cur: bad });
		if (nextBaseline != null) {
			if (nextBaseline.ubi == null)
				nextBaseline.ubi = {};
			nextBaseline.ubi[key] = { bad_peb_count: bad, max_ec: u.max_ec == null ? 0 : u.max_ec };
		}

		if (wear != null) {
			if (wear >= cfg.crit_percent)
				add_alert(dev, 'critical', 'ubi_wear',
					sprintf('Max erase count %d is %.1f%% of estimated %d P/E cycles, reached critical threshold %s%%',
						u.max_ec, wear, cfg.nand_pe_cycles, cfg.crit_percent),
					{ max_ec: u.max_ec, cycles: cfg.nand_pe_cycles, wear: wear, threshold: cfg.crit_percent });
			else if (wear >= cfg.warn_percent)
				add_alert(dev, 'warning', 'ubi_wear',
					sprintf('Max erase count %d is %.1f%% of estimated %d P/E cycles, reached warning threshold %s%%',
						u.max_ec, wear, cfg.nand_pe_cycles, cfg.warn_percent),
					{ max_ec: u.max_ec, cycles: cfg.nand_pe_cycles, wear: wear, threshold: cfg.warn_percent });
			else if (wear >= 55)
				add_alert(dev, 'attention', 'ubi_wear',
					sprintf('Max erase count %d is %.1f%% of estimated %d P/E cycles',
						u.max_ec, wear, cfg.nand_pe_cycles),
					{ max_ec: u.max_ec, cycles: cfg.nand_pe_cycles, wear: wear, threshold: 55 });
		}

		if (mtd != null)
			check_mtd_stats(dev, mtd, state, nextBaseline);
		add_fs_usage_alerts(dev, cfg, fs_errors);

		finalize_device(dev);
		devs[length(devs)] = dev;
	}
	return { devices: devs, usedMtd: usedMtd };
}

function collect_mtd_group(cat, cfg, state, nextBaseline, mtdList, skipIndices) {
	let group = [];
	for (let i = 0; i < length(mtdList); i++) {
		let mtd = mtdList[i];
		if (mtd_type_category(mtd.type) != cat)
			continue;
		if (skipIndices != null && skipIndices['' + mtd.num] === true)
			continue;
		group[length(group)] = mtd;
	}
	if (length(group) == 0)
		return null;

	let dev = {
		id: 'mtd:' + cat,
		kind: cat,
		kind_label: cat == 'nor' ? 'SPI NOR' : 'NAND (MTD)',
		name: cat == 'nor' ? 'NOR Flash' : 'NAND Flash',
		mtd_type: group[0].type,
		mtd_type_label: mtd_type_label(group[0].type),
		capacity: 'Unknown',
		partition_count: length(group),
		partitions: [],
		total_blocks: 0,
		bad_blocks: 0,
		ecc_failures: 0,
		corrected_bits: 0,
		bad_block_ratio: 0,
		max_ec: null,
		wear_percent: null,
		wear_configured: false,
		volumes: null,
		health_level: 'normal',
		health_label: 'Normal',
		suggestion: '',
		alerts: [],
		note_code: cat == 'nor' ? 'nor_no_wear' : 'nand_no_ubi',
		note_arg: null,
		note: cat == 'nor'
			? 'NOR flash has no wear counters; only bad blocks and ECC errors are monitored.'
			: 'No UBI device was found, so wear-leveling erase counters (max_ec) are unavailable.'
	};

	let total_size = 0;
	let total_blocks = 0;
	let total_bad = 0;
	let total_eccf = 0;
	let total_corr = 0;

	for (let i = 0; i < length(group); i++) {
		let mtd = group[i];
		let blocks = 0;
		if (mtd.size != null && mtd.erasesize != null && mtd.erasesize > 0)
			blocks = int(mtd.size / mtd.erasesize);
		let bad = mtd.bad_blocks == null ? 0 : mtd.bad_blocks;
		let eccf = mtd.ecc_failures == null ? 0 : mtd.ecc_failures;
		let corr = mtd.corrected_bits == null ? 0 : mtd.corrected_bits;
		total_size += mtd.size == null ? 0 : mtd.size;
		total_blocks += blocks;
		total_bad += bad;
		total_eccf += eccf;
		total_corr += corr;
		dev.partitions[length(dev.partitions)] = {
			num: mtd.num,
			name: mtd.name,
			type: mtd.type,
			size: fmt_bytes(mtd.size),
			blocks: blocks,
			bad_blocks: bad,
			ecc_failures: eccf,
			corrected_bits: corr
		};
		check_mtd_stats(dev, mtd, state, nextBaseline);
	}

	dev.capacity = fmt_bytes(total_size);
	dev.total_blocks = total_blocks;
	dev.bad_blocks = total_bad;
	dev.ecc_failures = total_eccf;
	dev.corrected_bits = total_corr;
	let ratio = (total_blocks > 0) ? total_bad * 100.0 / total_blocks : 0;
	dev.bad_block_ratio = ratio;

	if (total_bad > 0 && total_blocks > 0) {
		if (ratio >= cfg.nand_bad_ratio_crit)
			add_alert(dev, 'critical', 'mtd_bad_ratio',
				sprintf('MTD bad block ratio %.2f%% (%d/%d), reached critical threshold %s%%', ratio, total_bad, total_blocks, cfg.nand_bad_ratio_crit),
				{ ratio: ratio, bad: total_bad, total: total_blocks, threshold: cfg.nand_bad_ratio_crit });
		else if (ratio >= cfg.nand_bad_ratio_warn)
			add_alert(dev, 'warning', 'mtd_bad_ratio',
				sprintf('MTD bad block ratio %.2f%% (%d/%d), reached warning threshold %s%%', ratio, total_bad, total_blocks, cfg.nand_bad_ratio_warn),
				{ ratio: ratio, bad: total_bad, total: total_blocks, threshold: cfg.nand_bad_ratio_warn });
	}

	finalize_device(dev);
	return dev;
}

function smart_candidate_disks() {
	let list = fs.lsdir(spath('/sys/class/block'));
	let out = [];
	if (list == null)
		return out;
	for (let i = 0; i < length(list); i++) {
		let nm = list[i];
		if (match(nm, /^nvme[0-9]+n[0-9]+$/) != null || match(nm, /^sd[a-z]+$/) != null)
			out[length(out)] = nm;
	}
	return out;
}

function smart_find_attr_by_id(table, id) {
	for (let i = 0; i < length(table); i++) {
		if (table[i] && int(table[i].id) == id)
			return table[i];
	}
	return null;
}

function smart_attr_raw_int(attr) {
	if (attr == null)
		return null;
	if (attr.raw && attr.raw.value != null)
		return int(attr.raw.value);
	if (attr.raw && attr.raw.string != null) {
		let m = match('' + attr.raw.string, /^[0-9]+/);
		if (m != null)
			return int(m[0]);
	}
	return null;
}

function smart_find_wear_attr(table) {
	let name_hints = [
		'life_left', 'life_remaining', 'percent_life', 'remaining_lifetime',
		'media_wearout', 'wear_leveling', 'endurance_remaining', 'ssd_life',
		'percentage_used'
	];
	for (let i = 0; i < length(table); i++) {
		let attr = table[i];
		if (attr == null)
			continue;
		let nm = lc('' + (attr.name || ''));
		for (let j = 0; j < length(name_hints); j++) {
			if (index(nm, name_hints[j]) >= 0)
				return attr;
		}
	}
	let ids = [231, 230, 233, 177, 202, 169];
	for (let i = 0; i < length(ids); i++) {
		let attr = smart_find_attr_by_id(table, ids[i]);
		if (attr != null)
			return attr;
	}
	return null;
}

function smart_nvme_critical_warning_text(cw) {
	let bits = [1, 2, 4, 8, 16, 32];
	let names = [
		'available spare below threshold', 'temperature above threshold', 'reliability degraded',
		'read-only mode', 'volatile memory backup failed', 'persistent memory region read-only'
	];
	let parts = [];
	let critical = false;
	for (let i = 0; i < length(bits); i++) {
		if (int(cw / bits[i]) % 2 == 1) {
			parts[length(parts)] = names[i];
			if (bits[i] == 4 || bits[i] == 8)
				critical = true;
		}
	}
	if (length(parts) == 0)
		parts[0] = sprintf('unknown warning bit 0x%x', cw);
	return {
		level: critical ? 'critical' : 'warning',
		text: 'NVMe Critical Warning: ' + join(', ', parts)
	};
}

function add_smart_wear_alerts(dev, cfg) {
	if (dev.wear_percent == null)
		return;
	let pct = dev.wear_percent;
	let label = dev.wear_source ? (' (' + dev.wear_source + ')') : '';
	if (pct >= cfg.crit_percent)
		add_alert(dev, 'critical', 'smart_wear',
			sprintf('SMART used life %.1f%%%s, reached critical threshold %s%%', pct, label, cfg.crit_percent),
			{ pct: pct, source: dev.wear_source, threshold: cfg.crit_percent });
	else if (pct >= cfg.warn_percent)
		add_alert(dev, 'warning', 'smart_wear',
			sprintf('SMART used life %.1f%%%s, reached warning threshold %s%%', pct, label, cfg.warn_percent),
			{ pct: pct, source: dev.wear_source, threshold: cfg.warn_percent });
	else if (pct >= 55)
		add_alert(dev, 'attention', 'smart_wear',
			sprintf('SMART used life %.1f%%%s', pct, label),
			{ pct: pct, source: dev.wear_source, threshold: 55 });
}

// A power-mode-only response is a successful non-waking probe.
function smart_result_kind(data) {
	if (data == null)
		return null;
	if (data.smart_status != null || data.nvme_smart_health_information_log != null ||
		(data.ata_smart_attributes != null && length(data.ata_smart_attributes.table) > 0))
		return 'payload';
	let pm = data.power_mode;
	if (type(pm) == 'object')
		pm = pm.name;
	if (type(pm) != 'string')
		return null;
	pm = lc(pm);
	return (pm == 'standby' || pm == 'sleep' || pm == 'idle') ? pm : null;
}

function parse_smart_disk(nm, data, result_kind, cfg, state, nextBaseline) {
	let devinfo = data.device != null ? data.device : {};
	let nvme_log = data.nvme_smart_health_information_log != null ? data.nvme_smart_health_information_log : null;
	let table = (data.ata_smart_attributes != null && data.ata_smart_attributes.table != null)
		? data.ata_smart_attributes.table : [];
	let protocol = devinfo.protocol != null ? ('' + devinfo.protocol) : (nvme_log != null ? 'NVMe' : '');
	let is_nvme = (nvme_log != null) || lc(protocol) == 'nvme' || match(nm, /^nvme/) != null;

	let real = fs.realpath(spath('/sys/class/block/' + nm + '/device'));
	let is_usb = (real != null && index(real, '/usb') >= 0);
	let rotational = read_int('/sys/class/block/' + nm + '/queue/rotational');
	if (rotational == null && data.rotation_rate != null)
		rotational = int(data.rotation_rate) > 0 ? 1 : 0;

	let is_scsi = !is_nvme && lc(protocol) == 'scsi';
	let kind = is_nvme ? 'nvme' : 'ssd';
	let kind_label = is_nvme ? 'NVMe' : (is_usb ? 'USB SSD' : (is_scsi ? 'SCSI/SAS SSD' : 'SATA SSD'));
	if (!is_nvme && rotational == 1) {
		kind = 'hdd';
		kind_label = is_usb ? 'USB HDD' : (is_scsi ? 'SCSI/SAS HDD' : 'SATA HDD');
	}

	let bytes = null;
	if (data.user_capacity != null && data.user_capacity.bytes != null)
		bytes = int(data.user_capacity.bytes);
	else if (devinfo.nvme_total_capacity != null)
		bytes = int(devinfo.nvme_total_capacity);
	else {
		let sectors = read_int('/sys/class/block/' + nm + '/size');
		if (sectors != null)
			bytes = sectors * 512;
	}

	let fs_errors = [];
	let fslist = collect_fs_usage(nm, fs_errors);
	let worst = worst_fs(fslist);
	let used_bytes = length(fs_errors) ? null : sum_fs_used(fslist);
	let used_text = used_bytes == null ? 'Unknown' : fmt_bytes(used_bytes);
	let flash_pct = (is_nvme || kind !== 'hdd') ? usage_percent_from_bytes(used_bytes, bytes) : null;

	let model = devinfo.model_name != null ? ('' + devinfo.model_name) : read_trim('/sys/class/block/' + nm + '/device/model');
	if (model == null || model == '')
		model = 'Unknown';

	let dev = {
		id: 'smart:' + nm,
		kind: kind,
		kind_label: kind_label,
		name: '/dev/' + nm,
		sys_name: nm,
		smart_protocol: is_nvme ? 'NVMe' : (protocol != '' ? protocol : 'ATA'),
		model: model,
		model_family: devinfo.model_family != null ? ('' + devinfo.model_family) : '',
		serial: devinfo.serial_number != null ? ('' + devinfo.serial_number) : '',
		firmware: devinfo.firmware_version != null ? ('' + devinfo.firmware_version) : '',
		capacity: fmt_capacity(bytes),
		usable: fmt_bytes(bytes),
		used: used_text,
		filesystems: fslist,
		fs_usage_percent: worst != null ? worst.percent : null,
		fs_usage_mountpoint: worst != null ? worst.mountpoint : null,
		fs_usage_source: worst != null ? worst.source : null,
		flash_pressure_percent: flash_pct,
		smart_passed: (data.smart_status != null && data.smart_status.passed != null) ? (data.smart_status.passed === true) : null,
		temperature_c: null,
		power_on_hours: null,
		data_written_bytes: null,
		wear_percent: null,
		wear_source: null,
		media_errors: null,
		critical_warning: null,
		available_spare: null,
		available_spare_threshold: null,
		unsafe_shutdowns: null,
		reallocated_sectors: null,
		pending_sectors: null,
		uncorrectable_sectors: null,
		reported_uncorrect: null,
		crc_errors: null,
		standby: false,
		health_level: 'normal',
		health_label: 'Normal',
		suggestion: '',
		alerts: [],
		note_code: null,
		note_arg: null,
		note: null
	};

	let prev = (state.baseline != null && state.baseline.smart != null && exists(state.baseline.smart, nm))
		? state.baseline.smart[nm] : null;

	function finish_disk() {
		if (flash_pct != null)
			add_flash_pressure_alert(dev, flash_pct, cfg);
		add_fs_usage_alerts(dev, cfg, fs_errors);
		if (!dev.standby)
			add_temp_alerts(dev, cfg);
		finalize_device(dev);
		return dev;
	}

	if (result_kind != 'payload') {
		let power_mode = result_kind;
		dev.standby = true;
		dev.note_code = 'smart_standby';
		dev.note_arg = power_mode;
		dev.note = 'Disk is in ' + power_mode + ' state; skipped SMART read with -n standby to avoid waking it.';
		// Keep the last measured counters for comparison after wake-up.
		if (prev != null && nextBaseline != null)
			nextBaseline.smart[nm] = prev;
		return finish_disk();
	}

	if (data.temperature != null && data.temperature.current != null)
		dev.temperature_c = int(data.temperature.current);
	else if (nvme_log != null && nvme_log.temperature != null)
		dev.temperature_c = int(nvme_log.temperature);
	if (data.power_on_time != null && data.power_on_time.hours != null)
		dev.power_on_hours = int(data.power_on_time.hours);
	else if (nvme_log != null && nvme_log.power_on_hours != null)
		dev.power_on_hours = int(nvme_log.power_on_hours);

	let next = {};

	if (dev.smart_passed === false)
		add_alert(dev, 'critical', 'smart_failed', 'SMART overall health check failed');

	if (is_nvme) {
		if (nvme_log != null) {
			if (nvme_log.percentage_used != null) {
				dev.wear_percent = int(nvme_log.percentage_used);
				dev.wear_source = 'percentage_used';
			}
			if (nvme_log.media_errors != null)
				dev.media_errors = int(nvme_log.media_errors);
			if (nvme_log.critical_warning != null)
				dev.critical_warning = int(nvme_log.critical_warning);
			if (nvme_log.available_spare != null)
				dev.available_spare = int(nvme_log.available_spare);
			if (nvme_log.available_spare_threshold != null)
				dev.available_spare_threshold = int(nvme_log.available_spare_threshold);
			if (nvme_log.unsafe_shutdowns != null)
				dev.unsafe_shutdowns = int(nvme_log.unsafe_shutdowns);
			if (nvme_log.data_units_written != null)
				dev.data_written_bytes = int(nvme_log.data_units_written) * 512000;
		}
		add_smart_wear_alerts(dev, cfg);
		if (dev.critical_warning != null && dev.critical_warning != 0) {
			let cw = smart_nvme_critical_warning_text(dev.critical_warning);
			add_alert(dev, cw.level, 'smart_critical_warning', cw.text, { cw: dev.critical_warning });
		}
		if (dev.available_spare != null && dev.available_spare_threshold != null &&
		    dev.available_spare < dev.available_spare_threshold) {
			add_alert(dev, 'warning', 'smart_spare',
				sprintf('NVMe available spare %d%% is below threshold %d%%', dev.available_spare, dev.available_spare_threshold),
				{ spare: dev.available_spare, threshold: dev.available_spare_threshold });
		}
		if (dev.media_errors != null && dev.media_errors > 0) {
			if (prev != null && prev.media_errors != null && dev.media_errors > prev.media_errors)
				add_alert(dev, 'warning', 'smart_media_growth',
					sprintf('NVMe media errors increased: %d -> %d', prev.media_errors, dev.media_errors),
					{ prev: prev.media_errors, cur: dev.media_errors });
			else
				add_alert(dev, 'warning', 'smart_media_errors',
					sprintf('NVMe media errors: %d', dev.media_errors),
					{ count: dev.media_errors });
		}
		next.media_errors = dev.media_errors == null ? 0 : dev.media_errors;
	}
	else {
		let a5 = smart_find_attr_by_id(table, 5);
		let a187 = smart_find_attr_by_id(table, 187);
		let a197 = smart_find_attr_by_id(table, 197);
		let a198 = smart_find_attr_by_id(table, 198);
		let a199 = smart_find_attr_by_id(table, 199);
		if (a5 != null)
			dev.reallocated_sectors = smart_attr_raw_int(a5);
		if (a187 != null)
			dev.reported_uncorrect = smart_attr_raw_int(a187);
		if (a197 != null)
			dev.pending_sectors = smart_attr_raw_int(a197);
		if (a198 != null)
			dev.uncorrectable_sectors = smart_attr_raw_int(a198);
		if (a199 != null)
			dev.crc_errors = smart_attr_raw_int(a199);

		if (dev.temperature_c == null) {
			let a194 = smart_find_attr_by_id(table, 194);
			if (a194 != null)
				dev.temperature_c = smart_attr_raw_int(a194);
		}
		if (dev.power_on_hours == null) {
			let a9 = smart_find_attr_by_id(table, 9);
			if (a9 != null)
				dev.power_on_hours = smart_attr_raw_int(a9);
		}
		let a241 = smart_find_attr_by_id(table, 241);
		if (a241 != null) {
			let raw = smart_attr_raw_int(a241);
			if (raw != null) {
				let lbs = 512;
				if (data.logical_block_size != null && int(data.logical_block_size) > 0)
					lbs = int(data.logical_block_size);
				dev.data_written_bytes = raw * lbs;
			}
		}

		let wear_attr = smart_find_wear_attr(table);
		if (wear_attr != null && wear_attr.value != null) {
			let v = int(wear_attr.value);
			if (v >= 0 && v <= 100) {
				dev.wear_percent = 100 - v;
				dev.wear_source = wear_attr.name != null ? ('' + wear_attr.name) : ('attr ' + wear_attr.id);
			}
		}
		if (dev.wear_percent == null) {
			dev.note_code = 'smart_no_wear_attr';
			dev.note = 'No vendor wear attribute was recognized; evaluation uses SMART status and error counters only.';
		}
		add_smart_wear_alerts(dev, cfg);

		let bad_parts = [];
		if (dev.reallocated_sectors != null && dev.reallocated_sectors > 0)
			bad_parts[length(bad_parts)] = 'reallocated ' + dev.reallocated_sectors;
		if (dev.pending_sectors != null && dev.pending_sectors > 0)
			bad_parts[length(bad_parts)] = 'pending ' + dev.pending_sectors;
		if (dev.uncorrectable_sectors != null && dev.uncorrectable_sectors > 0)
			bad_parts[length(bad_parts)] = 'uncorrectable ' + dev.uncorrectable_sectors;
		if (dev.reported_uncorrect != null && dev.reported_uncorrect > 0)
			bad_parts[length(bad_parts)] = 'reported ' + dev.reported_uncorrect;
		if (length(bad_parts) > 0)
			add_alert(dev, 'warning', 'smart_bad_sectors',
				'SMART sector error counts: ' + join(' / ', bad_parts),
				{ reallocated: dev.reallocated_sectors, pending: dev.pending_sectors,
				  uncorrectable: dev.uncorrectable_sectors, reported: dev.reported_uncorrect });
		if (dev.crc_errors != null && dev.crc_errors > 0)
			add_alert(dev, 'attention', 'smart_crc',
				sprintf('SMART UDMA CRC errors: %d (check SATA cable/connector)', dev.crc_errors),
				{ count: dev.crc_errors });

		if (prev != null) {
			let grows = [];
			let changes = [];
			if (prev.reallocated != null && dev.reallocated_sectors != null && dev.reallocated_sectors > prev.reallocated) {
				grows[length(grows)] = 'reallocated ' + prev.reallocated + ' -> ' + dev.reallocated_sectors;
				changes[length(changes)] = { metric: 'reallocated', prev: prev.reallocated, cur: dev.reallocated_sectors };
			}
			if (prev.pending != null && dev.pending_sectors != null && dev.pending_sectors > prev.pending) {
				grows[length(grows)] = 'pending ' + prev.pending + ' -> ' + dev.pending_sectors;
				changes[length(changes)] = { metric: 'pending', prev: prev.pending, cur: dev.pending_sectors };
			}
			if (prev.uncorrectable != null && dev.uncorrectable_sectors != null && dev.uncorrectable_sectors > prev.uncorrectable) {
				grows[length(grows)] = 'uncorrectable ' + prev.uncorrectable + ' -> ' + dev.uncorrectable_sectors;
				changes[length(changes)] = { metric: 'uncorrectable', prev: prev.uncorrectable, cur: dev.uncorrectable_sectors };
			}
			if (prev.reported != null && dev.reported_uncorrect != null && dev.reported_uncorrect > prev.reported) {
				grows[length(grows)] = 'reported ' + prev.reported + ' -> ' + dev.reported_uncorrect;
				changes[length(changes)] = { metric: 'reported', prev: prev.reported, cur: dev.reported_uncorrect };
			}
			if (length(grows) > 0)
				add_alert(dev, 'warning', 'smart_sector_growth',
					'SMART sector errors increased: ' + join(' / ', grows),
					{ changes: changes });
		}

		next.reallocated = dev.reallocated_sectors == null ? 0 : dev.reallocated_sectors;
		next.pending = dev.pending_sectors == null ? 0 : dev.pending_sectors;
		next.uncorrectable = dev.uncorrectable_sectors == null ? 0 : dev.uncorrectable_sectors;
		next.reported = dev.reported_uncorrect == null ? 0 : dev.reported_uncorrect;
	}

	if (nextBaseline != null) {
		if (nextBaseline.smart == null)
			nextBaseline.smart = {};
		nextBaseline.smart[nm] = next;
	}

	return finish_disk();
}

function collect_smart(cfg, state, nextBaseline) {
	let candidates = smart_candidate_disks();
	let hints = [];
	let out = { devices: [], hints: hints };
	if (length(candidates) == 0)
		return out;

	let smartctl = find_tool(['/usr/sbin/smartctl', '/usr/bin/smartctl', '/sbin/smartctl', '/bin/smartctl']);
	if (smartctl == null)
		smartctl = find_tool_in_path('smartctl');
	if (smartctl == null) {
		hints[length(hints)] = 'smartctl_missing';
		return out;
	}

	for (let i = 0; i < length(candidates); i++) {
		let nm = candidates[i];
		let devnode = spath('/dev/' + nm);
		if (fs.access(devnode, 'f') !== true)
			continue;
		let smart_devnode = devnode;
		let nvme_match = match(nm, /^(nvme[0-9]+)n[0-9]+$/);
		if (nvme_match != null) {
			let ctrl_node = spath('/dev/' + nvme_match[1]);
			if (fs.access(ctrl_node, 'f') === true)
				smart_devnode = ctrl_node;
		}
		let cmd = shq(smartctl) + ' -j -n standby -a ' + shq(smart_devnode) + ' 2>/dev/null';
		let r = run_cmd(cmd);
		let data = null;
		if (r.output != null && trim(r.output) != '') {
			try { data = json(r.output); } catch (e) { data = null; }
		}
		let result_kind = smart_result_kind(data);
		if (result_kind != 'payload') {
			let real = fs.realpath(spath('/sys/class/block/' + nm + '/device'));
			if (real != null && index(real, '/usb') >= 0) {
				let r2 = run_cmd(shq(smartctl) + ' -j -n standby -d sat -a ' + shq(smart_devnode) + ' 2>/dev/null');
				let d2 = null;
				if (r2.output != null && trim(r2.output) != '') {
					try { d2 = json(r2.output); } catch (e) { d2 = null; }
				}
				let sat_kind = smart_result_kind(d2);
				if (sat_kind != null) {
					result_kind = sat_kind;
					data = d2;
				}
			}
		}
		if (result_kind == null)
			continue;
		let dev = parse_smart_disk(nm, data, result_kind, cfg, state, nextBaseline);
		if (dev != null)
			out.devices[length(out.devices)] = dev;
	}
	return out;
}

function build_overall_summary(devices, alerts, level) {
	if (length(devices) == 0)
		return 'No eMMC, NAND, NOR or SMART disk devices detected.';
	if (length(alerts) == 0)
		return 'All storage devices are healthy. Keep regular backups.';
	return sprintf('Detected %d alert(s), highest level: %s.', length(alerts), LEVEL_LABEL[level]);
}

function collect(cfg, state, nextBaseline) {
	let mtdList = read_mtd_entries();
	let mtdByNum = {};
	for (let i = 0; i < length(mtdList); i++)
		mtdByNum['' + mtdList[i].num] = mtdList[i];

	let devices = [];
	let emmc = collect_emmc(cfg, state, nextBaseline);
	for (let i = 0; i < length(emmc); i++)
		devices[length(devices)] = emmc[i];

	let ubiRes = collect_ubi(cfg, state, nextBaseline, mtdByNum);
	for (let i = 0; i < length(ubiRes.devices); i++)
		devices[length(devices)] = ubiRes.devices[i];

	let nandGroup = collect_mtd_group('nand', cfg, state, nextBaseline, mtdList, ubiRes.usedMtd);
	if (nandGroup != null)
		devices[length(devices)] = nandGroup;
	let norGroup = collect_mtd_group('nor', cfg, state, nextBaseline, mtdList, ubiRes.usedMtd);
	if (norGroup != null)
		devices[length(devices)] = norGroup;

	let smartRes = collect_smart(cfg, state, nextBaseline);
	for (let i = 0; i < length(smartRes.devices); i++)
		devices[length(devices)] = smartRes.devices[i];

	let overallLevel = 'normal';
	let flatAlerts = [];
	for (let i = 0; i < length(devices); i++) {
		let dev = devices[i];
		if (LEVEL_RANK[dev.health_level] > LEVEL_RANK[overallLevel])
			overallLevel = dev.health_level;
		for (let j = 0; j < length(dev.alerts); j++) {
			let a = dev.alerts[j];
			flatAlerts[length(flatAlerts)] = {
				device_id: dev.id,
				device: dev.name,
				kind: dev.kind,
				level: a.level,
				code: a.code,
				text: a.text,
				params: a.params != null ? a.params : {}
			};
		}
	}

	return {
		ok: true,
		generated_at: time(),
		devices: devices,
		alerts: flatAlerts,
		hints: smartRes.hints,
		overall: {
			level: overallLevel,
			label: LEVEL_LABEL[overallLevel],
			device_count: length(devices),
			alert_count: length(flatAlerts),
			summary: build_overall_summary(devices, flatAlerts, overallLevel)
		},
		alert_state: public_alert_state(state)
	};
}

function notify_level(res) {
	let lvl = 'normal';
	for (let i = 0; i < length(res.alerts); i++) {
		let a = res.alerts[i];
		if (a.level == 'critical')
			return 'critical';
		if (a.level == 'warning')
			lvl = 'warning';
	}
	return lvl;
}

function alert_signature(res) {
	let parts = [];
	for (let i = 0; i < length(res.alerts); i++) {
		let a = res.alerts[i];
		if (a.level == 'warning' || a.level == 'critical') {
			let suffix = '';
			if (a.code == 'fs_usage' && a.params != null && a.params.mountpoint != null)
				suffix = ':' + a.params.mountpoint;
			parts[length(parts)] = a.level + ':' + a.device_id + ':' + a.code + suffix;
		}
	}
	return join(';', parts);
}

function build_alert_message(res) {
	let parts = [];
	for (let i = 0; i < length(res.alerts); i++) {
		let a = res.alerts[i];
		if (a.level == 'warning' || a.level == 'critical')
			parts[length(parts)] = a.device + ' ' + a.text;
	}
	return join('; ', parts);
}

function send_syslog(level, message) {
	let logger = find_tool(['/usr/bin/logger', '/bin/logger', '/sbin/logger', '/usr/sbin/logger']);
	if (logger == null)
		logger = find_tool_in_path('logger');
	if (logger == null)
		return false;
	let prio = level == 'critical' ? 'daemon.err' : (level == 'warning' ? 'daemon.warn' : 'daemon.notice');
	run_cmd(shq(logger) + ' -t storage-health -p ' + shq(prio) + ' ' + shq('[storage-health] ' + message) + ' 2>/dev/null');
	return true;
}

function build_payload(res, level, message) {
	let hostname = read_trim('/proc/sys/kernel/hostname');
	if (hostname == null)
		hostname = '';
	let now = time();
	let alerts = [];
	for (let i = 0; i < length(res.alerts); i++) {
		let a = res.alerts[i];
		if (a.level == 'warning' || a.level == 'critical') {
			alerts[length(alerts)] = {
				device_id: a.device_id,
				device: a.device,
				kind: a.kind,
				level: a.level,
				code: a.code,
				text: a.text,
				params: a.params != null ? a.params : {}
			};
		}
	}
	return {
		title: 'Storage Health',
		hostname: hostname,
		timestamp: now,
		time: fmt_time(now),
		level: level,
		message: message,
		alerts: alerts
	};
}

function fmt_notify_level(level) {
	if (level == 'critical')
		return 'CRITICAL';
	if (level == 'warning')
		return 'WARNING';
	if (level == 'recovery')
		return 'RECOVERY';
	return level;
}

function build_notification_text(payload) {
	let lines = [];
	lines[length(lines)] = '[' + payload.title + '] ' + fmt_notify_level(payload.level);
	if (payload.hostname != '')
		lines[length(lines)] = 'Host: ' + payload.hostname;
	lines[length(lines)] = 'Time: ' + payload.time;
	lines[length(lines)] = '';
	lines[length(lines)] = payload.message;
	return join('\n', lines);
}

function email_subject(payload) {
	return '[' + payload.title + '] ' + fmt_notify_level(payload.level);
}

function http_post_json(url, body_file, response_file) {
	let curl = find_tool(['/usr/bin/curl', '/bin/curl', '/usr/sbin/curl', '/sbin/curl']);
	if (curl == null)
		curl = find_tool_in_path('curl');
	let wget = find_tool(['/usr/bin/wget', '/bin/wget']);
	if (wget == null)
		wget = find_tool_in_path('wget');
	let uclient = find_tool(['/usr/bin/uclient-fetch', '/bin/uclient-fetch', '/usr/sbin/uclient-fetch']);

	fs.writefile(response_file, '');
	let r = null;
	if (curl != null) {
		r = run_cmd(shq(curl) + ' -fsS --max-time 10 -H ' + shq('Content-Type: application/json') +
			' -o ' + shq(response_file) + ' --data-binary ' + shq('@' + body_file) + ' ' + shq(url) + ' 2>&1');
	} else if (wget != null) {
		r = run_cmd(shq(wget) + ' -q -T 10 -O ' + shq(response_file) +
			' --header=' + shq('Content-Type: application/json') +
			' --post-file=' + shq(body_file) + ' ' + shq(url) + ' 2>&1');
	} else if (uclient != null) {
		r = run_cmd(shq(uclient) + ' -q -O ' + shq(response_file) +
			' --timeout 10 --header=' + shq('Content-Type: application/json') +
			' --post-file=' + shq(body_file) + ' ' + shq(url) + ' 2>&1');
	} else {
		return { ok: false, error: 'curl / wget / uclient-fetch not found', response: '' };
	}
	let response = '';
	let txt = fs.readfile(response_file);
	if (txt != null)
		response = trim('' + txt);
	if (r.rc == 0)
		return { ok: true, error: '', response: response };
	return { ok: false, error: 'HTTP request failed (exit ' + r.rc + '): ' + trim(r.output), response: response };
}

function send_webhook(ch, payload_file) {
	let url = ch.url != null ? ch.url : '';
	if (url == '' || (substr(url, 0, 7) != 'http://' && substr(url, 0, 8) != 'https://'))
		return { ok: false, error: 'Generic webhook URL must start with http:// or https://' };
	let r = http_post_json(url, payload_file, STATE_DIR + '/response.json');
	if (!r.ok)
		return { ok: false, error: 'Webhook: ' + r.error };
	return { ok: true, error: '' };
}

function send_telegram(ch, text) {
	if (ch.token == '' || ch.chat_id == '')
		return { ok: false, error: 'Telegram bot token and chat ID are required' };
	let body_file = STATE_DIR + '/telegram.json';
	let response_file = STATE_DIR + '/response.json';
	fs.writefile(body_file, sprintf('%J\n', {
		chat_id: ch.chat_id,
		text: text
	}));
	let url = 'https://api.telegram.org/bot' + ch.token + '/sendMessage';
	let r = http_post_json(url, body_file, response_file);
	if (!r.ok)
		return { ok: false, error: 'Telegram: ' + r.error };
	let data = null;
	try { data = json(r.response); } catch (e) { data = null; }
	if (data == null)
		return { ok: false, error: 'Telegram returned an invalid response' };
	if (data.ok === true)
		return { ok: true, error: '' };
	let msg = data.description != null ? ('' + data.description) : r.response;
	return { ok: false, error: 'Telegram API error: ' + msg };
}

function send_wecom(ch, text) {
	let url = ch.url != null ? ch.url : '';
	if (url == '' || (substr(url, 0, 7) != 'http://' && substr(url, 0, 8) != 'https://'))
		return { ok: false, error: 'WeCom webhook URL must start with http:// or https://' };
	let content = text;
	if (length(content) > 1800)
		content = substr(content, 0, 1800) + '...';
	let body_file = STATE_DIR + '/wecom.json';
	let response_file = STATE_DIR + '/response.json';
	fs.writefile(body_file, sprintf('%J\n', {
		msgtype: 'text',
		text: { content: content }
	}));
	let r = http_post_json(url, body_file, response_file);
	if (!r.ok)
		return { ok: false, error: 'WeCom: ' + r.error };
	let data = null;
	try { data = json(r.response); } catch (e) { data = null; }
	if (data == null)
		return { ok: false, error: 'WeCom returned an invalid response' };
	if (data.errcode == 0)
		return { ok: true, error: '' };
	let code = data.errcode != null ? ('' + data.errcode) : '?';
	let msg = data.errmsg != null ? ('' + data.errmsg) : r.response;
	return { ok: false, error: 'WeCom API error (' + code + '): ' + msg };
}

function find_mail_helper() {
	let helper = find_tool([
		'/usr/sbin/sendmail', '/usr/lib/sendmail',
		'/usr/bin/mbsmtp', '/usr/sbin/mbsmtp', '/usr/libexec/mbsmtp',
		'/usr/bin/msmtp', '/usr/sbin/msmtp'
	]);
	if (helper != null)
		return helper;
	helper = find_tool_in_path('mbsmtp');
	if (helper == null)
		helper = find_tool_in_path('msmtp');
	if (helper == null)
		helper = find_tool_in_path('sendmail');
	return helper;
}

function clean_header(value) {
	return trim(join(' ', split('' + value, /\r|\n/)));
}

function send_email(ch, payload, text) {
	let helper = find_mail_helper();
	if (helper == null)
		return { ok: false, error: 'No sendmail-compatible mail helper found (install mbsmtp-mta or msmtp-mta)' };
	let to = clean_header(ch.to != null ? ch.to : '');
	if (to == '')
		return { ok: false, error: 'Email recipient address is required' };
	let from = clean_header(ch.from != null ? ch.from : '');
	let subject = clean_header(email_subject(payload));
	let mail_file = STATE_DIR + '/mail.eml';
	let lines = [];
	if (from != '')
		lines[length(lines)] = 'From: ' + from;
	lines[length(lines)] = 'To: ' + to;
	lines[length(lines)] = 'Subject: ' + subject;
	lines[length(lines)] = 'MIME-Version: 1.0';
	lines[length(lines)] = 'Content-Type: text/plain; charset=UTF-8';
	lines[length(lines)] = 'Content-Transfer-Encoding: 8bit';
	lines[length(lines)] = '';
	lines[length(lines)] = text;
	fs.writefile(mail_file, join('\n', lines) + '\n');
	let cmd = shq(helper) + ' -t';
	if (from != '')
		cmd += ' -f ' + shq(from);
	cmd += ' < ' + shq(mail_file) + ' 2>&1';
	let r = run_cmd(cmd);
	if (r.rc == 0)
		return { ok: true, error: '' };
	return { ok: false, error: 'Mail helper failed (exit ' + r.rc + '): ' + trim(r.output) };
}

function send_notify_script(script, level, message, payload_file) {
	if (script == '' || substr(script, 0, 1) != '/')
		return { ok: false, error: 'Script path must be an absolute path' };
	if (fs.access(script, 'x') !== true)
		return { ok: false, error: 'Script not found or not executable: ' + script };
	let r = run_cmd(shq(script) + ' ' + shq(level) + ' ' + shq(message) + ' ' + shq(payload_file) + ' 2>&1');
	if (r.rc == 0)
		return { ok: true, error: '' };
	return { ok: false, error: 'Script failed (exit ' + r.rc + '): ' + trim(r.output) };
}


function send_channel(ch, payload, payload_file, text) {
	if (ch.type == 'webhook')
		return send_webhook(ch, payload_file);
	if (ch.type == 'telegram')
		return send_telegram(ch, text);
	if (ch.type == 'wecom')
		return send_wecom(ch, text);
	if (ch.type == 'email')
		return send_email(ch, payload, text);
	if (ch.type == 'script')
		return send_notify_script(ch.path, payload.level, payload.message, payload_file);
	return { ok: false, error: 'Unknown channel type: ' + ch.type };
}

function send_notifications(cfg, level, message, res) {
	send_syslog(level, message);

	let delivered = true;
	let errors = [];
	let payload = null;
	let payload_file = WEBHOOK_FILE;
	let enabled_channels = [];
	for (let i = 0; i < length(cfg.channels); i++) {
		if (cfg.channels[i].enabled)
			enabled_channels[length(enabled_channels)] = cfg.channels[i];
	}
	let has_channel = length(enabled_channels) > 0;

	if (has_channel) {
		ensure_state_dir();
		payload = build_payload(res, level, message);
		fs.writefile(WEBHOOK_FILE, sprintf('%J\n', payload));
	}

	let text = payload != null ? build_notification_text(payload) : '';

	for (let i = 0; i < length(enabled_channels); i++) {
		let ch = enabled_channels[i];
		let r = send_channel(ch, payload, payload_file, text);
		if (!r.ok) {
			delivered = false;
			errors[length(errors)] = ch.type + ' (' + ch.id + '): ' + r.error;
		}
	}

	if (length(errors) > 0)
		send_syslog('warning', 'Failed to send notification: ' + join('; ', errors));

	return { delivered: delivered, errors: errors, channels: length(enabled_channels) };
}

function run_check(cfg) {
	let prev = read_state();
	let baseline = { ubi: {}, mtd: {}, smart: {} };
	let res = collect(cfg, prev, baseline);
	let now = time();

	let send_level = notify_level(res);
	let sig = alert_signature(res);
	let prev_level = prev.last_level ? prev.last_level : 'normal';
	let prev_sig = prev.last_signature ? prev.last_signature : '';
	let last_sent = prev.last_sent ? int(prev.last_sent) : 0;
	let needs_retry = prev.needs_retry === true;

	// Missing measurements cannot confirm recovery. Preserve notification
	// history, but still advance the hardware counters and report new alerts.
	if (send_level == 'normal' && (prev_level == 'warning' || prev_level == 'critical')) {
		for (let i = 0; i < length(res.alerts); i++) {
			if (res.alerts[i].code == 'fs_unavailable') {
				prev.baseline = baseline;
				write_state(prev);
				res.notification = { attempted: false, delivered: false, level: '',
					message: '', channels: 0, errors: [] };
				return res;
			}
		}
	}

	let attempted = false;
	let delivered = true;
	let message = '';
	let notify_kind = 'none';
	let notified_channels = 0;
	let notify_errors = [];

	if (send_level == 'warning' || send_level == 'critical') {
		let due = needs_retry || prev_level != send_level || prev_sig != sig || last_sent == 0 ||
			(now - last_sent) >= cfg.repeat_interval;
		if (due) {
			message = build_alert_message(res);
			notify_kind = send_level;
			attempted = true;
			let nr = send_notifications(cfg, send_level, message, res);
			delivered = nr.delivered;
			notified_channels = nr.channels;
			notify_errors = nr.errors;
		}
	} else if ((prev_level == 'warning' || prev_level == 'critical') && cfg.notify_recovery) {
		message = 'All storage devices have returned to normal.';
		notify_kind = 'recovery';
		attempted = true;
		let nr = send_notifications(cfg, 'recovery', message, res);
		delivered = nr.delivered;
		notified_channels = nr.channels;
		notify_errors = nr.errors;
	}

	let nst = {
		last_level: send_level,
		last_signature: send_level == 'normal' ? '' : sig,
		last_sent: last_sent,
		needs_retry: send_level == 'normal' ? false : needs_retry,
		baseline: baseline,
		last_alert_at: prev.last_alert_at ? int(prev.last_alert_at) : 0,
		last_alert_level: prev.last_alert_level ? prev.last_alert_level : ''
	};

	if (attempted) {
		if (delivered) {
			nst.last_sent = now;
			nst.needs_retry = false;
		} else if (send_level != 'normal') {
			nst.needs_retry = true;
		}
		nst.last_alert_at = now;
		nst.last_alert_level = notify_kind;
		if (notify_kind == 'recovery' && !delivered)
			nst.last_level = prev_level;
	}

	write_state(nst);
	res.alert_state = public_alert_state(nst);
	res.notification = {
		attempted: attempted,
		delivered: delivered,
		level: attempted ? notify_kind : '',
		message: message,
		channels: attempted ? notified_channels : 0,
		errors: attempted ? notify_errors : []
	};
	return res;
}

function test_channel(cfg, section_id) {
	let ch = null;
	for (let i = 0; i < length(cfg.channels); i++) {
		if (cfg.channels[i].id == section_id) {
			ch = cfg.channels[i];
			break;
		}
	}
	if (ch == null)
		return { ok: false, error: 'Channel not found: ' + section_id };
	ensure_state_dir();
	let payload = build_payload({ alerts: [] }, 'warning', 'Test notification from Storage Health.');
	fs.writefile(WEBHOOK_FILE, sprintf('%J\n', payload));
	let text = build_notification_text(payload);
	let r = send_channel(ch, payload, WEBHOOK_FILE, text);
	return { ok: r.ok, error: r.error };
}

try {
	let action = (ARGV && ARGV[0]) ? ARGV[0] : 'status';
	let cfg = load_config();
	if (action == 'status') {
		let res = collect(cfg, read_state(), null);
		printf('%J\n', res);
	} else if (action == 'check') {
		let res = run_check(cfg);
		printf('%J\n', res);
	} else if (action == 'test-channel') {
		let sid = (ARGV && ARGV[1]) ? ('' + ARGV[1]) : '';
		printf('%J\n', test_channel(cfg, sid));
	} else {
		printf('%J\n', { ok: false, error: 'invalid_action', message: 'Unknown action: ' + action });
	}
} catch (e) {
	printf('%J\n', { ok: false, error: 'internal_error', message: 'Internal error: ' + e });
}
