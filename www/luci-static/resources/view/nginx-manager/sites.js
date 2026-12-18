'use strict';
// SPDX-License-Identifier: AGPL-3.0-only

'require view';
'require ui';
'require rpc';
'require nginx-manager/utils as utils';

var callListSites = rpc.declare({
	object: 'nginx_manager',
	method: 'list_sites',
	expect: {}
});

var callDeleteSite = rpc.declare({
	object: 'nginx_manager',
	method: 'delete_site',
	params: ['id'],
	expect: {}
});

var callEnableSite = rpc.declare({
	object: 'nginx_manager',
	method: 'enable_site',
	params: ['id'],
	expect: {}
});

var callDisableSite = rpc.declare({
	object: 'nginx_manager',
	method: 'disable_site',
	params: ['id'],
	expect: {}
});

var callRenderSite = rpc.declare({
	object: 'nginx_manager',
	method: 'render_site',
	params: ['id'],
	expect: {}
});

var callDuplicateSite = rpc.declare({
	object: 'nginx_manager',
	method: 'duplicate_site',
	params: ['id'],
	expect: {}
});

var callSaveFile = rpc.declare({
	object: 'nginx_manager',
	method: 'save_file',
	params: ['path', 'content'],
	expect: {}
});

var callSetSite = rpc.declare({
	object: 'nginx_manager',
	method: 'set_site',
	params: ['id', 'name', 'mode', 'server_name', 'listen_addr', 'listen_port', 'proxy_pass', 'root', 'index',
		'websocket', 'proxy_type', 'grpc_path', 'grpc_pass', 'custom_proxy_headers', 'redirect_https', 'redirect_http_port', 'proxy_host', 'proxy_xff', 'proxy_xfp', 'proxy_xri',
		'ssl_cert', 'ssl_protocols', 'ssl_ciphers', 'hsts_max_age',
		'access_log', 'error_log', 'custom_server_block', 'redirect_target', 'enabled',
		'proxy_connect_timeout', 'proxy_read_timeout', 'proxy_send_timeout', 'create'],
	expect: {}
});

function modeLabel(mode) {
	switch (mode) {
		case 'reverse_proxy': return _('Reverse Proxy');
		case 'static': return _('Static Website');
		case 'custom': return _('Custom Server Block');
		case 'redirect': return _('Redirect');
		default: return mode || '-';
	}
}

function renderVisitLink(url, label) {
	return E('a', {
		'class': 'nm-visit-link',
		'href': url,
		'target': '_blank',
		'rel': 'noopener noreferrer',
		'title': url
	}, label || url);
}

function renderDomainLink(site) {
	var domain = site.server_name || '';
	if (!domain)
		return '-';

	var protocol = site.has_ssl === '1' ? 'https' : 'http';
	var port = site.listen_port || (protocol === 'https' ? '443' : '80');
	var isDefaultPort = (protocol === 'https' && port === '443') ||
		(protocol === 'http' && port === '80');
	var url = protocol + '://' + domain + (isDefaultPort ? '' : ':' + port) + '/';

	return renderVisitLink(url, domain);
}

