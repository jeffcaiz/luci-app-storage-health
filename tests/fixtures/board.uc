// Minimal ubus board mock for the Docker test fixture (procd is not running).
import * as loop from 'uloop';
import { connect } from 'ubus';

loop.init();
let conn = connect();
conn.publish('system', {
	board: {
		call: function(req) {
			req.reply({ hostname: 'OpenWrt-test', release: { description: 'OpenWrt test' } });
		}
	}
});
loop.run();
