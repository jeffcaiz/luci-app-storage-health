'use strict';
'require view';
'require form';

return view.extend({
	render: function() {
		var m, s, o;

		m = new form.Map('flash-monitor', '闪存健康告警设置',
			'配置后台周期检查与主动告警。读取 sysfs/MTD/UBI/SMART 不产生闪存写入，告警状态保存在内存文件系统 /tmp 中。');

		s = m.section(form.NamedSection, 'main', 'flash-monitor', '监控与告警');

		o = s.option(form.Flag, 'enabled', '启用后台监控与告警');
		o.default = '1';
		o.description = '关闭后 procd 服务不会启动，仍可在状态页手动查看和检查。';

		o = s.option(form.Value, 'interval', '检查间隔（秒）');
		o.default = '3600';
		o.datatype = 'range(60,86400)';
		o.rmempty = false;
		o.description = '默认 3600 秒（1 小时）。采样只读取内核接口，不写闪存。';

		o = s.option(form.Value, 'warn_percent', '警告阈值（%）');
		o.default = '75';
		o.datatype = 'range(1,99)';
		o.rmempty = false;
		o.description = 'eMMC Life Time 百分比或 NAND 最大擦除计数换算的寿命百分比达到该值时触发警告告警。';

		o = s.option(form.Value, 'crit_percent', '危险阈值（%）');
		o.default = '95';
		o.datatype = 'range(1,100)';
		o.rmempty = false;
		o.description = '达到该百分比时触发危险告警，应高于警告阈值。';

		o = s.option(form.Value, 'nand_pe_cycles', 'NAND 预计 P/E 次数');
		o.default = '0';
		o.datatype = 'uinteger';
		o.rmempty = false;
		o.description = '0 表示不换算 NAND 寿命百分比，只显示 UBI max_ec。填写闪存数据手册的 P/E 次数后，按 max_ec / P/E 计算磨损百分比。';

		o = s.option(form.Value, 'nand_bad_ratio_warn', 'NAND/UBI 坏块占比警告阈值（%）');
		o.default = '2';
		o.datatype = 'range(0,100)';
		o.rmempty = false;

		o = s.option(form.Value, 'nand_bad_ratio_crit', 'NAND/UBI 坏块占比危险阈值（%）');
		o.default = '5';
		o.datatype = 'range(0,100)';
		o.rmempty = false;
		o.description = '按坏块占全部擦除块比例判断；UBI 坏块储备耗尽时即使占比不高也会触发危险告警。';

		o = s.option(form.Value, 'repeat_interval', '重复告警间隔（秒）');
		o.default = '86400';
		o.datatype = 'range(60,2592000)';
		o.rmempty = false;
		o.description = '同一告警持续存在时，按该间隔重复发送通知，避免频繁打扰。';

		o = s.option(form.Value, 'webhook_url', 'Webhook URL');
		o.default = '';
		o.placeholder = 'https://example.com/hook';
		o.description = '可选。告警时以 JSON POST 到该地址，支持 curl / BusyBox wget / uclient-fetch。留空禁用。';

		o = s.option(form.Value, 'notify_script', '通知脚本路径');
		o.default = '';
		o.placeholder = '/usr/share/flash-monitor/my-notify.sh';
		o.description = '可选。告警时执行该脚本，参数依次为：告警级别、消息、包含完整 JSON 的文件路径。';

		o = s.option(form.Flag, 'notify_recovery', '恢复正常时通知');
		o.default = '1';
		o.description = '从警告/危险恢复为正常时发送一次恢复通知。';

		return m.render();
	}
});