function renderBackendLink(site) {
	var backend = site.proxy_pass || site.root || '';
	if (!backend)
		return '-';

	if (/^https?:\/\//i.test(backend))
		return renderVisitLink(backend);

	return backend;
}

function buildSiteTable(sites) {
	var table = E('table', { 'class': 'table nm-site-table' });
	var thead = E('thead');
	var headerRow = E('tr', { 'class': 'tr cbi-section-table-titles' });
	[_('Enabled'), _('Name'), _('Domain'), _('Type'), _('SSL'), _('Backend / Root'), _('Actions')].forEach(function(title) {
		headerRow.appendChild(E('th', { 'class': 'th' }, title));
	});
	thead.appendChild(headerRow);
	table.appendChild(thead);

	sites.forEach(function(site) {
		var row = E('tr', site.enabled !== '1' ? { 'class': 'tr nm-row-disabled' } : { 'class': 'tr' });

		var enabledCell = E('td', { 'class': 'td', 'data-title': _('Enabled') });
		enabledCell.appendChild(E('span', { 'class': (site.enabled === '1' ? 'label success' : 'label') },
			site.enabled === '1' ? _('Enabled') : _('Disabled')));
		row.appendChild(enabledCell);

		row.appendChild(E('td', { 'class': 'td', 'data-title': _('Name') }, site.name || '-'));
		row.appendChild(E('td', { 'class': 'td', 'data-title': _('Domain') },
			E('div', { 'class': 'nm-cell-wrap' }, renderDomainLink(site))));
		row.appendChild(E('td', { 'class': 'td', 'data-title': _('Type') }, modeLabel(site.mode)));

		var sslCell = E('td', { 'class': 'td', 'data-title': _('SSL') });
		sslCell.appendChild(E('span', { 'class': (site.has_ssl === '1' ? 'label success' : 'label') },
			site.has_ssl === '1' ? _('SSL') : '-'));
		row.appendChild(sslCell);

		row.appendChild(E('td', { 'class': 'td', 'data-title': _('Backend / Root') },
			E('div', { 'class': 'nm-cell-wrap' }, renderBackendLink(site))));

		var actionsCell = E('td', { 'class': 'td nm-actions-cell', 'data-title': _('Actions') });
		var actions = E('div', { 'class': 'nm-actions' });

		actions.appendChild(E('button', {
			'class': 'cbi-button',
			'click': function() {
				location.href = L.url('admin/services/nginx-manager/sites/edit', site.id);
			}
		}, _('Edit')));

		actions.appendChild(E('button', {
			'class': 'cbi-button',
			'click': function() {
				ui.showModal(_('Clone Site'), [
					E('p', {}, _('Clone this site with a new name? The clone will be disabled by default.')),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
						E('button', {
							'class': 'cbi-button cbi-button-apply',
							'click': function() {
								ui.hideModal();
								ui.showModal(_('Cloning...'), [E('p', {}, _('Please wait...'))]);
								callDuplicateSite(site.id).then(function(result) {
									ui.hideModal();
									if (result && result.error) {
										ui.addNotification(null, E('p', {}, result.error), 'error');
									} else {
										ui.showModal(_('Redirecting'), [E('p', {}, _('Site cloned, redirecting to edit page...'))]);
										setTimeout(function() {
											ui.hideModal();
											location.href = L.url('admin/services/nginx-manager/sites/edit', result.new_id);
										}, 500);
									}
								});
							}
						}, _('Clone'))
					])
				]);
			}
		}, _('Clone')));

		actions.appendChild(E('button', {
			'class': 'cbi-button',
			'click': function() {
				callRenderSite(site.id).then(function(result) {
					var configText = (result && result.config) || '';
					var configFilePath = (result && result.config_path) || '';
					var editor = utils.createCodeEditor(configText, configFilePath || 'site.conf', { readonly: true });

					var editBtn = E('button', {
						'class': 'cbi-button',
						'click': function() {
							editor.setReadonly(false);
							editBtn.style.display = 'none';
							saveBtn.style.display = '';
						}
					}, _('Edit'));

					var saveBtn = E('button', {
						'class': 'cbi-button cbi-button-apply',
						'click': function() {
							if (!configFilePath) {
								ui.addNotification(null, E('p', {}, _('Config file path not available')), 'error');
								return;
							}
							ui.showModal(_('Confirm Save'), [
								E('p', {}, _('Save changes to the config file?')),
								E('p', {}, _('A backup will be created before saving.')),
								E('p', {}, _('Direct edits are temporary and will be overwritten whenever managed configuration is applied. Use Custom Location Directives for persistent reverse-proxy changes.')),
								E('div', { 'class': 'right' }, [
									E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
									E('button', {
										'class': 'cbi-button cbi-button-apply',
										'click': function() {
											ui.hideModal();
											callSaveFile(configFilePath, editor.textarea.value).then(function(r) {
												if (r && r.error) {
													ui.addNotification(null, E('p', {}, _('Save failed') + ': ' + r.error), 'error');
												} else {
													ui.addNotification(null, E('p', {}, _('Config file saved successfully')), 'info');
												}
											}).catch(function(err) {
												ui.addNotification(null, E('p', {}, _('Save failed') + ': ' + (err.message || err)), 'error');
											});
										}
									}, _('Save'))
								])
							]);
						}
					}, _('Save'));

					ui.showModal(_('Generated Config'), [
						editor.container,
						E('div', { 'class': 'right' }, [
							editBtn,
							saveBtn,
							E('button', {
								'class': 'btn',
								'click': function() { ui.hideModal(); }
							}, _('Close'))
						])
					]);
				});
			}
		}, _('View Config')));

		if (site.enabled === '1') {
			actions.appendChild(E('button', {
				'class': 'cbi-button cbi-button-reset',
				'click': function() {
					callDisableSite(site.id).then(function() {
						ui.addNotification(null, E('p', {}, _('Site disabled')), 'info');
						setTimeout(function() { location.reload(); }, 500);
					});
				}
			}, _('Disable')));
		} else {
			actions.appendChild(E('button', {
				'class': 'cbi-button cbi-button-apply',
				'click': function() {
					callEnableSite(site.id).then(function() {
						ui.addNotification(null, E('p', {}, _('Site enabled')), 'info');
						setTimeout(function() { location.reload(); }, 500);
					});
				}
			}, _('Enable')));
		}

		actions.appendChild(E('button', {
			'class': 'cbi-button cbi-button-reset',
			'click': function() {
				ui.showModal(_('Confirm Delete'), [
					E('p', {}, _('Are you sure you want to delete this site?')),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
						E('button', {
							'class': 'cbi-button cbi-button-reset',
							'click': function() {
								ui.hideModal();
								callDeleteSite(site.id).then(function(result) {
									if (result && result.error) {
										ui.addNotification(null, E('p', {}, result.error), 'error');
									} else {
										ui.addNotification(null, E('p', {}, _('Site deleted successfully')), 'info');
										setTimeout(function() { location.reload(); }, 500);
									}
								});
							}
						}, _('Delete'))
					])
				]);
			}
		}, _('Delete')));

		actionsCell.appendChild(actions);
		row.appendChild(actionsCell);
		table.appendChild(row);
	});

	return utils.makeScrollableTable(table);
}

