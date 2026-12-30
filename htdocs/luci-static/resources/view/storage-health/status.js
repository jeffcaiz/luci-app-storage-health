'use strict';
'require view';
'require fs';
'require dom';
'require poll';

function levelRank(level) {
	if (level === 'critical')
		return 3;
	if (level === 'warning')
		return 2;
	if (level === 'attention')
		return 1;
	if (level === 'normal')
		return 0;
	return 0;
}

function levelLabel(level) {
	if (level === 'critical')
		return _('Critical');
	if (level === 'warning')
		return _('Warning');
	if (level === 'attention')
		return _('Attention');
	if (level === 'normal')
		return _('Normal');
	return _('Unknown');
}

function levelTagClass(level) {
	if (level === 'critical')
		return 'fm-critical';
	if (level === 'warning')
		return 'warning';
	if (level === 'attention')
		return 'notice';
	if (level === 'normal')
		return 'success';
	return '';
}

function statusLabel(level) {
	var cls = levelTagClass(level);
	return E('span', { 'class': 'label' + (cls ? ' ' + cls : '') }, levelLabel(level));
}

function unknownSpan() {
	return E('span', { 'class': 'fm-unknown' }, _('Unknown'));
}

function alertToneFor(dev, codes) {
	var list = dev && dev.alerts;
	if (!list || !list.length)
		return '';
	var tone = '';
	for (var i = 0; i < list.length; i++) {
		var a = list[i];
		if (!a || codes.indexOf(a.code) < 0)
			continue;
		if (a.level === 'critical')
			return 'danger';
		if (a.level === 'warning')
			tone = 'warning';
	}
	return tone;
}

function alertLevelFor(dev, codes) {
	var list = dev && dev.alerts;
	if (!list || !list.length)
		return '';
	var level = '';
	var rank = 0;
	for (var i = 0; i < list.length; i++) {
		var a = list[i];
		if (!a || codes.indexOf(a.code) < 0)
			continue;
		var r = a.level === 'critical' ? 3 : (a.level === 'warning' ? 2 : (a.level === 'attention' ? 1 : 0));
		if (r > rank) {
			rank = r;
			level = a.level;
		}
	}
	return level;
}

function alertMessageClass(level) {
	if (level === 'critical')
		return 'error';
	if (level === 'warning')
		return 'warning';
	return 'notice';
}

function suggestionFor(level) {
	if (level === 'critical')
		return _('Back up configuration and important data immediately and prepare to replace or migrate the storage device.');
	if (level === 'warning')
		return _('Back up configuration and important data soon, and review high-frequency write tasks.');
	if (level === 'attention')
		return _('Monitor wear and reduce high-frequency writes such as logs, downloads, or Docker data.');
	return _('The storage device is healthy. Keep regular backups.');
}

function val(v) {
	return (v == null || v === '' || v === 'Unknown') ? _('Unknown') : v;
}

function fmtTime(ts) {
	if (!ts)
		return _('None');
	var d = new Date(Number(ts) * 1000);
	if (isNaN(d.getTime()))
		return _('None');
	function p2(n) { return (n < 10 ? '0' : '') + n; }
	return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' +
		p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
}

function fmtPct(v, digits) {
	var n = Number(v);
	if (!isFinite(n))
		return '—';
	return n.toFixed(digits == null ? 2 : digits) + '%';
}

function lifeRangeFromPercent(percent) {
	var n = Number(percent);
	if (!isFinite(n) || n <= 0)
		return _('Unknown');
	if (n >= 100)
		return _('Beyond design life');
	var low = Math.floor((n - 5) / 10) * 10;
	if (low < 0)
		low = 0;
	return low + '%-' + (low + 10) + '%';
}

function preEolLabel(dev) {
	if (dev.pre_eol_code === 1)
		return _('Normal');
	if (dev.pre_eol_code === 2)
		return _('Warning');
	if (dev.pre_eol_code === 3)
		return _('Critical');
	return _('Unknown');
}

function smartStatusText(dev) {
	if (dev.smart_passed === true)
		return _('Passed');
	if (dev.smart_passed === false)
		return _('Failed');
	if (dev.standby)
		return _('Skipped (standby)');
	return _('Unknown');
}

function noteText(dev) {
	switch (dev.note_code) {
	case 'emmc_telemetry_missing':
		return _('eMMC life time data is unavailable (kernel sysfs fields missing and mmc-utils not installed).');
	case 'nand_pe_cycles_unset':
		return _('NAND P/E cycles are not configured; only max_ec is shown without a wear percentage.');
	case 'nor_no_wear':
		return _('NOR flash has no wear counters; only bad blocks and ECC errors are monitored.');
	case 'nand_no_ubi':
		return _('No UBI device was found, so wear-leveling erase counters (max_ec) are unavailable.');
	case 'smart_standby':
		return _('Disk is in %s state; skipped SMART read with -n standby to avoid waking it.')
			.format(dev.note_arg || '');
	case 'smart_no_wear_attr':
		return _('No vendor wear attribute was recognized; evaluation uses SMART status and error counters only.');
	}
	return dev.note || null;
}

function hintText(code) {
	if (code === 'smartctl_missing')
		return _('NVMe/SATA disks detected, but smartmontools (smartctl) is not installed. Install smartmontools to read SMART health data and try again.');
	return code;
}

