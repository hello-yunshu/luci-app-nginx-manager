'use strict';
// SPDX-License-Identifier: AGPL-3.0-only

'require view';
'require nginx-manager/utils as utils';
'require nginx-manager/site-form as siteForm';

function currentSiteId() {
	var siteId = L.env.pathinfo ? L.env.pathinfo.split('/').pop() : '';
	if (!siteId && window.location.hash) {
		var parts = window.location.hash.split('/');
		siteId = parts[parts.length - 1];
	}
	return siteId && siteId !== 'edit' ? siteId : '';
}

return view.extend({
	load: function() {
		return siteForm.load(currentSiteId());
	},

	render: function(data) {
		var page = siteForm.render(currentSiteId(), data && data.site, data && data.certs, {
			inModal: false,
			loadError: data && data.certError
		});
		return utils.appendFooter(page, utils.FOOTER_OPTIONS);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});