return view.extend({
	load: function() {
		return callListSites().catch(function(err) {
			console.error('nginx-manager: sites load failed', err);
			return { _loadError: err };
		});
	},

	render: function(data) {
		var sites = (data && data.sites) || [];

		var container = E('div', { 'class': 'cbi-map' });

		utils.loadSharedCSS();

		if (data && data._loadError) {
			container.appendChild(E('h2', { 'name': 'content' }, _('Sites')));
			container.appendChild(utils.errorPanel(_('Unable to load sites'), _('Retry the page; if it keeps failing, check the service log.'), data._loadError));
			return utils.appendFooter(container, utils.FOOTER_OPTIONS);
		}

		container.appendChild(E('h2', { 'name': 'content' }, _('Sites')));

		var headerSection = E('div', { 'class': 'cbi-section' });

		headerSection.appendChild(E('button', {
			'class': 'cbi-button cbi-button-apply',
			'click': function() {
				var nameInput = E('input', {
					'type': 'text',
					'id': 'new-site-name',
					'placeholder': 'my-site',
					'class': 'cbi-input-text'
				});
				var nameDesc = E('div', { 'class': 'cbi-value-description' }, utils.NAME_TIP + ' ' + _('e.g. my-site, my_site_01'));
				utils.validateNameInput(nameInput, nameDesc);
				var modeSelect = E('select', { 'id': 'new-site-mode' }, [
					E('option', { 'value': 'reverse_proxy' }, _('Reverse Proxy')),
					E('option', { 'value': 'static' }, _('Static Website')),
					E('option', { 'value': 'custom' }, _('Custom Server Block')),
					E('option', { 'value': 'redirect' }, _('Redirect'))
				]);
				ui.showModal(_('Add Site'), [
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Site Name')),
						E('div', { 'class': 'cbi-value-field' }, [nameInput, nameDesc])
					]),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Type')),
						modeSelect
					]),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
						E('button', {
							'class': 'cbi-button cbi-button-apply',
							'click': function() {
								var name = nameInput.value.trim();
								var mode = modeSelect.value;
								if (!name) {
									ui.addNotification(null, E('p', {}, _('Site name is required')), 'error');
									return;
								}
								if (!utils.NAME_PATTERN.test(name)) {
									ui.addNotification(null, E('p', {}, _('Invalid site name')), 'error');
									return;
								}
								var siteId = name.replace(/[^a-zA-Z0-9_]/g, '_');
								if (sites.some(function(site) { return site.id === siteId; })) {
									ui.addNotification(null, E('p', {}, _('A site with the same normalized ID already exists.')), 'error');
									return;
								}
								ui.hideModal();
								ui.showModal(_('Creating site...'), [E('p', {}, _('Please wait...'))]);
								callSetSite(siteId, name, mode, '', '', '', '', '', '', '', '', '', '', '', '1', '', '', '', '', '', '', '', '', '', '', '', '', '', '1', '', '', '', '1').then(function(result) {
									ui.hideModal();
									if (result && result.error) {
										ui.addNotification(null, E('p', {}, result.error), 'error');
									} else {
										ui.showModal(_('Redirecting'), [E('p', {}, _('Site created, redirecting to edit page...'))]);
										setTimeout(function() {
											ui.hideModal();
											location.href = L.url('admin/services/nginx-manager/sites/edit', siteId);
										}, 500);
									}
								});
							}
						}, _('Create'))
					])
				]);
			}
		}, '\u271A ' + _('Add Site')));

		container.appendChild(headerSection);

		if (sites.length === 0) {
			container.appendChild(E('div', { 'class': 'cbi-section' }, [
				E('p', {},
					_('No sites configured. Click "Add Site" to create one.'))
			]));
			return utils.appendFooter(container, utils.FOOTER_OPTIONS);
		}

		var enabledSites = sites.filter(function(s) { return s.enabled === '1'; });
		var disabledSites = sites.filter(function(s) { return s.enabled !== '1'; });

		if (enabledSites.length > 0) {
			container.appendChild(E('div', { 'class': 'cbi-section' }, [
				E('h4', {}, _('Enabled Sites')),
				buildSiteTable(enabledSites)
			]));
		}

		if (disabledSites.length > 0) {
			container.appendChild(E('div', { 'class': 'cbi-section' }, [
				E('h4', {}, _('Disabled Sites')),
				buildSiteTable(disabledSites)
			]));
		}

		utils.updateResponsiveTableSizing();
		return utils.appendFooter(container, utils.FOOTER_OPTIONS);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