function criticalWarningText(cw) {
	if (Number(cw) === 0)
		return _('None');
	var bits = [1, 2, 4, 8, 16, 32];
	var names = [
		_('Available spare below threshold'),
		_('Temperature above threshold'),
		_('Reliability degraded'),
		_('Read-only mode'),
		_('Volatile memory backup failed'),
		_('Persistent memory region read-only')
	];
	var parts = [];
	for (var i = 0; i < bits.length; i++) {
		if (Math.floor(Number(cw) / bits[i]) % 2 === 1)
			parts.push(names[i]);
	}
	if (parts.length === 0)
		return _('Unknown warning bit 0x%s').format(Number(cw).toString(16));
	return parts.join(', ');
}

function sectorMetricLabel(metric) {
	if (metric === 'reallocated')
		return _('reallocated');
	if (metric === 'pending')
		return _('pending');
	if (metric === 'uncorrectable')
		return _('uncorrectable');
	if (metric === 'reported')
		return _('reported');
	return metric;
}

function sectorErrorList(p) {
	var parts = [];
	if (p.reallocated != null && p.reallocated > 0)
		parts.push(_('reallocated %s').format(p.reallocated));
	if (p.pending != null && p.pending > 0)
		parts.push(_('pending %s').format(p.pending));
	if (p.uncorrectable != null && p.uncorrectable > 0)
		parts.push(_('uncorrectable %s').format(p.uncorrectable));
	if (p.reported != null && p.reported > 0)
		parts.push(_('reported %s').format(p.reported));
	return parts.join(' / ');
}

function sectorGrowthList(changes) {
	var parts = [];
	for (var i = 0; i < changes.length; i++)
		parts.push('%s %s -> %s'.format(sectorMetricLabel(changes[i].metric), changes[i].prev, changes[i].cur));
	return parts.join(' / ');
}

function alertText(a, fallbackDevice) {
	var p = a.params || {};
	var dev = a.device || fallbackDevice || '';

	switch (a.code) {
	case 'emmc_life_a':
	case 'emmc_life_b':
		return _('Life Time %s estimate %s (about %s%%), reached %s threshold %s%%').format(
			p.slot || (a.code === 'emmc_life_a' ? 'A' : 'B'),
			lifeRangeFromPercent(p.percent),
			p.percent,
			levelLabel(a.level),
			p.threshold);
	case 'emmc_pre_eol':
		if (a.level === 'critical')
			return _('Pre EOL status is critical (0x03); the eMMC is near end of life');
		return _('Pre EOL status is warning (0x02); the eMMC is approaching end of life');
	case 'ubi_ro_mode':
		return _('UBI switched to read-only mode; the flash may have serious errors');
	case 'ubi_vol_corrupted':
		return _('UBI volume %s is corrupted').format(p.volume || '');
	case 'ubi_bad_reserve':
		return _('UBI bad block reserve is exhausted (%s bad block(s), 0 reserved)').format(p.bad);
	case 'ubi_bad_ratio':
		return _('UBI bad block ratio %s (%s/%s), reached %s threshold %s%%').format(
			fmtPct(p.ratio), p.bad, p.total, levelLabel(a.level), p.threshold);
	case 'ubi_bad_growth':
		return _('UBI %s bad block count increased: %s -> %s').format(dev, p.prev, p.cur);
	case 'ubi_wear':
		if (a.level === 'attention')
			return _('Max erase count %s is %s of estimated %s P/E cycles').format(
				p.max_ec, fmtPct(p.wear, 1), p.cycles);
		return _('Max erase count %s is %s of estimated %s P/E cycles, reached %s threshold %s%%').format(
			p.max_ec, fmtPct(p.wear, 1), p.cycles, levelLabel(a.level), p.threshold);
	case 'mtd_bad_growth':
		return _('MTD %s (mtd%s) bad block count increased: %s -> %s').format(
			p.name || '', p.num, p.prev, p.cur);
	case 'mtd_ecc_growth':
		return _('MTD %s (mtd%s) uncorrectable ECC errors increased: %s -> %s').format(
			p.name || '', p.num, p.prev, p.cur);
	case 'mtd_ecc_failure':
		return _('MTD %s (mtd%s) reported %s uncorrectable ECC error(s)').format(
			p.name || '', p.num, p.count);
	case 'mtd_bad_ratio':
		return _('MTD bad block ratio %s (%s/%s), reached %s threshold %s%%').format(
			fmtPct(p.ratio), p.bad, p.total, levelLabel(a.level), p.threshold);
	case 'smart_failed':
		return _('SMART overall health check failed');
	case 'smart_wear':
		if (a.level === 'attention')
			return _('SMART used life %s%s').format(
				fmtPct(p.pct, 1), p.source ? (' (' + p.source + ')') : '');
		return _('SMART used life %s%s, reached %s threshold %s%%').format(
			fmtPct(p.pct, 1), p.source ? (' (' + p.source + ')') : '',
			levelLabel(a.level), p.threshold);
	case 'smart_critical_warning':
		return _('NVMe Critical Warning: %s').format(criticalWarningText(p.cw));
	case 'smart_spare':
		return _('NVMe available spare %s%% is below threshold %s%%').format(p.spare, p.threshold);
	case 'fs_unavailable':
		return _('Unable to read filesystem usage for %s').format(p.mountpoint);
	case 'fs_usage':
		return _('Filesystem %s (%s) usage %s reached %s threshold %s%%').format(
			p.mountpoint || '', p.source || '', fmtPct(p.percent, 1), levelLabel(a.level), p.threshold);
	case 'flash_pressure':
		return _('Flash space pressure %s reached %s threshold %s%%').format(
			fmtPct(p.percent, 1), levelLabel(a.level), p.threshold);
	case 'smart_temp':
		return _('SMART temperature %s°C reached %s threshold %s°C').format(
			p.temp, levelLabel(a.level), p.threshold);
	case 'smart_media_growth':
		return _('NVMe media errors increased: %s -> %s').format(p.prev, p.cur);
	case 'smart_media_errors':
		return _('NVMe media errors: %s').format(p.count);
	case 'smart_bad_sectors':
		return _('SMART sector error counts: %s').format(sectorErrorList(p));
	case 'smart_crc':
		return _('SMART UDMA CRC errors: %s (check SATA cable/connector)').format(p.count);
	case 'smart_sector_growth':
		return _('SMART sector errors increased: %s').format(sectorGrowthList(p.changes || []));
	}
	return a.text || '';
}

