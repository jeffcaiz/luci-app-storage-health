'use strict';
'require baseclass';
'require form';
'require fs';
'require uci';
'require ui';
'require dom';

function channelTypeLabel(type) {
	if (type === 'webhook')
		return _('Generic Webhook');
	if (type === 'telegram')
		return _('Telegram');
	if (type === 'wecom')
		return _('WeCom Group Bot');
	if (type === 'email')
		return _('Email');
	if (type === 'script')
		return _('Script');
	return type || _('Unknown');
}

function maskWebhookUrl(url) {
	return String(url || '').replace(/([?&](?:key|token|secret|access_token)=)[^&]+/gi, '$1***');
}

function channelSummary(section_id, type) {
	if (type === 'webhook') {
		var url = uci.get('storage-health', section_id, 'url') || '';
		return url ? maskWebhookUrl(url) : _('Not configured');
	}
	if (type === 'wecom') {
		var wecomUrl = uci.get('storage-health', section_id, 'url') || '';
		return wecomUrl ? maskWebhookUrl(wecomUrl) : _('Not configured');
	}
	if (type === 'telegram') {
		var chat = uci.get('storage-health', section_id, 'chat_id') || '';
		var token = uci.get('storage-health', section_id, 'token') || '';
		var parts = [];
		if (chat)
			parts.push(_('Chat ID') + ' ' + chat);
		parts.push(token ? _('Token configured') : _('Token missing'));
		return parts.join(' · ');
	}
	if (type === 'email') {
		var to = uci.get('storage-health', section_id, 'to') || '';
		var from = uci.get('storage-health', section_id, 'from') || '';
		if (!to)
			return _('Not configured');
		return from ? from + ' → ' + to : to;
	}
	if (type === 'script') {
		var path = uci.get('storage-health', section_id, 'path') || '';
		return path || _('Not configured');
	}
	return '';
}

function channelTypeCell(section_id) {
	var type = uci.get('storage-health', section_id, 'type') || '';
	var enabled = uci.get('storage-health', section_id, 'enabled') !== '0';
	var nodes = [E('strong', {}, channelTypeLabel(type))];
	if (!enabled)
		nodes.push(' ', E('span', { 'class': 'label', 'data-channel-state': section_id }, _('Disabled')));
	return E('span', {}, nodes);
}

function parseExec(res) {
	try {
		return JSON.parse((res && res.stdout) || '{}');
	}
	catch (e) {
		return {};
	}
}

function testChannel(section_id, ev) {
	var btn = ev.currentTarget;
	if (btn.disabled)
		return;
	var old = btn.textContent;
	btn.disabled = true;
	btn.textContent = _('Testing...');
	return fs.exec('/usr/libexec/storage-health', ['test-channel', section_id]).then(function(res) {
		var data = parseExec(res);
		if (data.ok === true) {
			ui.addNotification(_('Channel Test'), E('p', {}, _('Test notification sent successfully.')), 'info');
		} else {
			var error = data.error || _('Test notification failed.');
			if (error.indexOf('Channel not found') === 0)
				error = _('Notification channel not found. Save and apply the configuration first.');
			ui.addNotification(_('Channel Test'), E('p', {}, error), 'danger');
		}
	}).catch(function(err) {
		ui.addNotification(_('Channel Test'), E('p', {}, String(err)), 'danger');
	}).then(function() {
		btn.disabled = false;
		btn.textContent = old;
	});
}

function toggleChannel(map, section_id, ev) {
	var btn = ev.currentTarget;
	if (btn.disabled)
		return;
	var enabled = uci.get('storage-health', section_id, 'enabled') !== '0';
	uci.set('storage-health', section_id, 'enabled', enabled ? '0' : '1');
	btn.disabled = true;
	return map.save(null, true).catch(function(err) {
		btn.disabled = false;
		ui.addNotification(_('Notification Channels'), E('p', {}, String(err)), 'danger');
	});
}

