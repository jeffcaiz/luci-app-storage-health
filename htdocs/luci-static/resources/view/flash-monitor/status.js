'use strict';
'require view';
'require fs';

function levelClass(level) {
	if (level === 'critical')
		return 'is-danger';
	if (level === 'warning')
		return 'is-warning';
	if (level === 'attention')
		return 'is-attention';
	return 'is-normal';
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

function progressClass(percent) {
	percent = Number(percent) || 0;
	if (percent >= 95)
		return 'is-danger';
	if (percent >= 75)
		return 'is-warning';
	if (percent >= 55)
		return 'is-attention';
	return 'is-normal';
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

function preEolClass(dev) {
	if (dev.pre_eol_code === 3)
		return 'is-danger';
	if (dev.pre_eol_code === 2)
		return 'is-warning';
	return 'is-normal';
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
		return _('UBI bad block ratio %s%% (%s/%s), reached %s threshold %s%%').format(
			fmtPct(p.ratio), p.bad, p.total, levelLabel(a.level), p.threshold);
	case 'ubi_bad_growth':
		return _('UBI %s bad block count increased: %s -> %s').format(dev, p.prev, p.cur);
	case 'ubi_wear':
		if (a.level === 'attention')
			return _('Max erase count %s is %s%% of estimated %s P/E cycles').format(
				p.max_ec, fmtPct(p.wear, 1), p.cycles);
		return _('Max erase count %s is %s%% of estimated %s P/E cycles, reached %s threshold %s%%').format(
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
		return _('MTD bad block ratio %s%% (%s/%s), reached %s threshold %s%%').format(
			fmtPct(p.ratio), p.bad, p.total, levelLabel(a.level), p.threshold);
	case 'smart_failed':
		return _('SMART overall health check failed');
	case 'smart_wear':
		if (a.level === 'attention')
			return _('SMART used life %s%%%s').format(
				fmtPct(p.pct, 1), p.source ? (' (' + p.source + ')') : '');
		return _('SMART used life %s%%%s, reached %s threshold %s%%').format(
			fmtPct(p.pct, 1), p.source ? (' (' + p.source + ')') : '',
			levelLabel(a.level), p.threshold);
	case 'smart_critical_warning':
		return _('NVMe Critical Warning: %s').format(criticalWarningText(p.cw));
	case 'smart_spare':
		return _('NVMe available spare %s%% is below threshold %s%%').format(p.spare, p.threshold);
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

function summaryText(data) {
	var overall = data.overall || {};
	var count = Number(overall.device_count) || 0;
	var alerts = Number(overall.alert_count) || 0;
	if (count === 0)
		return _('No eMMC, NAND, NOR or SMART disk devices detected.');
	if (alerts === 0)
		return _('All storage devices are healthy. Keep regular backups.');
	return _('Detected %s alert(s), highest level: %s.').format(alerts, levelLabel(overall.level));
}

return view.extend({
	load: function() {
		return this.fetchHealth();
	},

	fetchHealth: function() {
		return fs.exec('/usr/libexec/flash-monitor', []).then(function(res) {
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
				message: _('Failed to execute /usr/libexec/flash-monitor: %s').format(
					err && err.message ? err.message : err)
			};
		});
	},

	render: function(data) {
		return E('div', { 'class': 'fm-page' }, [
			E('style', {}, this.styles()),
			E('div', { 'class': 'fm-header' }, [
				E('div', { 'class': 'fm-title-wrap' }, [
					E('h2', {}, _('Flash Health')),
					E('div', { 'class': 'fm-subtitle' }, _('eMMC / NAND / NVMe / SATA health monitoring and alerts'))
				]),
				E('div', { 'class': 'fm-header-actions' }, [
					E('button', {
						'class': 'btn cbi-button cbi-button-neutral',
						'click': function() { window.location.reload(); }
					}, _('Refresh')),
					E('button', {
						'class': 'btn cbi-button cbi-button-action',
						'click': function(ev) {
							ev.preventDefault();
							fs.exec('/usr/libexec/flash-monitor', ['check']).then(function() {
								window.location.reload();
							}).catch(function() {
								window.location.reload();
							});
						}
					}, _('Check Alerts Now')),
					E('a', {
						'class': 'btn cbi-button cbi-button-apply',
						'href': L.url('admin', 'services', 'flash-monitor', 'settings')
					}, _('Alert Settings'))
				])
			]),
			this.renderContent(data || {})
		]);
	},

	renderContent: function(data) {
		if (!data || data.ok !== true)
			return this.renderError(data || {});

		var children = [this.heroCard(data)];
		if (data.alerts && data.alerts.length)
			children.push(this.alertPanel(data.alerts));
		if (data.hints && data.hints.length)
			children.push(this.hintPanel(data.hints));

		var devices = data.devices || [];
		if (devices.length === 0) {
			children.push(E('div', { 'class': 'fm-panel fm-empty' }, [
				E('div', { 'class': 'fm-panel-title' }, _('No Storage Devices Detected')),
				E('div', { 'class': 'fm-empty-note' }, _('No eMMC, MTD/UBI NAND, SPI NOR, or NVMe/SATA SMART disk devices were found on this system.'))
			]));
		} else {
			for (var i = 0; i < devices.length; i++)
				children.push(this.deviceCard(devices[i]));
		}

		return E('div', { 'class': 'fm-content' }, children);
	},

	renderError: function(data) {
		return E('div', { 'class': 'fm-content' }, [
			E('div', { 'class': 'fm-alert' }, [
				E('div', { 'class': 'fm-alert-title' }, _('Unable to Display Flash Health')),
				E('div', {}, data.message || _('Failed to read flash health information.'))
			])
		]);
	},

	heroCard: function(data) {
		var overall = data.overall || {};
		var level = overall.level || 'normal';
		var state = data.alert_state || {};
		var lastAlert = state.last_alert_at ? fmtTime(state.last_alert_at) : _('None');

		return E('div', { 'class': 'fm-hero ' + levelClass(level) }, [
			E('div', { 'class': 'fm-hero-main' }, [
				E('div', { 'class': 'fm-label' }, _('Overall Status')),
				E('div', { 'class': 'fm-hero-status' }, levelLabel(level)),
				E('div', { 'class': 'fm-hero-note' }, summaryText(data))
			]),
			E('div', { 'class': 'fm-hero-facts' }, [
				E('div', {}, [
					E('span', {}, _('Storage Devices')),
					E('strong', {}, String(overall.device_count || 0))
				]),
				E('div', {}, [
					E('span', {}, _('Alerts')),
					E('strong', {}, String(overall.alert_count || 0))
				]),
				E('div', {}, [
					E('span', {}, _('Last Alert')),
					E('strong', { 'class': 'fm-fact-time' }, lastAlert)
				])
			])
		]);
	},

	alertPanel: function(alerts) {
		return E('div', { 'class': 'fm-panel' }, [
			E('div', { 'class': 'fm-panel-title' }, _('Current Alerts')),
			this.alertList(alerts, false)
		]);
	},

	hintPanel: function(hints) {
		var rows = [];
		for (var i = 0; i < hints.length; i++)
			rows.push(E('div', { 'class': 'fm-hint' }, hintText(hints[i])));
		return E('div', { 'class': 'fm-panel' }, [
			E('div', { 'class': 'fm-panel-title' }, _('Notice')),
			E('div', { 'class': 'fm-hint-list' }, rows)
		]);
	},

	alertList: function(alerts, compact, deviceName) {
		var rows = [];
		for (var i = 0; i < alerts.length; i++) {
			var a = alerts[i];
			rows.push(E('div', { 'class': 'fm-alert-row ' + levelClass(a.level) }, [
				E('span', { 'class': 'fm-status-pill ' + levelClass(a.level) }, levelLabel(a.level)),
				E('div', { 'class': 'fm-alert-text' }, [
					E('strong', {}, a.device ? (a.device + ': ') : ''),
					alertText(a, deviceName)
				])
			]));
		}
		return E('div', { 'class': 'fm-alert-list' + (compact ? ' is-compact' : '') }, rows);
	},

	deviceCard: function(dev) {
		var cls = levelClass(dev.health_level || 'normal');
		var body = [
			E('div', { 'class': 'fm-device-head' }, [
				E('div', { 'class': 'fm-device-title' }, [
					E('span', { 'class': 'fm-kind-badge' }, dev.kind_label || dev.kind || _('Storage')),
					E('strong', {}, dev.name || _('Unknown Device'))
				]),
				E('span', { 'class': 'fm-status-pill ' + cls }, levelLabel(dev.health_level))
			]),
			E('div', { 'class': 'fm-device-suggestion' }, suggestionFor(dev.health_level))
		];

		if (dev.kind === 'emmc')
			body.push(this.renderEmmc(dev));
		else if (dev.ubi_name)
			body.push(this.renderUbi(dev));
		else if (dev.kind === 'nvme' || dev.kind === 'ssd' || dev.kind === 'hdd')
			body.push(this.renderSmart(dev));
		else
			body.push(this.renderMtd(dev));

		var note = noteText(dev);
		if (note)
			body.push(E('div', { 'class': 'fm-hint' }, note));

		if (dev.alerts && dev.alerts.length)
			body.push(E('div', { 'class': 'fm-device-alerts' }, [
				E('div', { 'class': 'fm-sub-title' }, _('Device Alerts')),
				this.alertList(dev.alerts, true, dev.name)
			]));

		if (dev.kind === 'emmc' && dev.raw_output)
			body.push(E('details', { 'class': 'fm-details' }, [
				E('summary', {}, _('Raw Data')),
				E('pre', { 'class': 'fm-pre' }, dev.raw_output)
			]));

		return E('div', { 'class': 'fm-device ' + cls }, body);
	},

	infoCard: function(label, value, note) {
		var children = [
			E('div', { 'class': 'fm-card-label' }, label),
			E('div', { 'class': 'fm-card-value' }, value)
		];
		if (note)
			children.push(E('div', { 'class': 'fm-card-note' }, note));
		return E('div', { 'class': 'fm-card' }, children);
	},

	progressRow: function(label, raw, range, percent) {
		var safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
		return E('div', { 'class': 'fm-progress-row' }, [
			E('div', { 'class': 'fm-progress-meta' }, [
				E('div', {}, [
					E('strong', {}, label),
					E('span', { 'class': 'fm-raw-badge' }, raw || _('Unknown'))
				]),
				E('span', {}, range || _('Unknown'))
			]),
			E('div', { 'class': 'fm-progress-track' }, [
				E('div', {
					'class': 'fm-progress-fill ' + progressClass(safePercent),
					'style': 'width:' + safePercent + '%'
				})
			])
		]);
	},

	renderEmmc: function(dev) {
		var children = [
			E('div', { 'class': 'fm-grid fm-grid-2' }, [
				this.infoCard(_('Brand'), val(dev.manufacturer),
					_('Model: %s / MID: %s').format(val(dev.model), val(dev.mid))),
				this.infoCard(_('MMC Standard'), val(dev.mmc_version),
					_('EXT_CSD rev %s').format(val(dev.ext_csd_rev))),
				this.infoCard(_('Capacity'), val(dev.capacity),
					_('Space usage: %s / %s').format(val(dev.used), val(dev.usable))),
				this.infoCard(_('Device'), dev.name || _('Unknown'), _('Whole eMMC device'))
			]),
			E('div', { 'class': 'fm-panel' }, [
				E('div', { 'class': 'fm-panel-title' }, _('Life Time Estimate')),
				this.progressRow('Life Time A', val(dev.life_a_raw),
					dev.life_a_known ? lifeRangeFromPercent(dev.life_a_percent) : _('Unknown'),
					dev.life_a_percent),
				this.progressRow('Life Time B', val(dev.life_b_raw),
					dev.life_b_known ? lifeRangeFromPercent(dev.life_b_percent) : _('Unknown'),
					dev.life_b_percent)
			]),
			E('div', { 'class': 'fm-eol-card ' + preEolClass(dev) }, [
				E('div', {}, [
					E('div', { 'class': 'fm-card-label' }, _('Pre EOL Status')),
					E('div', { 'class': 'fm-eol-status' }, preEolLabel(dev))
				]),
				E('div', { 'class': 'fm-raw-badge' }, val(dev.pre_eol_raw))
			])
		];
		return E('div', { 'class': 'fm-device-body' }, children);
	},

	renderUbi: function(dev) {
		var children = [];
		var wearText = dev.wear_percent == null
			? (dev.wear_configured ? _('Unknown') : _('P/E cycles not configured'))
			: _('About %s used').format(fmtPct(dev.wear_percent, 1));
		var eccNote = _('Corrected bits: %s / ECC strength: %s').format(
			dev.mtd_corrected_bits == null ? '—' : dev.mtd_corrected_bits,
			dev.mtd_ecc_strength == null ? '—' : dev.mtd_ecc_strength);
		var mtdNote = _('mtd%s "%s"%s').format(
			dev.mtd_num == null ? '?' : dev.mtd_num,
			val(dev.mtd_name),
			dev.mtd_type_label ? ' (' + dev.mtd_type_label + ')' : '');

		children.push(E('div', { 'class': 'fm-grid fm-grid-3' }, [
			this.infoCard(_('Type'), dev.kind_label || 'NAND / UBI', mtdNote),
			this.infoCard(_('Capacity'), val(dev.capacity),
				_('Erase block: %s / Available PEB: %s / Good PEB: %s').format(
					val(dev.eraseblock),
					dev.avail_eraseblocks == null ? '—' : dev.avail_eraseblocks,
					dev.total_eraseblocks == null ? '—' : dev.total_eraseblocks)),
			this.infoCard(_('Bad Blocks'), _('%s').format(dev.bad_peb_count == null ? '—' : dev.bad_peb_count),
				_('Ratio %s / Bad block reserve: %s').format(
					fmtPct(dev.bad_peb_ratio),
					dev.reserved_for_bad == null ? '—' : dev.reserved_for_bad)),
			this.infoCard(_('Max Erase Count'), dev.max_ec == null ? '—' : String(dev.max_ec), wearText),
			this.infoCard(_('Uncorrectable ECC Errors'),
				dev.mtd_ecc_failures == null ? '—' : String(dev.mtd_ecc_failures), eccNote),
			this.infoCard(_('Read-only Mode'), dev.ro_mode ? _('Yes') : _('No'),
				_('UBI volumes: %s').format((dev.volumes && dev.volumes.length) ? dev.volumes.length : 0))
		]));

		var bad = Number(dev.bad_peb_count) || 0;
		var reserve = Number(dev.reserved_for_bad) || 0;
		var reservePercent = (bad + reserve) > 0 ? bad * 100 / (bad + reserve) : 0;
		var panelRows = [
			this.progressRow(_('Bad Block Reserve Usage'),
				_('Bad %s / Reserve %s').format(bad, reserve),
				_('Used %s').format(fmtPct(reservePercent, 1)), reservePercent)
		];
		if (dev.wear_percent != null)
			panelRows.push(this.progressRow(_('Wear Estimate'), 'max_ec=' + dev.max_ec,
				_('About %s used').format(fmtPct(dev.wear_percent, 1)), dev.wear_percent));

		children.push(E('div', { 'class': 'fm-panel' }, [
			E('div', { 'class': 'fm-panel-title' }, _('NAND / UBI Health Metrics'))
		].concat(panelRows)));

		if (dev.volumes && dev.volumes.length) {
			var volRows = [];
			for (var i = 0; i < dev.volumes.length; i++) {
				var v = dev.volumes[i];
				volRows.push(E('div', { 'class': 'fm-volume-row' }, [
					E('strong', {}, v.name || v.id),
					E('span', { 'class': 'fm-raw-badge' }, v.type || 'unknown'),
					E('span', {}, _('Data: %s / Reserved LEBs: %s').format(
						v.data_bytes == null ? '—' : this.fmtBytes(v.data_bytes),
						v.reserved_ebs == null ? '—' : v.reserved_ebs)),
					v.corrupted == 1
						? E('span', { 'class': 'fm-status-pill is-danger' }, _('Corrupted'))
						: E('span', { 'class': 'fm-status-pill is-normal' }, _('Normal'))
				]));
			}
			children.push(E('div', { 'class': 'fm-panel' }, [
				E('div', { 'class': 'fm-panel-title' }, _('UBI Volumes')),
				E('div', { 'class': 'fm-volume-list' }, volRows)
			]));
		}

		return E('div', { 'class': 'fm-device-body' }, children);
	},

	renderSmart: function(dev) {
		var passedText = smartStatusText(dev);
		var modelNote = _('Model: %s').format(val(dev.model)) +
			(dev.serial ? _(' / Serial: %s').format(dev.serial) : '') +
			(dev.firmware ? _(' / Firmware: %s').format(dev.firmware) : '');

		var children = [
			E('div', { 'class': 'fm-grid fm-grid-3' }, [
				this.infoCard(_('Type'), (dev.kind_label || 'SMART') + ' / ' + (dev.smart_protocol || 'SMART'), modelNote),
				this.infoCard(_('Capacity'), val(dev.capacity), _('Usable: %s').format(val(dev.usable))),
				this.infoCard(_('SMART Status'), passedText,
					dev.standby ? _('Skipped with -n standby') : 'smartctl'),
				this.infoCard(_('Temperature'), dev.temperature_c == null ? '—' : _('%s °C').format(dev.temperature_c), null),
				this.infoCard(_('Power-on Time'), dev.power_on_hours == null ? '—' : _('%s hours').format(dev.power_on_hours), null),
				this.infoCard(_('Data Written'), dev.data_written_bytes == null ? '—' : this.fmtBytes(dev.data_written_bytes), null)
			])
		];

		if (dev.wear_percent != null) {
			var wearLabel = dev.kind === 'nvme'
				? _('NVMe Used Life')
				: _('Vendor Wear Attribute (%s)').format(val(dev.wear_source));
			var remain = Math.max(0, 100 - Number(dev.wear_percent));
			children.push(E('div', { 'class': 'fm-panel' }, [
				E('div', { 'class': 'fm-panel-title' }, _('Life Time Estimate')),
				this.progressRow(wearLabel, dev.wear_source || '',
					_('Used %s / Remaining %s').format(fmtPct(dev.wear_percent, 1), fmtPct(remain, 1)),
					dev.wear_percent)
			]));
		}

		var extra = [];
		if (dev.kind === 'nvme') {
			var cw = dev.critical_warning == null ? '—'
				: (Number(dev.critical_warning) === 0 ? _('None') : '0x' + Number(dev.critical_warning).toString(16));
			var spare = dev.available_spare == null ? '—'
				: _('%s%% (threshold %s%%)').format(dev.available_spare,
					dev.available_spare_threshold == null ? '—' : dev.available_spare_threshold);
			extra.push(E('div', {}, _('Critical Warning: %s').format(cw)));
			extra.push(E('div', {}, _('Media Errors: %s').format(dev.media_errors == null ? '—' : dev.media_errors)));
			extra.push(E('div', {}, _('Available Spare: %s').format(spare)));
			extra.push(E('div', {}, _('Unsafe Shutdowns: %s').format(dev.unsafe_shutdowns == null ? '—' : dev.unsafe_shutdowns)));
		}
		else {
			extra.push(E('div', {}, _('Reallocated Sectors: %s').format(dev.reallocated_sectors == null ? '—' : dev.reallocated_sectors)));
			extra.push(E('div', {}, _('Pending Sectors: %s').format(dev.pending_sectors == null ? '—' : dev.pending_sectors)));
			extra.push(E('div', {}, _('Uncorrectable Sectors: %s').format(dev.uncorrectable_sectors == null ? '—' : dev.uncorrectable_sectors)));
			extra.push(E('div', {}, _('Reported Errors: %s').format(dev.reported_uncorrect == null ? '—' : dev.reported_uncorrect)));
			if (dev.crc_errors != null)
				extra.push(E('div', {}, _('UDMA CRC Errors: %s').format(dev.crc_errors)));
		}
		children.push(E('div', { 'class': 'fm-panel' }, [
			E('div', { 'class': 'fm-panel-title' }, _('SMART Details')),
			E('div', { 'class': 'fm-smart-details' }, extra)
		]));

		return E('div', { 'class': 'fm-device-body' }, children);
	},

	renderMtd: function(dev) {
		var children = [
			E('div', { 'class': 'fm-grid fm-grid-3' }, [
				this.infoCard(_('Type'), dev.kind_label || 'MTD',
					_('%s / %s partition(s)').format(val(dev.mtd_type_label), dev.partition_count || 0)),
				this.infoCard(_('Capacity'), val(dev.capacity),
					_('Total erase blocks: %s').format(dev.total_blocks == null ? '—' : dev.total_blocks)),
				this.infoCard(_('Bad Blocks'), _('%s').format(dev.bad_blocks == null ? 0 : dev.bad_blocks),
					_('Ratio %s').format(fmtPct(dev.bad_block_ratio))),
				this.infoCard(_('Uncorrectable ECC Errors'), String(dev.ecc_failures == null ? 0 : dev.ecc_failures), null),
				this.infoCard(_('Corrected Bits'), String(dev.corrected_bits == null ? 0 : dev.corrected_bits), null),
				this.infoCard(_('Wear Estimate'), dev.max_ec == null ? _('Not supported') : String(dev.max_ec),
					dev.max_ec == null ? _('No erase counter provided by MTD') : null)
			]),
			E('div', { 'class': 'fm-panel' }, [
				E('div', { 'class': 'fm-panel-title' }, _('Bad Block Ratio')),
				this.progressRow(_('Bad Block Ratio'),
					_('%s / %s').format(dev.bad_blocks || 0, dev.total_blocks || 0),
					fmtPct(dev.bad_block_ratio), dev.bad_block_ratio)
			])
		];

		if (dev.partitions && dev.partitions.length) {
			var rows = [];
			for (var i = 0; i < dev.partitions.length; i++) {
				var p = dev.partitions[i];
				rows.push(E('tr', {}, [
					E('td', {}, 'mtd' + p.num),
					E('td', {}, p.name),
					E('td', {}, p.type),
					E('td', {}, p.size),
					E('td', {}, String(p.bad_blocks == null ? 0 : p.bad_blocks)),
					E('td', {}, String(p.ecc_failures == null ? 0 : p.ecc_failures)),
					E('td', {}, String(p.corrected_bits == null ? 0 : p.corrected_bits))
				]));
			}
			children.push(E('details', { 'class': 'fm-details' }, [
				E('summary', {}, _('MTD Partitions')),
				E('div', { 'class': 'fm-table-wrap' }, [
					E('table', { 'class': 'fm-table' }, [
						E('thead', {}, [E('tr', {}, [
							E('th', {}, _('Index')), E('th', {}, _('Name')), E('th', {}, _('Type')),
							E('th', {}, _('Capacity')), E('th', {}, _('Bad Blocks')),
							E('th', {}, _('ECC Failures')), E('th', {}, _('Corrected Bits'))
						])]),
						E('tbody', {}, rows)
					])
				])
			]));
		}

		return E('div', { 'class': 'fm-device-body' }, children);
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

	styles: function() {
		return [
			'.fm-page{max-width:1280px;margin:0 auto;padding:4px 0 28px;color:#172033}',
			'.fm-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin:6px 0 18px}',
			'.fm-title-wrap{min-width:0}',
			'.fm-header h2{margin:0;font-size:26px;line-height:1.2;font-weight:750}',
			'.fm-subtitle{margin-top:6px;color:#68758a;font-size:13px}',
			'.fm-header-actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}',
			'.fm-page~.cbi-page-actions,.fm-page+.cbi-page-actions,.cbi-page-actions{display:none!important}',
			'.fm-content{display:grid;gap:16px}',
			'.fm-card,.fm-panel,.fm-eol-card,.fm-alert,.fm-hero-card,.fm-hero,.fm-device{background:#fff;border:1px solid #e3e8ef;border-radius:8px;box-shadow:0 8px 24px rgba(24,39,75,.06)}',
			'.is-normal{--tone:#18a058;--tone-bg:#ecfdf3;--tone-soft:#d7f6e4}',
			'.is-attention{--tone:#0f7ab8;--tone-bg:#eef7ff;--tone-soft:#d7ecfb}',
			'.is-warning{--tone:#d97706;--tone-bg:#fff7ed;--tone-soft:#ffedd5}',
			'.is-danger{--tone:#dc2626;--tone-bg:#fef2f2;--tone-soft:#fee2e2}',
			'.fm-hero{display:flex;align-items:stretch;justify-content:space-between;gap:18px;overflow:hidden;border-left:6px solid var(--tone);background:linear-gradient(90deg,var(--tone-bg),#fff 64%)}',
			'.fm-hero-main{padding:22px 24px;min-width:0}',
			'.fm-label{color:#68758a;font-size:13px;font-weight:600}',
			'.fm-hero-status{margin-top:8px;color:var(--tone);font-size:42px;line-height:1;font-weight:800}',
			'.fm-hero-note{margin-top:12px;color:#4b5563;font-size:14px;line-height:1.55}',
			'.fm-hero-facts{display:grid;grid-template-columns:repeat(3,minmax(110px,1fr));gap:1px;min-width:420px;background:#edf1f6;border-left:1px solid #edf1f6}',
			'.fm-hero-facts>div{display:flex;flex-direction:column;justify-content:center;gap:8px;padding:18px;background:rgba(255,255,255,.82)}',
			'.fm-hero-facts span{color:#68758a;font-size:12px;font-weight:650}',
			'.fm-hero-facts strong{color:#111827;font-size:18px;line-height:1.2}',
			'.fm-fact-time{font-size:13px!important}',
			'.fm-panel{padding:18px}',
			'.fm-panel-title{font-size:18px;font-weight:700;margin-bottom:14px}',
			'.fm-empty-note{color:#68758a;font-size:14px;line-height:1.6}',
			'.fm-device{padding:18px;border-left:5px solid var(--tone);background:linear-gradient(90deg,var(--tone-bg),#fff 24%)}',
			'.fm-device-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}',
			'.fm-device-title{display:flex;align-items:center;gap:10px;min-width:0;flex-wrap:wrap}',
			'.fm-device-title strong{font-size:18px;color:#111827;word-break:break-word}',
			'.fm-kind-badge{display:inline-flex;align-items:center;border-radius:999px;background:#eef2f7;color:#334155;padding:3px 9px;font-size:12px;font-weight:700;white-space:nowrap}',
			'.fm-device-suggestion{margin:10px 0 14px;color:#4b5563;font-size:13px;line-height:1.55}',
			'.fm-device-body{display:grid;gap:14px}',
			'.fm-status-pill{display:inline-flex;align-items:center;border-radius:999px;padding:4px 10px;font-size:12px;font-weight:700;background:var(--tone-soft);color:var(--tone);white-space:nowrap}',
			'.fm-grid{display:grid;gap:12px}',
			'.fm-grid-2{grid-template-columns:repeat(2,minmax(0,1fr))}',
			'.fm-grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}',
			'.fm-card{padding:14px;min-height:92px;display:flex;flex-direction:column;gap:7px;box-shadow:none;background:#fbfcfe}',
			'.fm-card-label{color:#68758a;font-size:12px;font-weight:600}',
			'.fm-card-value{font-size:20px;line-height:1.25;font-weight:750;color:#111827;word-break:break-word}',
			'.fm-card-note{color:#68758a;font-size:12px;line-height:1.45;word-break:break-word}',
			'.fm-progress-row{display:grid;gap:9px;padding:14px 0;border-top:1px solid #edf1f6}',
			'.fm-progress-row:first-of-type{border-top:0;padding-top:0}',
			'.fm-progress-meta{display:flex;justify-content:space-between;gap:12px;align-items:center;color:#4b5563}',
			'.fm-progress-meta>div{display:flex;gap:10px;align-items:center;min-width:0;flex-wrap:wrap}',
			'.fm-progress-meta strong{color:#111827;font-size:15px}',
			'.fm-raw-badge{display:inline-flex;align-items:center;border-radius:999px;background:#f3f6fa;color:#4b5563;padding:3px 8px;font-family:monospace;font-size:12px;white-space:nowrap}',
			'.fm-progress-track{height:14px;background:#edf1f6;border-radius:999px;overflow:hidden}',
			'.fm-progress-fill{height:100%;border-radius:999px;background:var(--tone);transition:width .2s ease}',
			'.fm-eol-card{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:18px;border-left-width:5px;border-left-style:solid;border-left-color:var(--tone);background:linear-gradient(90deg,var(--tone-bg),#fff 58%)}',
			'.fm-eol-status{font-size:26px;font-weight:750;margin-top:6px;color:var(--tone)}',
			'.fm-hint-list{display:grid;gap:8px}',
			'.fm-hint{color:#68758a;font-size:12px;line-height:1.5;background:#f8fafc;border-radius:6px;padding:8px 10px}',
			'.fm-smart-details{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;color:#4b5563;font-size:13px}',
			'.fm-device-alerts{display:grid;gap:8px}',
			'.fm-sub-title{font-size:13px;font-weight:700;color:#4b5563}',
			'.fm-alert-list{display:grid;gap:8px}',
			'.fm-alert-row{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:6px;background:var(--tone-bg);border:1px solid var(--tone-soft)}',
			'.fm-alert-text{font-size:13px;line-height:1.5;color:#374151;word-break:break-word}',
			'.fm-alert-text strong{color:#111827}',
			'.fm-alert{padding:18px;border-left:5px solid #dc2626;background:#fef2f2;color:#7f1d1d}',
			'.fm-alert-title{font-weight:750;font-size:18px;margin-bottom:6px}',
			'.fm-volume-list{display:grid;gap:8px}',
			'.fm-volume-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:10px 12px;border-radius:6px;background:#f8fafc;font-size:13px;color:#4b5563}',
			'.fm-volume-row strong{color:#111827}',
			'.fm-details{border-top:1px solid #edf1f6;padding-top:12px}',
			'.fm-details summary{cursor:pointer;color:#4b5563;font-size:13px;font-weight:600}',
			'.fm-pre{margin:10px 0 0;padding:12px;background:#0f172a;color:#e2e8f0;border-radius:6px;overflow:auto;max-height:280px;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word}',
			'.fm-table-wrap{overflow-x:auto;margin-top:10px}',
			'.fm-table{width:100%;border-collapse:collapse;font-size:12px}',
			'.fm-table th,.fm-table td{padding:8px 10px;border-bottom:1px solid #edf1f6;text-align:left;white-space:nowrap}',
			'.fm-table th{color:#68758a;font-weight:650;background:#f8fafc}',
			'@media (max-width: 900px){.fm-hero{flex-direction:column}.fm-hero-facts{min-width:0;border-left:0;border-top:1px solid #edf1f6}.fm-grid-3{grid-template-columns:repeat(2,minmax(0,1fr))}}',
			'@media (max-width: 760px){.fm-page{padding-bottom:18px}.fm-header{flex-direction:column}.fm-header-actions{justify-content:flex-start}.fm-grid-2,.fm-grid-3,.fm-smart-details{grid-template-columns:1fr}.fm-hero-facts{grid-template-columns:1fr}.fm-hero-status{font-size:34px}.fm-card-value{font-size:19px}.fm-progress-meta{align-items:flex-start;flex-direction:column}}',
			'@media (prefers-color-scheme: dark){.fm-page{color:#d8dee9}.fm-card,.fm-panel,.fm-eol-card,.fm-hero,.fm-device{background:#1f2937;border-color:#344154;box-shadow:none}.fm-card{background:#18212f}.fm-card-value,.fm-progress-meta strong,.fm-panel-title,.fm-hero-facts strong,.fm-header h2,.fm-device-title strong,.fm-volume-row strong,.fm-alert-text strong{color:#f3f4f6}.fm-card-label,.fm-card-note,.fm-progress-meta,.fm-hero-note,.fm-hero-facts span,.fm-subtitle,.fm-sub-title,.fm-device-suggestion,.fm-alert-text,.fm-volume-row{color:#aab4c2}.fm-progress-track,.fm-raw-badge{background:#111827}.fm-raw-badge{color:#d1d5db}.fm-eol-card,.fm-hero,.fm-device{background:#1f2937}.fm-hero-facts{background:#344154;border-color:#344154}.fm-hero-facts>div{background:#1f2937}.fm-kind-badge{background:#334155;color:#e2e8f0}.fm-hint,.fm-volume-row,.fm-table th{background:#18212f}.fm-smart-details{color:#aab4c2}.fm-table th,.fm-table td{border-color:#334155}.fm-alert-text{color:#d1d5db}}'
		].join('\n');
	}
});