function ensurePageTitle() {
	var main = document.getElementById('maincontent');
	if (!main)
		return;
	var title = document.getElementById('sh-page-title');
	if (!title) {
		title = E('h2', { 'id': 'sh-page-title', 'name': 'content' }, _('Storage'));
		var tabmenu = document.getElementById('tabmenu');
		if (tabmenu && tabmenu.parentNode === main)
			main.insertBefore(title, tabmenu);
		else
			main.insertBefore(title, main.firstChild);
	} else {
		title.textContent = _('Storage');
	}
}

return view.extend({
	load: function() {
		return this.fetchHealth();
	},

	fetchHealth: function() {
		return fs.exec('/usr/libexec/storage-health', []).then(function(res) {
			var stdout = (res && res.stdout) ? res.stdout.trim() : '';
			try {
				return JSON.parse(stdout || '{}');
			}
			catch (e) {
				return {
					ok: false,
					error: 'invalid_json',
					message: _('Backend returned invalid JSON.'),
					raw_output: stdout
				};
			}
		}).catch(function(err) {
			return {
				ok: false,
				error: 'exec_failed',
				message: _('Failed to execute /usr/libexec/storage-health: %s').format(
					err && err.message ? err.message : err)
			};
		});
	},

	render: function(data) {
		var self = this;
		ensurePageTitle();
		var contentNode = E('div');

		var applyData = function(next) {
			next = next || {};
			dom.content(contentNode, self.renderContent(next));
		};
		applyData(data || {});

		var skipFirst = true;
		var refresh = function() {
			if (skipFirst) {
				skipFirst = false;
				return;
			}
			return self.fetchHealth().then(applyData);
		};
		poll.add(refresh);

		return E('div', { 'class': 'fm-page' }, [
			E('link', { 'rel': 'stylesheet', 'href': L.resource('view/storage-health/status.css') }),
			contentNode
		]);
	},

	renderContent: function(data) {
		if (!data || data.ok !== true)
			return E('div', { 'class': 'alert-message error' }, [
				E('h4', {}, _('Unable to Display Storage Health')),
				E('div', {}, data.message || _('Failed to read storage health information.'))
			]);

		var nodes = [this.overviewSection(data)];

		if (data.alerts && data.alerts.length) {
			var messages = [];
			for (var i = 0; i < data.alerts.length; i++) {
				var a = data.alerts[i];
				var content = [];
				if (a.device)
					content.push(E('strong', {}, a.device + ': '));
				content.push(alertText(a, null));
				messages.push(E('div', { 'class': 'alert-message ' + alertMessageClass(a.level) }, content));
			}
			nodes.push(E('div', { 'class': 'cbi-section fm-alerts' }, [
				E('div', { 'class': 'cbi-title' }, [E('h3', {}, _('Current Alerts'))])
			].concat(messages)));
		}

		if (data.hints && data.hints.length) {
			var hintNodes = [];
			for (var hi = 0; hi < data.hints.length; hi++)
				hintNodes.push(E('div', { 'class': 'alert-message notice' }, hintText(data.hints[hi])));
			nodes.push(E('div', { 'class': 'cbi-section' }, hintNodes));
		}

		var devices = data.devices || [];
		if (devices.length === 0) {
			nodes.push(E('div', { 'class': 'cbi-section' }, [
				E('div', { 'class': 'cbi-title' }, [E('h3', {}, _('No Storage Devices Detected'))]),
				E('p', { 'class': 'cbi-section-descr' }, _('No eMMC, MTD/UBI NAND, SPI NOR, or NVMe/SATA SMART disk devices were found on this system.'))
			]));
		} else {
			var sorted = devices.map(function(d, idx) { return { d: d, idx: idx }; }).sort(function(a, b) {
				var diff = levelRank(b.d.health_level) - levelRank(a.d.health_level);
				return diff !== 0 ? diff : a.idx - b.idx;
			});
			var cards = [];
			for (var di = 0; di < sorted.length; di++)
				cards.push(this.deviceCard(sorted[di].d));
			nodes.push(E('div', { 'class': 'cbi-section' }, [
				E('div', { 'class': 'cbi-title' }, [E('h3', {}, _('Devices'))]),
				E('div', { 'class': 'fm-device-grid' }, cards)
			]));
		}

		return E('div', {}, nodes);
	},

	overviewSection: function(data) {
		var overall = data.overall || {};
		var level = overall.level || 'normal';
		var state = data.alert_state || {};
		var lastAlert = state.last_alert_at ? fmtTime(state.last_alert_at) : _('None');

		var rows = [
			this.tableRow(_('Overall Status'), [statusLabel(level)]),
			this.tableRow(_('Storage Devices'), String(overall.device_count || 0)),
			this.tableRow(_('Alert Count'), String(overall.alert_count || 0)),
			this.tableRow(_('Last Alert'), lastAlert)
		];
		return E('div', { 'class': 'cbi-section' }, [
			E('div', { 'class': 'cbi-title' }, [E('h3', {}, _('Overview'))]),
			E('table', { 'class': 'table' }, rows)
		]);
	},

	tableRow: function(label, content) {
		var cells = Array.isArray(content) ? content : [content];
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td left fm-label-cell' }, label),
			E('td', { 'class': 'td left' }, cells)
		]);
	},

	helpIcon: function(text) {
		return E('span', { 'class': 'fm-help', 'tabindex': '0' }, [
			'?',
			E('span', { 'class': 'fm-tip-body' }, text)
		]);
	},

	metricRow: function(label, value, alertLevel) {
		var children = [];
		if (alertLevel)
			children.push(E('span', { 'class': 'fm-row-flag ' + alertLevel }, '!'));
		if (Array.isArray(value))
			children = children.concat(value);
		else
			children.push(value);
		return E('div', { 'class': 'fm-row' }, [
			E('span', { 'class': 'fm-key' }, label),
			E('span', { 'class': 'fm-val' }, children)
		]);
	},

	lifeBarClass: function(dev, pct) {
		if (pct == null)
			return 'fm-bar fm-bar-na';
		var tone = alertToneFor(dev, ['emmc_life_a', 'emmc_life_b', 'ubi_wear', 'smart_wear']);
		if (!tone) {
			var n = Number(pct) || 0;
			tone = n >= 95 ? 'danger' : (n >= 75 ? 'warning' : '');
		}
		return 'fm-bar' + (tone === 'danger' ? ' fm-bar-danger' : (tone === 'warning' ? ' fm-bar-warning' : ''));
	},

	lifeEstimate: function(dev) {
		if (dev.kind === 'emmc') {
			var vals = [];
			if (dev.life_a_known && isFinite(Number(dev.life_a_percent)))
				vals.push(Number(dev.life_a_percent));
			if (dev.life_b_known && isFinite(Number(dev.life_b_percent)))
				vals.push(Number(dev.life_b_percent));
			if (!vals.length)
				return {
					pct: null,
					value: unknownSpan(),
					help: _('eMMC Life Time A and Life Time B are unavailable; the burn estimate cannot be calculated.')
				};
			var pct = Math.max.apply(null, vals);
			var aText = dev.life_a_known ? lifeRangeFromPercent(dev.life_a_percent) : _('Unknown');
			var bText = dev.life_b_known ? lifeRangeFromPercent(dev.life_b_percent) : _('Unknown');
			return {
				pct: pct,
				value: pct >= 100 ? _('Beyond design life') : Math.round(pct) + '%',
				help: _('eMMC life is the larger of Life Time A and Life Time B (the worse die). Current: Life Time A %s, Life Time B %s.')
					.format(aText, bText)
			};
		}
		if (dev.ubi_name) {
			if (dev.wear_percent != null)
				return {
					pct: dev.wear_percent,
					value: fmtPct(dev.wear_percent, 1),
					help: _('NAND/UBI life is max erase count divided by the configured NAND P/E cycles. Current: max_ec %s → %s.')
						.format(dev.max_ec == null ? '—' : dev.max_ec, fmtPct(dev.wear_percent, 1))
				};
			return {
				pct: null,
				value: unknownSpan(),
				help: dev.max_ec != null
					? _('NAND/UBI life uses max erase count divided by rated NAND P/E cycles. P/E cycles are not configured in Settings; current max_ec is %s.')
						.format(dev.max_ec)
					: _('NAND/UBI life uses max erase count divided by rated NAND P/E cycles. P/E cycles are not configured in Settings.')
			};
		}
		if (dev.kind === 'nvme' || dev.kind === 'ssd' || dev.kind === 'hdd') {
			if (dev.wear_percent != null)
				return {
					pct: dev.wear_percent,
					value: fmtPct(dev.wear_percent, 1),
					help: _('Disk life is the wear percentage reported by the disk firmware. Current source: %s → %s.')
						.format(dev.wear_source || _('Unknown'), fmtPct(dev.wear_percent, 1))
				};
			return {
				pct: null,
				value: unknownSpan(),
				help: _('No firmware wear attribute was recognized (common for HDDs); SMART status and error counters are still monitored.')
			};
		}
		return {
			pct: null,
			value: unknownSpan(),
			help: _('MTD/NOR does not expose a wear counter, so no burn percentage can be calculated; bad blocks and ECC errors are monitored instead.')
		};
	},

	deviceTitle: function(dev) {
		if (dev.kind === 'emmc') {
			var parts = [];
			if (dev.manufacturer && dev.manufacturer !== 'Unknown')
				parts.push(dev.manufacturer);
			if (dev.model && dev.model !== 'Unknown')
				parts.push(dev.model);
			var sub = [];
			if (dev.name)
				sub.push(dev.name);
			if (dev.capacity && dev.capacity !== 'Unknown')
				sub.push(dev.capacity);
			return {
				name: parts.length ? parts.join(' ') : (dev.name || _('Unknown Device')),
				sub: sub.join(' · ')
			};
		}
		if (dev.ubi_name) {
			var name = (dev.mtd_name && dev.mtd_name !== 'Unknown') ? dev.mtd_name : dev.ubi_name;
			var sub = [];
			if (dev.ubi_name)
				sub.push(dev.ubi_name);
			if (dev.capacity && dev.capacity !== 'Unknown')
				sub.push(dev.capacity);
			return { name: name, sub: sub.join(' · ') };
		}
		if (dev.kind === 'nvme' || dev.kind === 'ssd' || dev.kind === 'hdd') {
			var name = (dev.model && dev.model !== 'Unknown') ? dev.model : (dev.name || _('Unknown Device'));
			var sub = [];
			if (dev.serial)
				sub.push(dev.serial);
			if (dev.name)
				sub.push(dev.name);
			if (dev.capacity && dev.capacity !== 'Unknown')
				sub.push(dev.capacity);
			return { name: name, sub: sub.join(' · ') };
		}
		var pnames = [];
		if (dev.partitions && dev.partitions.length) {
			for (var pi = 0; pi < dev.partitions.length; pi++)
				pnames.push(dev.partitions[pi].name);
		}
		var sub = pnames.length
			? _('Partitions: %s').format(pnames.join(', '))
			: _('%s / %s partition(s)').format(val(dev.mtd_type_label), dev.partition_count || 0);
		return { name: dev.name || _('Unknown Device'), sub: sub };
	},

	rawText: function(dev) {
		var lines = [];
		if (dev.kind === 'emmc') {
			lines.push(_('Device: %s').format(val(dev.name)));
			lines.push(_('Brand: %s').format(val(dev.manufacturer)));
			lines.push(_('Model: %s').format(val(dev.model)));
			lines.push(_('MID: %s').format(val(dev.mid)));
			lines.push(_('Capacity: %s').format(val(dev.capacity)));
			lines.push(_('Flash space pressure: %s (%s / %s)').format(
				dev.flash_pressure_percent == null ? '—' : fmtPct(dev.flash_pressure_percent, 1),
				val(dev.used), val(dev.usable)));
			if (dev.filesystems && dev.filesystems.length)
				lines.push(_('Filesystems') + ':\n' + this.filesystemRawLines(dev));
			lines.push(_('MMC Standard: %s').format(val(dev.mmc_version)));
			lines.push(_('EXT_CSD rev %s').format(val(dev.ext_csd_rev)));
			lines.push(_('Raw: Life Time A %s / Life Time B %s / Pre EOL %s').format(
				val(dev.life_a_raw), val(dev.life_b_raw), val(dev.pre_eol_raw)));
		} else if (dev.ubi_name) {
			lines.push(_('Device: %s').format(val(dev.ubi_name)));
			lines.push(_('mtd%s "%s"%s').format(
				dev.mtd_num == null ? '?' : dev.mtd_num,
				val(dev.mtd_name),
				dev.mtd_type_label ? ' (' + dev.mtd_type_label + ')' : ''));
			lines.push(_('Capacity: %s').format(val(dev.capacity)));
			lines.push(_('Erase block: %s / Available PEB: %s / Good PEB: %s').format(
				val(dev.eraseblock),
				dev.avail_eraseblocks == null ? '—' : dev.avail_eraseblocks,
				dev.total_eraseblocks == null ? '—' : dev.total_eraseblocks));
			if (dev.max_ec != null)
				lines.push(_('Max Erase Count: %s').format(dev.max_ec));
			lines.push(_('Raw: Bad PEB %s / Reserved for bad %s / Ratio %s').format(
				dev.bad_peb_count == null ? '—' : dev.bad_peb_count,
				dev.reserved_for_bad == null ? '—' : dev.reserved_for_bad,
				fmtPct(dev.bad_peb_ratio)));
			if (dev.ro_mode)
				lines.push(_('Read-only Mode') + ': ' + _('Yes'));
			lines.push(_('MTD: bad blocks %s / ECC failures %s / Corrected bits %s / ECC strength %s / Bitflip threshold %s').format(
				dev.mtd_bad_blocks == null ? '—' : dev.mtd_bad_blocks,
				dev.mtd_ecc_failures == null ? '—' : dev.mtd_ecc_failures,
				dev.mtd_corrected_bits == null ? '—' : dev.mtd_corrected_bits,
				dev.mtd_ecc_strength == null ? '—' : dev.mtd_ecc_strength,
				dev.mtd_bitflip_threshold == null ? '—' : dev.mtd_bitflip_threshold));
			if (dev.filesystems && dev.filesystems.length)
				lines.push(_('Filesystems') + ':\n' + this.filesystemRawLines(dev));
			if (dev.volumes && dev.volumes.length) {
				var volLines = [];
				for (var vi = 0; vi < dev.volumes.length; vi++) {
					var vol = dev.volumes[vi];
					volLines.push('  ' + (vol.name || vol.id) + ' · ' + (vol.type || 'unknown') + ' · ' +
						_('Data: %s / Reserved LEBs: %s').format(
							vol.data_bytes == null ? '—' : this.fmtBytes(vol.data_bytes),
							vol.reserved_ebs == null ? '—' : vol.reserved_ebs) + ' · ' +
						(vol.corrupted == 1 ? _('Corrupted') : _('Normal')));
				}
				lines.push(_('UBI Volumes') + ':\n' + volLines.join('\n'));
			}
		} else if (dev.kind === 'nvme' || dev.kind === 'ssd' || dev.kind === 'hdd') {
			lines.push(_('Device: %s').format(val(dev.name)));
			if (dev.smart_protocol)
				lines.push(_('Protocol: %s').format(dev.smart_protocol));
			lines.push(_('Model: %s').format(val(dev.model)));
			if (dev.model_family)
				lines.push(_('Model Family: %s').format(dev.model_family));
			if (dev.serial)
				lines.push(_('Serial: %s').format(dev.serial));
			if (dev.firmware)
				lines.push(_('Firmware: %s').format(dev.firmware));
			lines.push(_('Capacity: %s').format(val(dev.capacity)));
			lines.push(_('Usable: %s').format(val(dev.usable)));
			if (dev.used && dev.used !== 'Unknown')
				lines.push(_('Used: %s').format(dev.used));
			if (dev.flash_pressure_percent != null)
				lines.push(_('Flash space pressure: %s').format(fmtPct(dev.flash_pressure_percent, 1)));
			if (dev.filesystems && dev.filesystems.length)
				lines.push(_('Filesystems') + ':\n' + this.filesystemRawLines(dev));
			lines.push(_('SMART Status: %s').format(smartStatusText(dev)));
			if (dev.power_on_hours != null)
				lines.push(_('Power-on Time: %s').format(_('%s hours').format(dev.power_on_hours)));
			if (dev.data_written_bytes != null)
				lines.push(_('Data Written: %s').format(this.fmtBytes(dev.data_written_bytes)));
			if (dev.wear_source)
				lines.push(_('Raw source: %s').format(dev.wear_source));
			if (dev.kind === 'nvme') {
				var cw = dev.critical_warning == null ? '—'
					: (Number(dev.critical_warning) === 0 ? _('None') : '0x' + Number(dev.critical_warning).toString(16));
				var spare = dev.available_spare == null ? '—'
					: _('%s%% (threshold %s%%)').format(dev.available_spare,
						dev.available_spare_threshold == null ? '—' : dev.available_spare_threshold);
				lines.push(_('Critical Warning: %s').format(cw));
				lines.push(_('Available Spare: %s').format(spare));
				lines.push(_('Unsafe Shutdowns: %s').format(dev.unsafe_shutdowns == null ? '—' : dev.unsafe_shutdowns));
				lines.push(_('Media Errors: %s').format(dev.media_errors == null ? '—' : dev.media_errors));
			} else {
				lines.push(_('Reallocated: %s / Pending: %s / Uncorrectable: %s / Reported: %s / CRC: %s').format(
					dev.reallocated_sectors == null ? '—' : dev.reallocated_sectors,
					dev.pending_sectors == null ? '—' : dev.pending_sectors,
					dev.uncorrectable_sectors == null ? '—' : dev.uncorrectable_sectors,
					dev.reported_uncorrect == null ? '—' : dev.reported_uncorrect,
					dev.crc_errors == null ? '—' : dev.crc_errors));
			}
		} else {
			lines.push(_('Device: %s').format(val(dev.name)));
			lines.push(_('Type: %s').format(val(dev.mtd_type_label)));
			lines.push(_('Capacity: %s').format(val(dev.capacity)));
			lines.push(_('Total erase blocks: %s').format(dev.total_blocks == null ? '—' : dev.total_blocks));
			lines.push(_('Bad blocks: %s / ECC failures: %s / Corrected bits: %s').format(
				dev.bad_blocks == null ? 0 : dev.bad_blocks,
				dev.ecc_failures == null ? 0 : dev.ecc_failures,
				dev.corrected_bits == null ? 0 : dev.corrected_bits));
			if (dev.partitions && dev.partitions.length) {
				var partLines = [];
				for (var pi = 0; pi < dev.partitions.length; pi++) {
					var part = dev.partitions[pi];
					partLines.push('  ' + part.name + ' · ' + part.type + ' · ' + part.size);
				}
				lines.push(_('Partitions') + ':\n' + partLines.join('\n'));
			}
		}
		var note = noteText(dev);
		if (note)
			lines.push(note);
		return lines.join('\n');
	},

	deviceCard: function(dev) {
		var statusNode = statusLabel(dev.health_level);

		var title = this.deviceTitle(dev);
		var idNodes = [
			E('span', { 'class': 'label fm-kind' }, dev.kind_label || dev.kind || _('Storage')),
			E('strong', { 'class': 'fm-device-name' }, title.name)
		];
		if (title.sub)
			idNodes.push(E('span', { 'class': 'fm-device-sub' }, title.sub));

		var life = this.lifeEstimate(dev);
		var safe = life.pct == null ? 0 : Math.max(0, Math.min(100, Number(life.pct)));
		var barFill = life.pct == null ? [] : [E('div', { 'style': 'width:' + safe.toFixed(1) + '%' })];
		var rows;
		if (dev.kind === 'emmc')
			rows = this.emmcRows(dev);
		else if (dev.ubi_name)
			rows = this.ubiRows(dev);
		else if (dev.kind === 'nvme' || dev.kind === 'ssd' || dev.kind === 'hdd')
			rows = this.smartRows(dev);
		else
			rows = this.mtdRows(dev);

		var lifeBlock = E('div', { 'class': 'fm-life' }, [
			E('div', { 'class': 'fm-life-row' }, [
				E('span', { 'class': 'fm-key' }, [_('Life Used Estimate'), this.helpIcon(life.help)]),
				E('span', { 'class': 'fm-life-value' }, life.value)
			]),
			E('div', { 'class': this.lifeBarClass(dev, life.pct) }, barFill)
		]);

		var rawBlock = E('div', { 'class': 'fm-raw' }, [
			E('span', { 'class': 'fm-raw-tip', 'tabindex': '0' }, [
				_('Raw data'),
				E('span', { 'class': 'fm-tip-body' }, this.rawText(dev))
			])
		]);

		return E('article', { 'class': 'fm-device' }, [
			E('div', { 'class': 'fm-device-head' }, [
				E('div', { 'class': 'fm-device-id' }, idNodes),
				statusNode
			]),
			E('div', { 'class': 'fm-device-body' }, [
				lifeBlock,
				E('div', { 'class': 'fm-metrics' }, rows)
			]),
			rawBlock
		]);
	},

	emmcRows: function(dev) {
		var rows = [];
		rows.push(this.metricRow(_('Life Time A'),
			dev.life_a_known ? lifeRangeFromPercent(dev.life_a_percent) : unknownSpan(),
			alertLevelFor(dev, ['emmc_life_a'])));
		rows.push(this.metricRow(_('Life Time B'),
			dev.life_b_known ? lifeRangeFromPercent(dev.life_b_percent) : unknownSpan(),
			alertLevelFor(dev, ['emmc_life_b'])));

		var preEol = preEolLabel(dev);
		var preEolNode = preEol;
		if (dev.pre_eol_code === 2)
			preEolNode = E('span', { 'class': 'label warning' }, preEol);
		else if (dev.pre_eol_code === 3)
			preEolNode = E('span', { 'class': 'label fm-critical' }, preEol);
		else if (dev.pre_eol_code !== 1)
			preEolNode = unknownSpan();
		rows.push(this.metricRow(_('Pre EOL Status'), preEolNode));
		rows.push(this.metricRow(_('Flash Space Pressure'),
			dev.flash_pressure_percent == null ? '—' : fmtPct(dev.flash_pressure_percent, 1),
			alertLevelFor(dev, ['flash_pressure'])));
		rows.push(this.metricRow(_('Filesystem Usage'),
			this.filesystemUsageText(dev),
			alertLevelFor(dev, ['fs_usage', 'fs_unavailable'])));
		return rows;
	},

	ubiRows: function(dev) {
		var rows = [];
		var bad = Number(dev.bad_peb_count) || 0;
		var reserve = Number(dev.reserved_for_bad) || 0;
		var reservePct = (bad + reserve) > 0 ? bad * 100 / (bad + reserve) : 0;
		var badText = dev.bad_peb_count == null ? '—'
			: String(dev.bad_peb_count) + ' (' + fmtPct(dev.bad_peb_ratio) + ')';
		rows.push(this.metricRow(_('Bad Blocks'), badText,
			alertLevelFor(dev, ['ubi_bad_ratio', 'ubi_bad_growth', 'mtd_bad_growth'])));
		rows.push(this.metricRow(_('Bad Block Reserve'), fmtPct(reservePct, 1),
			alertLevelFor(dev, ['ubi_bad_reserve'])));
		rows.push(this.metricRow(_('Uncorrectable ECC Errors'),
			dev.mtd_ecc_failures == null ? '—' : String(dev.mtd_ecc_failures),
			alertLevelFor(dev, ['mtd_ecc_failure', 'mtd_ecc_growth'])));
		rows.push(this.metricRow(_('Filesystem Usage'),
			this.filesystemUsageText(dev),
			alertLevelFor(dev, ['fs_usage', 'fs_unavailable'])));

		if ((dev.volumes && dev.volumes.length) || dev.ro_mode) {
			var names = [];
			if (dev.ro_mode)
				names.push(_('Read-only'));
			if (dev.volumes && dev.volumes.length) {
				for (var vi = 0; vi < dev.volumes.length; vi++) {
					var vol = dev.volumes[vi];
					var volName = vol.name || vol.id;
					names.push(vol.corrupted == 1 ? volName + ' (' + _('Corrupted') + ')' : volName);
				}
			}
			rows.push(this.metricRow(_('Volumes'), names.join(', ') || '—',
				alertLevelFor(dev, ['ubi_ro_mode', 'ubi_vol_corrupted'])));
		}
		return rows;
	},

	smartRows: function(dev) {
		var rows = [];
		var statusText = smartStatusText(dev);
		var statusNode = dev.smart_passed === false
			? E('span', { 'class': 'label fm-critical' }, statusText)
			: statusText;
		rows.push(this.metricRow(_('SMART Status'), statusNode));

		if (dev.kind === 'nvme') {
			if (dev.critical_warning == null) {
				rows.push(this.metricRow(_('Critical Warning'), '—'));
			} else {
				var cw = Number(dev.critical_warning) || 0;
				rows.push(this.metricRow(_('Critical Warning'), criticalWarningText(cw),
					alertLevelFor(dev, ['smart_critical_warning'])));
			}
			rows.push(this.metricRow(_('Media Errors'),
				dev.media_errors == null ? '—' : String(dev.media_errors),
				alertLevelFor(dev, ['smart_media_errors', 'smart_media_growth'])));
			if (dev.available_spare == null) {
				rows.push(this.metricRow(_('Available Spare'), '—'));
			} else {
				rows.push(this.metricRow(_('Available Spare'), String(dev.available_spare) + '%',
					alertLevelFor(dev, ['smart_spare'])));
			}
		} else {
			var total = (Number(dev.reallocated_sectors) || 0) + (Number(dev.pending_sectors) || 0) +
				(Number(dev.uncorrectable_sectors) || 0) + (Number(dev.reported_uncorrect) || 0);
			rows.push(this.metricRow(_('Sector Errors'), String(total),
				alertLevelFor(dev, ['smart_bad_sectors', 'smart_sector_growth'])));
			rows.push(this.metricRow(_('UDMA CRC Errors'),
				dev.crc_errors == null ? '—' : String(dev.crc_errors),
				alertLevelFor(dev, ['smart_crc'])));
		}
		if (dev.kind === 'nvme' || dev.kind === 'ssd') {
			rows.push(this.metricRow(_('Flash Space Pressure'),
				dev.flash_pressure_percent == null ? '—' : fmtPct(dev.flash_pressure_percent, 1),
				alertLevelFor(dev, ['flash_pressure'])));
		}
		rows.push(this.metricRow(_('Filesystem Usage'),
			this.filesystemUsageText(dev),
			alertLevelFor(dev, ['fs_usage', 'fs_unavailable'])));
		rows.push(this.metricRow(_('Temperature'),
			dev.temperature_c == null ? '—' : _('%s °C').format(dev.temperature_c),
			alertLevelFor(dev, ['smart_temp'])));
		return rows;
	},

	mtdRows: function(dev) {
		var rows = [];
		var ratio = Number(dev.bad_block_ratio) || 0;
		var badCount = dev.bad_blocks == null ? 0 : Number(dev.bad_blocks);
		var badValue = badCount > 0 ? String(badCount) + ' (' + fmtPct(ratio) + ')' : '0';
		rows.push(this.metricRow(_('Bad Blocks'), badValue,
			alertLevelFor(dev, ['mtd_bad_ratio', 'mtd_bad_growth'])));
		rows.push(this.metricRow(_('Uncorrectable ECC Errors'),
			String(dev.ecc_failures == null ? 0 : dev.ecc_failures),
			alertLevelFor(dev, ['mtd_ecc_failure', 'mtd_ecc_growth'])));
		var partCount = dev.partition_count != null ? dev.partition_count
			: (dev.partitions && dev.partitions.length ? dev.partitions.length : 0);
		rows.push(this.metricRow(_('Partitions'), String(partCount)));
		return rows;
	},

	filesystemUsageText: function(dev) {
		if (dev.fs_usage_percent == null)
			return '—';
		var text = fmtPct(dev.fs_usage_percent, 1);
		if (dev.fs_usage_mountpoint)
			text += ' (' + dev.fs_usage_mountpoint + ')';
		return text;
	},

	filesystemRawLines: function(dev) {
		var lines = [];
		if (!dev.filesystems)
			return '';
		for (var i = 0; i < dev.filesystems.length; i++) {
			var fs = dev.filesystems[i];
			lines.push('  ' + fs.mountpoint + ' (' + fs.source + ') · ' + fmtPct(fs.percent, 1) +
				' · ' + this.fmtBytes(fs.used_bytes) + ' / ' + this.fmtBytes(fs.total_bytes));
		}
		return lines.join('\n');
	},

	fmtBytes: function(bytes) {
		bytes = Number(bytes);
		if (!isFinite(bytes) || bytes < 0)
			return _('Unknown');
		if (bytes >= 1073741824)
			return (bytes / 1073741824).toFixed(2) + ' GiB';
		if (bytes >= 1048576)
			return (bytes / 1048576).toFixed(2) + ' MiB';
		if (bytes >= 1024)
			return (bytes / 1024).toFixed(1) + ' KiB';
		return bytes + ' B';
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
