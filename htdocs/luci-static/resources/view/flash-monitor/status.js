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
		return '危险';
	if (level === 'warning')
		return '警告';
	if (level === 'attention')
		return '注意';
	if (level === 'normal')
		return '正常';
	return level || '未知';
}

function fmtTime(ts) {
	if (!ts)
		return '无';
	var d = new Date(Number(ts) * 1000);
	if (isNaN(d.getTime()))
		return '无';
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
					message: '后端返回的数据不是有效 JSON。',
					raw_output: stdout
				};
			}
		}).catch(function(err) {
			return {
				ok: false,
				error: 'exec_failed',
				message: '无法执行 /usr/libexec/flash-monitor：' + (err && err.message ? err.message : err)
			};
		});
	},

	render: function(data) {
		return E('div', { 'class': 'fm-page' }, [
			E('style', {}, this.styles()),
			E('div', { 'class': 'fm-header' }, [
				E('div', { 'class': 'fm-title-wrap' }, [
					E('h2', {}, '闪存健康'),
					E('div', { 'class': 'fm-subtitle' }, 'eMMC / NAND / NVMe / SATA 健康监控与主动告警')
				]),
				E('div', { 'class': 'fm-header-actions' }, [
					E('button', {
						'class': 'btn cbi-button cbi-button-neutral',
						'click': function() { window.location.reload(); }
					}, '刷新'),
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
					}, '立即检查告警'),
					E('a', {
						'class': 'btn cbi-button cbi-button-apply',
						'href': L.url('admin', 'services', 'flash-monitor', 'settings')
					}, '告警设置')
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
				E('div', { 'class': 'fm-panel-title' }, '未检测到闪存设备'),
				E('div', { 'class': 'fm-empty-note' }, '当前系统未发现 eMMC、MTD/UBI NAND、SPI NOR 或 NVMe/SATA SMART 磁盘设备。')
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
				E('div', { 'class': 'fm-alert-title' }, '无法显示闪存健康信息'),
				E('div', {}, data.message || '读取闪存健康信息失败。')
			])
		]);
	},

	heroCard: function(data) {
		var overall = data.overall || {};
		var level = overall.level || 'normal';
		var state = data.alert_state || {};
		var lastAlert = state.last_alert_at ? fmtTime(state.last_alert_at) : '无';

		return E('div', { 'class': 'fm-hero ' + levelClass(level) }, [
			E('div', { 'class': 'fm-hero-main' }, [
				E('div', { 'class': 'fm-label' }, '整体状态'),
				E('div', { 'class': 'fm-hero-status' }, overall.label || levelLabel(level)),
				E('div', { 'class': 'fm-hero-note' }, overall.summary || '')
			]),
			E('div', { 'class': 'fm-hero-facts' }, [
				E('div', {}, [
					E('span', {}, '存储设备'),
					E('strong', {}, String(overall.device_count || 0))
				]),
				E('div', {}, [
					E('span', {}, '告警数量'),
					E('strong', {}, String(overall.alert_count || 0))
				]),
				E('div', {}, [
					E('span', {}, '最近告警'),
					E('strong', { 'class': 'fm-fact-time' }, lastAlert)
				])
			])
		]);
	},

	alertPanel: function(alerts) {
		return E('div', { 'class': 'fm-panel' }, [
			E('div', { 'class': 'fm-panel-title' }, '当前告警'),
			this.alertList(alerts, false)
		]);
	},

	hintPanel: function(hints) {
		var rows = [];
		for (var i = 0; i < hints.length; i++)
			rows.push(E('div', { 'class': 'fm-hint' }, hints[i]));
		return E('div', { 'class': 'fm-panel' }, [
			E('div', { 'class': 'fm-panel-title' }, '提示'),
			E('div', { 'class': 'fm-hint-list' }, rows)
		]);
	},

	alertList: function(alerts, compact) {
		var rows = [];
		for (var i = 0; i < alerts.length; i++) {
			var a = alerts[i];
			rows.push(E('div', { 'class': 'fm-alert-row ' + levelClass(a.level) }, [
				E('span', { 'class': 'fm-status-pill ' + levelClass(a.level) }, levelLabel(a.level)),
				E('div', { 'class': 'fm-alert-text' }, [
					E('strong', {}, a.device ? (a.device + '：') : ''),
					a.text || ''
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
					E('span', { 'class': 'fm-kind-badge' }, dev.kind_label || dev.kind || '存储'),
					E('strong', {}, dev.name || '未知设备')
				]),
				E('span', { 'class': 'fm-status-pill ' + cls }, dev.health_label || levelLabel(dev.health_level))
			]),
			E('div', { 'class': 'fm-device-suggestion' }, dev.suggestion || '')
		];

		if (dev.kind === 'emmc')
			body.push(this.renderEmmc(dev));
		else if (dev.ubi_name)
			body.push(this.renderUbi(dev));
		else if (dev.kind === 'nvme' || dev.kind === 'ssd' || dev.kind === 'hdd')
			body.push(this.renderSmart(dev));
		else
			body.push(this.renderMtd(dev));

		if (dev.note)
			body.push(E('div', { 'class': 'fm-hint' }, dev.note));

		if (dev.alerts && dev.alerts.length)
			body.push(E('div', { 'class': 'fm-device-alerts' }, [
				E('div', { 'class': 'fm-sub-title' }, '设备告警'),
				this.alertList(dev.alerts, true)
			]));

		if (dev.kind === 'emmc' && dev.raw_output)
			body.push(E('details', { 'class': 'fm-details' }, [
				E('summary', {}, '原始数据'),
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
					E('span', { 'class': 'fm-raw-badge' }, raw || '未知')
				]),
				E('span', {}, range || '未知')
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
				this.infoCard('品牌', dev.manufacturer || '未知',
					'型号：' + (dev.model || '未知') + ' / MID：' + (dev.mid || '未知')),
				this.infoCard('MMC 标准', dev.mmc_version || '未知',
					'EXT_CSD rev ' + (dev.ext_csd_rev || '未知')),
				this.infoCard('容量', dev.capacity || '未知',
					'空间使用：' + (dev.used || '未知') + ' / ' + (dev.usable || '未知')),
				this.infoCard('设备', dev.name || '未知', '整盘 eMMC 设备')
			]),
			E('div', { 'class': 'fm-panel' }, [
				E('div', { 'class': 'fm-panel-title' }, '寿命估算'),
				this.progressRow('Life Time A', dev.life_a_raw, dev.life_a_range, dev.life_a_percent),
				this.progressRow('Life Time B', dev.life_b_raw, dev.life_b_range, dev.life_b_percent)
			]),
			E('div', { 'class': 'fm-eol-card ' + this.preEolClass(dev.pre_eol_status) }, [
				E('div', {}, [
					E('div', { 'class': 'fm-card-label' }, 'Pre EOL 状态'),
					E('div', { 'class': 'fm-eol-status' }, dev.pre_eol_status || '未知')
				]),
				E('div', { 'class': 'fm-raw-badge' }, dev.pre_eol_raw || '未知')
			])
		];
		return E('div', { 'class': 'fm-device-body' }, children);
	},

	renderUbi: function(dev) {
		var children = [];
		var wearText = dev.wear_percent == null
			? (dev.wear_configured ? '未知' : '未配置 P/E 次数')
			: ('约 ' + fmtPct(dev.wear_percent, 1) + ' 寿命');
		var eccNote = '已纠正位：' + (dev.mtd_corrected_bits == null ? '—' : dev.mtd_corrected_bits) +
			' / ECC 强度：' + (dev.mtd_ecc_strength == null ? '—' : dev.mtd_ecc_strength);
		var mtdNote = 'mtd' + (dev.mtd_num == null ? '?' : dev.mtd_num) +
			' "' + (dev.mtd_name || '未知') + '"' +
			(dev.mtd_type_label ? ' (' + dev.mtd_type_label + ')' : '');

		children.push(E('div', { 'class': 'fm-grid fm-grid-3' }, [
			this.infoCard('类型', dev.kind_label || 'NAND / UBI', mtdNote),
			this.infoCard('容量', dev.capacity || '未知',
				'擦除块：' + (dev.eraseblock || '未知') + ' / 可用 PEB：' +
				(dev.avail_eraseblocks == null ? '—' : dev.avail_eraseblocks) +
				' / 良好 PEB：' + (dev.total_eraseblocks == null ? '—' : dev.total_eraseblocks)),
			this.infoCard('坏块', String(dev.bad_peb_count == null ? '—' : dev.bad_peb_count) + ' 个',
				'占比 ' + fmtPct(dev.bad_peb_ratio) + ' / 坏块储备：' +
				(dev.reserved_for_bad == null ? '—' : dev.reserved_for_bad)),
			this.infoCard('最大擦除计数', dev.max_ec == null ? '—' : String(dev.max_ec), wearText),
			this.infoCard('ECC 不可纠正错误', dev.mtd_ecc_failures == null ? '—' : String(dev.mtd_ecc_failures), eccNote),
			this.infoCard('只读模式', dev.ro_mode ? '是' : '否',
				'UBI 卷：' + ((dev.volumes && dev.volumes.length) ? String(dev.volumes.length) + ' 个' : '0 个'))
		]));

		var bad = Number(dev.bad_peb_count) || 0;
		var reserve = Number(dev.reserved_for_bad) || 0;
		var reservePercent = (bad + reserve) > 0 ? bad * 100 / (bad + reserve) : 0;
		var panelRows = [
			this.progressRow('坏块储备消耗', '坏块 ' + bad + ' / 储备 ' + reserve,
				'已消耗 ' + fmtPct(reservePercent, 1), reservePercent)
		];
		if (dev.wear_percent != null)
			panelRows.push(this.progressRow('磨损估算', 'max_ec=' + dev.max_ec,
				'约 ' + fmtPct(dev.wear_percent, 1), dev.wear_percent));
		children.push(E('div', { 'class': 'fm-panel' }, [
			E('div', { 'class': 'fm-panel-title' }, 'NAND / UBI 健康指标')
		].concat(panelRows)));

		if (dev.volumes && dev.volumes.length) {
			var volRows = [];
			for (var i = 0; i < dev.volumes.length; i++) {
				var v = dev.volumes[i];
				volRows.push(E('div', { 'class': 'fm-volume-row' }, [
					E('strong', {}, v.name || v.id),
					E('span', { 'class': 'fm-raw-badge' }, v.type || 'unknown'),
					E('span', {}, '数据：' + (v.data_bytes == null ? '—' : this.fmtBytes(v.data_bytes)) +
						' / 占用 LEB：' + (v.reserved_ebs == null ? '—' : v.reserved_ebs)),
					v.corrupted == 1
						? E('span', { 'class': 'fm-status-pill is-danger' }, '已损坏')
						: E('span', { 'class': 'fm-status-pill is-normal' }, '正常')
				]));
			}
			children.push(E('div', { 'class': 'fm-panel' }, [
				E('div', { 'class': 'fm-panel-title' }, 'UBI 卷'),
				E('div', { 'class': 'fm-volume-list' }, volRows)
			]));
		}

		return E('div', { 'class': 'fm-device-body' }, children);
	},


	renderSmart: function(dev) {
		var passedText = dev.smart_passed === true ? '通过'
			: (dev.smart_passed === false ? '未通过' : (dev.standby ? '待机跳过' : '未知'));
		var modelNote = '型号：' + (dev.model || '未知') +
			(dev.serial ? ' / 序列号：' + dev.serial : '') +
			(dev.firmware ? ' / 固件：' + dev.firmware : '');

		var children = [
			E('div', { 'class': 'fm-grid fm-grid-3' }, [
				this.infoCard('类型', (dev.kind_label || 'SMART') + ' / ' + (dev.smart_protocol || 'SMART'), modelNote),
				this.infoCard('容量', dev.capacity || '未知', '可用：' + (dev.usable || '未知')),
				this.infoCard('SMART 状态', passedText, dev.standby ? '使用 -n standby 跳过读取' : 'smartctl'),
				this.infoCard('温度', dev.temperature_c == null ? '—' : (dev.temperature_c + ' °C'), null),
				this.infoCard('通电时间', dev.power_on_hours == null ? '—' : (dev.power_on_hours + ' 小时'), null),
				this.infoCard('写入量', dev.data_written_bytes == null ? '—' : this.fmtBytes(dev.data_written_bytes), null)
			])
		];

		if (dev.wear_percent != null) {
			var wearLabel = dev.kind === 'nvme' ? 'NVMe 已用寿命' : ('厂商寿命属性（' + (dev.wear_source || '未知') + '）');
			var remain = Math.max(0, 100 - Number(dev.wear_percent));
			children.push(E('div', { 'class': 'fm-panel' }, [
				E('div', { 'class': 'fm-panel-title' }, '寿命估算'),
				this.progressRow(wearLabel, dev.wear_source || '',
					'已用 ' + fmtPct(dev.wear_percent, 1) + ' / 剩余 ' + fmtPct(remain, 1),
					dev.wear_percent)
			]));
		}

		var extra = [];
		if (dev.kind === 'nvme') {
			var cw = dev.critical_warning == null ? '—'
				: (Number(dev.critical_warning) === 0 ? '无' : '0x' + Number(dev.critical_warning).toString(16));
			var spare = dev.available_spare == null ? '—'
				: (dev.available_spare + '%（阈值 ' + (dev.available_spare_threshold == null ? '—' : dev.available_spare_threshold + '%') + '）');
			extra.push(E('div', {}, 'Critical Warning：' + cw));
			extra.push(E('div', {}, '媒体错误：' + (dev.media_errors == null ? '—' : dev.media_errors)));
			extra.push(E('div', {}, '可用备用块：' + spare));
			extra.push(E('div', {}, '异常关机：' + (dev.unsafe_shutdowns == null ? '—' : dev.unsafe_shutdowns)));
		}
		else {
			extra.push(E('div', {}, '重映射扇区：' + (dev.reallocated_sectors == null ? '—' : dev.reallocated_sectors)));
			extra.push(E('div', {}, '待映射扇区：' + (dev.pending_sectors == null ? '—' : dev.pending_sectors)));
			extra.push(E('div', {}, '不可纠正扇区：' + (dev.uncorrectable_sectors == null ? '—' : dev.uncorrectable_sectors)));
			extra.push(E('div', {}, '报告错误：' + (dev.reported_uncorrect == null ? '—' : dev.reported_uncorrect)));
			if (dev.crc_errors != null)
				extra.push(E('div', {}, 'UDMA CRC 错误：' + dev.crc_errors));
		}
		children.push(E('div', { 'class': 'fm-panel' }, [
			E('div', { 'class': 'fm-panel-title' }, 'SMART 明细'),
			E('div', { 'class': 'fm-smart-details' }, extra)
		]));

		return E('div', { 'class': 'fm-device-body' }, children);
	},

	renderMtd: function(dev) {
		var children = [
			E('div', { 'class': 'fm-grid fm-grid-3' }, [
				this.infoCard('类型', dev.kind_label || 'MTD',
					(dev.mtd_type_label || '') + ' / ' + (dev.partition_count || 0) + ' 个分区'),
				this.infoCard('容量', dev.capacity || '未知',
					'擦除块总数：' + (dev.total_blocks == null ? '—' : dev.total_blocks)),
				this.infoCard('坏块', String(dev.bad_blocks == null ? 0 : dev.bad_blocks) + ' 个',
					'占比 ' + fmtPct(dev.bad_block_ratio)),
				this.infoCard('不可纠正 ECC 错误', String(dev.ecc_failures == null ? 0 : dev.ecc_failures), null),
				this.infoCard('已纠正位', String(dev.corrected_bits == null ? 0 : dev.corrected_bits), null),
				this.infoCard('磨损估算', dev.max_ec == null ? '不支持' : String(dev.max_ec),
					dev.max_ec == null ? 'MTD 未提供擦除计数' : null)
			]),
			E('div', { 'class': 'fm-panel' }, [
				E('div', { 'class': 'fm-panel-title' }, '坏块占比'),
				this.progressRow('坏块占比', (dev.bad_blocks || 0) + ' / ' + (dev.total_blocks || 0),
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
				E('summary', {}, 'MTD 分区明细'),
				E('div', { 'class': 'fm-table-wrap' }, [
					E('table', { 'class': 'fm-table' }, [
						E('thead', {}, [E('tr', {}, [
							E('th', {}, '编号'), E('th', {}, '名称'), E('th', {}, '类型'),
							E('th', {}, '容量'), E('th', {}, '坏块'), E('th', {}, 'ECC 失败'), E('th', {}, '已纠正位')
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
			return '未知';
		if (bytes >= 1073741824)
			return (bytes / 1073741824).toFixed(2) + ' GiB';
		if (bytes >= 1048576)
			return (bytes / 1048576).toFixed(2) + ' MiB';
		if (bytes >= 1024)
			return (bytes / 1024).toFixed(1) + ' KiB';
		return bytes + ' B';
	},

	preEolClass: function(status) {
		if (status === '危险')
			return 'is-danger';
		if (status === '警告')
			return 'is-warning';
		return 'is-normal';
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
