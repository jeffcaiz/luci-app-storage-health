'use strict';
'require view';
'require storage-health.settings-common as common';

return view.extend({
	render: function() {
		return common.renderTab('monitor');
	}
});
