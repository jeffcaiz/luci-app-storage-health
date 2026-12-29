'use strict';
'require view';
'require form';

return view.extend({
	render: function() {
		var m, s, o;

		m = new form.Map('storage-health', _('Storage Health Alert Settings'),
			_('Configure background polling and active alerts. Reading sysfs/MTD/UBI/SMART does not write to flash; alert state is kept in tmpfs (/tmp).'));

		s = m.section(form.NamedSection, 'main', 'storage-health', _('Monitoring and Alerts'));

		o = s.option(form.Flag, 'enabled', _('Enable background monitoring and alerts'));
		o.default = '1';
		o.description = _('When disabled, the procd service does not start; status and manual checks remain available.');

		o = s.option(form.Value, 'interval', _('Check interval (seconds)'));
		o.default = '3600';
		o.datatype = 'range(60,86400)';
		o.rmempty = false;
		o.description = _('Default 3600 seconds (1 hour). Polling only reads kernel interfaces and does not write to flash.');

		o = s.option(form.Value, 'warn_percent', _('Warning threshold (%)'));
		o.default = '75';
		o.datatype = 'range(1,99)';
		o.rmempty = false;
		o.description = _('Triggers a warning when eMMC Life Time percentage or NAND wear percentage reaches this value.');

		o = s.option(form.Value, 'crit_percent', _('Critical threshold (%)'));
		o.default = '95';
		o.datatype = 'range(1,100)';
		o.rmempty = false;
		o.description = _('Triggers a critical alert at this percentage; should be higher than the warning threshold.');

		o = s.option(form.Value, 'usage_warn_percent', _('Usage warning threshold (%)'));
		o.default = '85';
		o.datatype = 'range(1,99)';
		o.rmempty = false;
		o.description = _('Triggers a warning when eMMC, UBI volume, or SSD filesystem usage reaches this percentage.');

		o = s.option(form.Value, 'usage_crit_percent', _('Usage critical threshold (%)'));
		o.default = '95';
		o.datatype = 'range(1,100)';
		o.rmempty = false;
		o.description = _('Triggers a critical alert at this usage percentage; should be higher than the warning threshold. HDDs are not checked for usage.');

		o = s.option(form.Value, 'temp_warn_c', _('Temperature warning threshold (°C)'));
		o.default = '60';
		o.datatype = 'range(0,150)';
		o.rmempty = false;
		o.description = _('Triggers a warning when a SMART disk temperature reaches this value.');

		o = s.option(form.Value, 'temp_crit_c', _('Temperature critical threshold (°C)'));
		o.default = '75';
		o.datatype = 'range(1,150)';
		o.rmempty = false;
		o.description = _('Triggers a critical alert at this temperature; should be higher than the warning threshold. eMMC/NAND do not expose a temperature sensor here.');

		o = s.option(form.Value, 'nand_pe_cycles', _('NAND rated P/E cycles'));
		o.default = '0';
		o.datatype = 'uinteger';
		o.rmempty = false;
		o.description = _('0 disables wear percentage conversion. Enter the flash datasheet P/E cycle rating to calculate wear from max_ec.');

		o = s.option(form.Value, 'nand_bad_ratio_warn', _('NAND/UBI bad block warning ratio (%)'));
		o.default = '2';
		o.datatype = 'range(0,100)';
		o.rmempty = false;

		o = s.option(form.Value, 'nand_bad_ratio_crit', _('NAND/UBI bad block critical ratio (%)'));
		o.default = '5';
		o.datatype = 'range(0,100)';
		o.rmempty = false;
		o.description = _('Based on bad blocks as a percentage of total erase blocks. Exhausted UBI bad block reserve also triggers a critical alert.');

		o = s.option(form.Value, 'repeat_interval', _('Repeat alert interval (seconds)'));
		o.default = '86400';
		o.datatype = 'range(60,2592000)';
		o.rmempty = false;
		o.description = _('Minimum interval before resending the same active alert, to avoid notification spam.');

		o = s.option(form.Value, 'webhook_url', _('Generic webhook URL'));
		o.default = '';
		o.placeholder = 'https://example.com/hook';
		o.description = _('Optional. POSTs the alert JSON payload to this URL using curl, BusyBox wget, or uclient-fetch. Leave empty to disable.');

		o = s.option(form.Flag, 'notify_telegram', _('Telegram notifications'));
		o.default = '0';
		o.description = _('Send warnings and recoveries through a Telegram bot.');

		o = s.option(form.Value, 'telegram_bot_token', _('Telegram bot token'));
		o.password = true;
		o.depends('notify_telegram', '1');
		o.placeholder = '123456789:AA...';

		o = s.option(form.Value, 'telegram_chat_id', _('Telegram chat ID'));
		o.depends('notify_telegram', '1');
		o.placeholder = '123456789 or -1001234567890';

		o = s.option(form.Flag, 'notify_wecom', _('WeCom group bot notifications'));
		o.default = '0';
		o.description = _('Send warnings and recoveries through a WeCom group bot webhook (消息推送).');

		o = s.option(form.Value, 'wecom_webhook_url', _('WeCom webhook URL'));
		o.depends('notify_wecom', '1');
		o.placeholder = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...';

		o = s.option(form.Flag, 'notify_email', _('Email notifications'));
		o.default = '0';
		o.description = _('Send warnings and recoveries through a sendmail-compatible helper (mbsmtp or msmtp). Configure SMTP servers and credentials in the helper configuration.');

		o = s.option(form.Value, 'email_from', _('From address'));
		o.depends('notify_email', '1');
		o.placeholder = 'router@example.com';

		o = s.option(form.Value, 'email_to', _('To address'));
		o.depends('notify_email', '1');
		o.placeholder = 'admin@example.com';

		o = s.option(form.Value, 'notify_script', _('Notification script path'));
		o.default = '';
		o.placeholder = '/usr/share/ucode/storage-health/my-notify.sh';
		o.description = _('Optional. Executed on alerts with arguments: level, message, and path to the full JSON file.');

		o = s.option(form.Flag, 'notify_recovery', _('Notify on recovery'));
		o.default = '1';
		o.description = _('Send one recovery notification when alerts return to normal.');

		return m.render();
	}
});