function runCheckNow(ev) {
	var btn = ev.currentTarget;
	var old = btn.textContent;
	btn.textContent = _('Testing...');
	return fs.exec('/usr/libexec/storage-health', ['check']).then(function(res) {
		var data = parseExec(res);
		var title = _('Test Result');
		if (data.ok !== true) {
			var error = data.message || data.error || '';
			var fail = _('Check failed: unable to complete the storage health check.');
			if (error)
				fail += ' ' + error;
			ui.addNotification(title, E('p', {}, fail), 'danger');
			return;
		}
		var notification = data.notification || {};
		var alerts = data.alerts || [];
		var count = 0, hasCritical = false, fsUnavailable = false;
		for (var i = 0; i < alerts.length; i++) {
			if (alerts[i].code === 'fs_unavailable')
				fsUnavailable = true;
			if (alerts[i].level === 'warning' || alerts[i].level === 'critical') {
				count++;
				if (alerts[i].level === 'critical')
					hasCritical = true;
			}
		}
		var msg, style = 'info';
		if (notification.level === 'recovery') {
			if (notification.delivered === false) {
				msg = _('Check completed: storage has recovered, but the recovery notification failed.');
				style = 'danger';
			} else {
				msg = _('Check completed: storage has recovered; recovery notification was sent.');
			}
		} else if (count === 0 && fsUnavailable) {
			msg = _('Filesystem usage could not be checked for all mounts. See the status page for details.');
			style = 'warning';
		} else if (count === 0) {
			msg = _('Check completed: no alerts required; no notification was sent.');
		} else if (notification.attempted === false) {
			msg = _('Check completed: alerts required, but the repeat interval has not elapsed; no notification was sent.');
		} else if (notification.channels === 0) {
			msg = _('Check completed: alerts required, but no notification channels are enabled; no notification was sent.');
		} else if (notification.delivered === false) {
			msg = _('Check completed: alerts required, but notification delivery failed.');
			style = 'danger';
		} else {
			var level = hasCritical ? _('Critical') : _('Warning');
			msg = _('Check completed: %s alert(s) found (%s); notifications were sent.').format(count, level);
		}
		ui.addNotification(title, E('p', {}, msg), style);
	}).catch(function(err) {
		ui.addNotification(_('Test Result'), E('p', {}, String(err)), 'danger');
	}).then(function() {
		btn.textContent = old;
	});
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

return baseclass.extend({
	runCheckNow: runCheckNow,

	renderTab: function(tab) {
		var m, s, o, ss;

		function subsection(option_name, title, description) {
			var wrap = s.option(form.SectionValue, option_name, form.NamedSection,
				'main', 'storage-health', title, description);
			return wrap.subsection;
		}

		if (tab !== 'devices' && tab !== 'alert' && tab !== 'monitor')
			throw new Error('Unknown settings tab: ' + tab);

		ensurePageTitle();
		m = new form.Map('storage-health');
		s = m.section(form.NamedSection, 'main', 'storage-health');

		if (tab === 'devices') {
			ss = subsection('__life__', _('Life Thresholds'),
				_('Warning and critical thresholds for eMMC Life Time and NAND wear percentages. Reaching a threshold triggers the corresponding alert; the critical threshold should be higher than the warning threshold.'));

			o = ss.option(form.Value, 'warn_percent', _('Warning threshold (%)'));
			o.default = '75';
			o.datatype = 'range(1,99)';
			o.rmempty = false;

			o = ss.option(form.Value, 'crit_percent', _('Critical threshold (%)'));
			o.default = '95';
			o.datatype = 'range(1,100)';
			o.rmempty = false;

			ss = subsection('__flash__', _('Flash Space Pressure Thresholds'),
				_('Warning and critical thresholds for total used space on an eMMC or SSD. Keeping enough free headroom helps flash garbage collection and wear leveling. The critical threshold should be higher than the warning threshold.'));

			o = ss.option(form.Value, 'flash_warn_percent', _('Warning threshold (%)'));
			o.default = '80';
			o.datatype = 'range(1,99)';
			o.rmempty = false;

			o = ss.option(form.Value, 'flash_crit_percent', _('Critical threshold (%)'));
			o.default = '90';
			o.datatype = 'range(1,100)';
			o.rmempty = false;

			ss = subsection('__usage__', _('Filesystem Usage Thresholds'),
				_('Warning and critical thresholds for mounted filesystem usage. If any mounted writable filesystem, including a UBIFS volume on UBI, reaches a threshold, the corresponding alert is triggered; read-only firmware or system partitions are not counted. The critical threshold should be higher than the warning threshold.'));

			o = ss.option(form.Value, 'usage_warn_percent', _('Warning threshold (%)'));
			o.default = '85';
			o.datatype = 'range(1,99)';
			o.rmempty = false;

			o = ss.option(form.Value, 'usage_crit_percent', _('Critical threshold (%)'));
			o.default = '95';
			o.datatype = 'range(1,100)';
			o.rmempty = false;

			ss = subsection('__temperature__', _('Temperature Thresholds'),
				_('Warning and critical thresholds for disks that report SMART temperature data. Reaching a threshold triggers the corresponding alert; the critical threshold should be higher than the warning threshold. eMMC and NAND do not expose temperature data here.'));

			o = ss.option(form.Value, 'temp_warn_c', _('Warning threshold (°C)'));
			o.default = '60';
			o.datatype = 'range(0,150)';
			o.rmempty = false;

			o = ss.option(form.Value, 'temp_crit_c', _('Critical threshold (°C)'));
			o.default = '75';
			o.datatype = 'range(1,150)';
			o.rmempty = false;

			ss = subsection('__nand__', _('NAND / UBI Thresholds'),
				_('Rated NAND P/E cycles and bad-block ratio thresholds for NAND and UBI devices. Set the datasheet P/E cycle rating to convert max_ec into a wear percentage; 0 disables the conversion. The bad-block ratio is calculated from bad blocks over total erase blocks; an exhausted UBI bad-block reserve also triggers a critical alert.'));

			o = ss.option(form.Value, 'nand_pe_cycles', _('Rated P/E cycles'));
			o.default = '0';
			o.datatype = 'uinteger';
			o.rmempty = false;

			o = ss.option(form.Value, 'nand_bad_ratio_warn', _('Bad block ratio warning threshold (%)'));
			o.default = '2';
			o.datatype = 'range(0,100)';
			o.rmempty = false;

			o = ss.option(form.Value, 'nand_bad_ratio_crit', _('Bad block ratio critical threshold (%)'));
			o.default = '5';
			o.datatype = 'range(0,100)';
			o.rmempty = false;
		}
		else if (tab === 'alert') {
			ss = subsection('__behavior__', _('Alert Behavior'),
				_('Repeated-alert and recovery notification behavior. The repeat interval is the minimum time before resending the same active alert; recovery notification sends one message when alerts return to normal.'));

			o = ss.option(form.Value, 'repeat_interval', _('Repeat notification interval (seconds)'));
			o.default = '86400';
			o.datatype = 'range(60,2592000)';
			o.rmempty = false;

			o = ss.option(form.Flag, 'notify_recovery', _('Notify on recovery'));
			o.default = '1';

			o = s.option(form.SectionValue, '__channels__', form.GridSection,
				'channel', _('Notification Channels'), _('Configure one or more notification channels. Disabled channels are not used.'));
			var cs = o.subsection;
			cs.addremove = true;
			cs.anonymous = true;
			cs.addbtntitle = _('Add channel');
			cs.modaltitle = function(section_id) {
				var type = uci.get('storage-health', section_id, 'type') || '';
				return _('Notification Channel') + (type ? ' — ' + channelTypeLabel(type) : '');
			};
			cs.handleAdd = function() {
				var config_name = this.uciconfig || this.map.config;
				var used = {};
				uci.sections(config_name, this.sectiontype).forEach(function(section) {
					used[section['.name']] = true;
				});
				var idx = 1, sid;
				do { sid = 'channel' + idx++; } while (used[sid]);
				this.map.data.add(config_name, this.sectiontype, sid);
				this.map.addedSection = sid;
				this.map.data.set(config_name, sid, 'type', 'webhook');
				this.map.data.set(config_name, sid, 'enabled', '1');
				return this.renderMoreOptionsModal(sid);
			};
			cs.renderRowActions = function(section_id) {
				var tdEl = this.super('renderRowActions', [section_id, _('Edit')]);
				var builtins = Array.prototype.slice.call(tdEl.lastChild.childNodes);
				var enabled = uci.get('storage-health', section_id, 'enabled') !== '0';
				var testBtn = E('button', {
					'class': 'cbi-button cbi-button-neutral',
					'click': function(ev) { testChannel(section_id, ev); }
				}, _('Test'));
				var toggleBtn = E('button', {
					'class': 'cbi-button cbi-button-neutral',
					'click': function(ev) { toggleChannel(m, section_id, ev); }
				}, enabled ? _('Disable') : _('Enable'));
				dom.content(tdEl.lastChild, [testBtn, toggleBtn].concat(builtins));
				return tdEl;
			};

			o = cs.option(form.DummyValue, '_type', _('Type'));
			o.modalonly = false;
			o.textvalue = function(section_id) { return channelTypeCell(section_id); };

			o = cs.option(form.DummyValue, '_params', _('Parameters'));
			o.modalonly = false;
			o.textvalue = function(section_id) {
				var type = uci.get('storage-health', section_id, 'type') || '';
				return channelSummary(section_id, type);
			};

			o = cs.option(form.ListValue, 'type', _('Type'));
			o.modalonly = true;
			o.rmempty = false;
			o.default = 'webhook';
			o.value('webhook', _('Generic Webhook'));
			o.value('telegram', _('Telegram'));
			o.value('wecom', _('WeCom Group Bot'));
			o.value('email', _('Email'));
			o.value('script', _('Script'));

			o = cs.option(form.Value, 'url', _('Webhook URL'));
			o.modalonly = true;
			o.depends('type', 'webhook');
			o.depends('type', 'wecom');
			o.placeholder = 'https://example.com/hook';
			o.description = _('Generic webhook URL, or WeCom group bot webhook URL.');

			o = cs.option(form.Value, 'token', _('Telegram bot token'));
			o.modalonly = true;
			o.password = true;
			o.depends('type', 'telegram');
			o.placeholder = '123456789:AA...';

			o = cs.option(form.Value, 'chat_id', _('Telegram chat ID'));
			o.modalonly = true;
			o.depends('type', 'telegram');
			o.placeholder = '123456789 or -1001234567890';

			o = cs.option(form.Value, 'from', _('From address'));
			o.modalonly = true;
			o.depends('type', 'email');
			o.placeholder = 'router@example.com';

			o = cs.option(form.Value, 'to', _('To address'));
			o.modalonly = true;
			o.depends('type', 'email');
			o.placeholder = 'admin@example.com';

			o = cs.option(form.Value, 'path', _('Script path'));
			o.modalonly = true;
			o.depends('type', 'script');
			o.placeholder = '/usr/share/ucode/storage-health/my-notify.sh';
			o.description = _('Executed on alerts with arguments: level, message, and path to the full JSON file.');
		}
		else if (tab === 'monitor') {
			ss = subsection('__service__', _('Background Service'),
				_('Enable the background monitoring service and set its check interval. The default is 3600 seconds (1 hour); when disabled, the service does not start but the status page and Test remain available. Polling only reads kernel interfaces and does not write to flash.'));

			o = ss.option(form.Flag, 'enabled', _('Enable background monitoring and alerts'));
			o.default = '1';

			o = ss.option(form.Value, 'interval', _('Check interval (seconds)'));
			o.default = '3600';
			o.datatype = 'range(60,86400)';
			o.rmempty = false;

			ss = subsection('__test__', _('Test'),
				_('Run one complete check now using the saved configuration, including threshold evaluation and real notification delivery. Unsaved changes are not used; save and apply first.'));

			o = ss.option(form.Button, '_test_alerts', '');
			o.inputtitle = _('Test');
			o.inputstyle = 'action';
			o.onclick = runCheckNow;
		}

		return m.render();
	}
});
