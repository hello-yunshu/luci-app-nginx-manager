'use strict';
// SPDX-License-Identifier: AGPL-3.0-only

'require view';
'require ui';
'require rpc';
'require nginx-manager/utils as utils';
'require nginx-manager/rpc-error as rpcError';
'require nginx-manager/onboarding as onboarding';
'require nginx-manager/site-form as siteForm';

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
		'websocket', 'proxy_type', 'grpc_path', 'grpc_pass', 'custom_proxy_headers', 'redirect_https', 'redirect_http_port', 'redirect_owner', 'proxy_host', 'proxy_xff', 'proxy_xfp', 'proxy_xri',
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

function showSiteLoadFailureModal(reloadOnClose, error) {
	ui.showModal(_('Edit Site'), [
		utils.errorPanel(_('Unable to load site'), _('Retry the page; if it keeps failing, check the service log.'), error),
		E('div', { 'class': 'right' }, [
			E('button', {
				'class': 'btn',
				'click': function() {
					ui.hideModal();
					if (reloadOnClose)
						setTimeout(function() { location.reload(); }, 200);
				}
			}, _('Close'))
		])
	], 'cbi-modal');
}

function openSiteEditModal(siteId, options) {
	options = options || {};
	var reloadOnClose = !!options.reloadOnClose;
	ui.showModal(_('Edit Site'), [E('p', {}, _('Loading...'))], 'cbi-modal');
	siteForm.load(siteId).then(function(data) {
		if (data.certError || (data.site && data.site._loadError)) {
			showSiteLoadFailureModal(reloadOnClose, data.site && data.site._loadError);
			return;
		}
		var form = siteForm.render(siteId, data.site, data.certs, {
			inModal: true,
			onCancel: function() {
				ui.hideModal();
				if (reloadOnClose)
					setTimeout(function() { location.reload(); }, 200);
			},
			onSaved: function() {
				ui.hideModal();
				setTimeout(function() { location.reload(); }, 500);
			}
		});
		var footer = form.querySelector('.nm-site-modal-footer');
		if (footer && footer.parentNode === form)
			form.removeChild(footer);
		ui.showModal(_('Edit Site'), footer ? [ form, footer ] : [ form ], 'cbi-modal');
	}).catch(function(err) {
		showSiteLoadFailureModal(reloadOnClose, err);
	});
}

function buildSiteTable(sites) {
	var table = E('table', { 'class': 'table nm-site-table' });
	var thead = E('thead');
	var headerRow = E('tr', { 'class': 'tr cbi-section-table-titles' });
	[_('Enabled'), _('Name'), _('Domain'), _('Type'), _('SSL'), _('HTTP Redirect'), _('Backend / Root'), _('Actions')].forEach(function(title) {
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

		var redirectCell = E('td', { 'class': 'td', 'data-title': _('HTTP Redirect') });
		var redirectStatus = site.redirect_status || 'none';
		if (redirectStatus === 'active' || redirectStatus === 'same_port') {
			redirectCell.appendChild(E('span', { 'class': 'label success' }, _('Active')));
		} else if (redirectStatus === 'skipped') {
			var ownerId = site.redirect_skip_owner || '';
			var ownerSite = sites.find(function(s) { return s.id === ownerId; });
			var ownerName = ownerSite ? (ownerSite.name || ownerSite.id) : (ownerId || _('another site'));
			var skipTitle = ownerId
				? _('HTTP redirect is handled by another enabled site: %s').format(ownerName)
				: _('Another enabled site owns the HTTP→HTTPS redirect for this domain and port');
			redirectCell.appendChild(E('span', {
				'class': 'label',
				'title': skipTitle
			}, _('Skipped')));
		} else if (redirectStatus === 'conflict') {
			redirectCell.appendChild(E('span', {
				'class': 'label warning',
				'title': _('Another enabled site already listens on this domain and port')
			}, _('Conflict')));
		} else {
			redirectCell.appendChild(document.createTextNode('-'));
		}
		row.appendChild(redirectCell);

		row.appendChild(E('td', { 'class': 'td', 'data-title': _('Backend / Root') },
			E('div', { 'class': 'nm-cell-wrap' }, renderBackendLink(site))));

		var actionsCell = E('td', { 'class': 'td nm-actions-cell', 'data-title': _('Actions') });
		var actions = E('div', { 'class': 'nm-actions' });

		actions.appendChild(E('button', {
			'class': 'cbi-button',
			'click': function() {
				openSiteEditModal(site.id);
			}
		}, _('Edit')));

		actions.appendChild(E('button', {
			'class': 'cbi-button',
			'click': function() {
				var cloning = false;
				var cloneBtn = E('button', {
					'class': 'cbi-button cbi-button-apply',
					'click': function() {
						if (cloning)
							return;
						cloning = true;
						cloneBtn.disabled = true;
						utils.clearModalNotification();
						callDuplicateSite(site.id).then(function(result) {
							if (result && result.error) {
								cloning = false;
								cloneBtn.disabled = false;
								ui.addNotification(null, E('p', {}, rpcError.formatRpcError(result)), 'error');
								return;
							}
							cloning = false;
							cloneBtn.disabled = false;
							ui.hideModal();
							openSiteEditModal(result.new_id, { reloadOnClose: true });
						}).catch(function(err) {
							cloning = false;
							cloneBtn.disabled = false;
							ui.addNotification(null, E('p', {}, rpcError.formatRpcError(null, (err && err.message) || String(err))), 'error');
						});
					}
				}, _('Clone'));
				ui.showModal(_('Clone Site'), [
					E('p', {}, _('Clone this site with a new name? The clone will be disabled by default.')),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
						cloneBtn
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
											utils.clearModalNotification();
											callSaveFile(configFilePath, editor.textarea.value).then(function(r) {
												if (r && r.error) {
													ui.addNotification(null, E('p', {}, _('Save failed') + ': ' + r.error), 'error');
												} else {
													ui.hideModal();
													ui.addNotification(null, E('p', {}, _('Config file saved successfully')), 'info');
												}
											}).catch(function(err) {
												ui.addNotification(null, E('p', {}, _('Save failed') + ': ' + ((err && err.message) || err)), 'error');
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
			'class': 'cbi-button cbi-button-remove',
			'click': function() {
				var deleting = false;
				var deleteBtn = E('button', {
					'class': 'cbi-button cbi-button-remove',
					'click': function() {
						if (deleting)
							return;
						deleting = true;
						deleteBtn.disabled = true;
						utils.clearModalNotification();
						callDeleteSite(site.id).then(function(result) {
							if (result && result.error) {
								deleting = false;
								deleteBtn.disabled = false;
								ui.addNotification(null, E('p', {}, rpcError.formatRpcError(result)), 'error');
								return;
							}
							ui.hideModal();
							ui.addNotification(null, E('p', {}, _('Site deleted successfully')), 'info');
							setTimeout(function() { location.reload(); }, 500);
						}).catch(function(err) {
							deleting = false;
							deleteBtn.disabled = false;
							ui.addNotification(null, E('p', {}, rpcError.formatRpcError(null, (err && err.message) || String(err))), 'error');
						});
					}
				}, _('Delete'));
				ui.showModal(_('Confirm Delete'), [
					E('p', {}, _('Are you sure you want to delete this site?')),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
						deleteBtn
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
		return Promise.all([
			callListSites().catch(function(err) {
				console.error('nginx-manager: sites load failed', err);
				return { _loadError: err };
			}),
			onboarding.readState()
		]);
	},

	render: function(data) {
		var siteData = (data && data[0]) || {};
		var guideState = (data && data[1]) || {};
		var seenGuides = onboarding.parseSeen(guideState);
		var replayGuide = !!guideState.replay;
		var sites = (siteData && siteData.sites) || [];

		var container = E('div', { 'class': 'cbi-map' });

		utils.loadSharedCSS();

		if (siteData && siteData._loadError) {
			container.appendChild(E('h2', { 'name': 'content' }, _('Sites')));
			container.appendChild(utils.errorPanel(_('Unable to load sites'), _('Retry the page; if it keeps failing, check the service log.'), siteData._loadError));
			return utils.appendFooter(container, utils.FOOTER_OPTIONS);
		}

		container.appendChild(E('h2', { 'name': 'content' }, _('Sites')));

		if (!onboarding.isSeen(seenGuides, onboarding.SITES_GUIDE_ID) &&
			(replayGuide || !onboarding.isSeen(seenGuides, onboarding.BASIC_GUIDE_ID))) {
			var sitesGuideBody = [];
			if (sites.length === 0) {
				sitesGuideBody.push(E('p', {}, _('You do not need to configure everything at once. Start with one site; you can add more later.')));
				sitesGuideBody.push(E('ol', { 'class': 'nm-guide-list' }, [
					E('li', {}, _('Click Add Site below. Choose a type: reverse proxy forwards to a local service, static serves files, redirect forwards elsewhere, custom lets you write a server block.')),
					E('li', {}, _('In the edit dialog, set Server Name and Listening Port, then fill the backend, root, or target field that matches the type.')),
					E('li', {}, _('Click Save & Apply. Nginx Manager generates the config, tests it, and reloads Nginx.'))
				]));
				sitesGuideBody.push(E('p', { 'class': 'cbi-value-description' }, _('HTTPS certificates are optional. Add one in Certificates first if the site should use SSL.')));
			} else {
				var enabledCount = sites.filter(function(site) { return site.enabled === '1'; }).length;
				if (enabledCount === 0) {
					sitesGuideBody.push(E('p', {}, _('You already have sites, but all are disabled. Use Enable in the table below to activate one, then return to Overview to verify the configuration.')));
				} else {
					sitesGuideBody.push(E('p', {}, _('You already have enabled sites. Use the table below to edit them, or return to Overview to run the configuration test.')));
				}
			}
			sitesGuideBody.push(E('div', { 'class': 'ys-actions' }, [
				E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/services/nginx-manager/overview') }, [ _('Back to overview') ])
			]));
			var sitesGuideChildren = [
				E('div', { 'class': 'nm-guide-head' }, [
					E('h3', {}, [ sites.length === 0 ? _('Start with one site') : _('Your sites') ]),
					onboarding.createDismissButton(seenGuides, {
						guideId: onboarding.SITES_GUIDE_ID,
						preserveReplay: true,
						replay: replayGuide
					})
				])
			];
			if (sites.length === 0)
				sitesGuideChildren.push(E('p', { 'class': 'nm-guide-intro' }, [ _('Follow these steps to create a working site. You can change or delete it later.') ]));
			container.appendChild(E('div', { 'class': 'cbi-section nm-guide', 'data-nm-guide': 'sites' }, sitesGuideChildren.concat(sitesGuideBody)));
		}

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

				/* Minimum fields required by set_site, so Create can apply a valid site */
				var domainInput = E('input', { 'type': 'text', 'id': 'new-site-domain', 'placeholder': 'example.com', 'class': 'cbi-input-text' });
				var domainRow = E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'new-site-domain' }, _('Domain')),
					E('div', { 'class': 'cbi-value-field' }, [domainInput])
				]);

				var proxyPassInput = E('input', { 'type': 'text', 'id': 'new-site-proxy-pass', 'placeholder': 'http://127.0.0.1:3000', 'class': 'cbi-input-text' });
				var proxyPassRow = E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'new-site-proxy-pass' }, _('Backend Address')),
					E('div', { 'class': 'cbi-value-field' }, [proxyPassInput])
				]);

				var rootInput = E('input', { 'type': 'text', 'id': 'new-site-root', 'placeholder': '/www/mysite', 'class': 'cbi-input-text' });
				var rootRow = E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'new-site-root' }, _('Root Directory')),
					E('div', { 'class': 'cbi-value-field' }, [rootInput])
				]);

				var redirectTargetInput = E('input', { 'type': 'text', 'id': 'new-site-redirect-target', 'placeholder': 'https://example.com', 'class': 'cbi-input-text' });
				var redirectTargetRow = E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'new-site-redirect-target' }, _('Redirect Target')),
					E('div', { 'class': 'cbi-value-field' }, [redirectTargetInput])
				]);

				var customBlockInput = E('textarea', { 'id': 'new-site-custom-block', 'class': 'cbi-input-textarea', 'rows': 6, 'placeholder': 'server {\n    listen 8080;\n}' });
				var customBlockRow = E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'new-site-custom-block' }, _('Custom Server Block Content')),
					E('div', { 'class': 'cbi-value-field' }, [customBlockInput])
				]);

				function updateModeFields() {
					var mode = modeSelect.value;
					domainRow.style.display = (mode === 'custom') ? 'none' : '';
					proxyPassRow.style.display = (mode === 'reverse_proxy') ? '' : 'none';
					rootRow.style.display = (mode === 'static') ? '' : 'none';
					redirectTargetRow.style.display = (mode === 'redirect') ? '' : 'none';
					customBlockRow.style.display = (mode === 'custom') ? '' : 'none';
				}
				modeSelect.addEventListener('change', updateModeFields);
				updateModeFields();

				var creating = false;
				var createBtn;
				function resetCreateBtn() {
					creating = false;
					if (createBtn) {
						createBtn.disabled = false;
						createBtn.textContent = _('Create');
					}
				}
				ui.showModal(_('Add Site'), [
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Site Name')),
						E('div', { 'class': 'cbi-value-field' }, [nameInput, nameDesc])
					]),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title', 'for': 'new-site-mode' }, _('Type')),
						E('div', { 'class': 'cbi-value-field' }, [modeSelect])
					]),
					domainRow,
					proxyPassRow,
					rootRow,
					redirectTargetRow,
					customBlockRow,
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
						createBtn = E('button', {
							'class': 'cbi-button cbi-button-apply',
							'click': function() {
								if (creating)
									return;
								utils.clearModalNotification();
								var name = nameInput.value.trim();
								var mode = modeSelect.value;
								var domain = domainInput.value.trim();
								var proxyPass = proxyPassInput.value.trim();
								var root = rootInput.value.trim();
								var redirectTarget = redirectTargetInput.value.trim();
								var customBlock = customBlockInput.value;

								if (!name) {
									ui.addNotification(null, E('p', {}, _('Site name is required')), 'error');
									return;
								}
								if (!utils.NAME_PATTERN.test(name)) {
									ui.addNotification(null, E('p', {}, _('Invalid site name')), 'error');
									return;
								}
								if (mode !== 'custom') {
									if (!domain) {
										ui.addNotification(null, E('p', {}, _('Domain is required')), 'error');
										return;
									}
									if (!/^[a-zA-Z0-9._*-]+$/.test(domain)) {
										ui.addNotification(null, E('p', {}, _('Invalid domain')), 'error');
										return;
									}
								}
								if (mode === 'reverse_proxy' && !proxyPass) {
									ui.addNotification(null, E('p', {}, _('Backend address is required')), 'error');
									return;
								}
								if (mode === 'static' && !root) {
									ui.addNotification(null, E('p', {}, _('Root directory is required')), 'error');
									return;
								}
								if (mode === 'redirect' && !redirectTarget) {
									ui.addNotification(null, E('p', {}, _('Redirect target is required')), 'error');
									return;
								}
								if (mode === 'custom' && !customBlock.trim()) {
									ui.addNotification(null, E('p', {}, _('Server block content is required')), 'error');
									return;
								}
								var siteId = name.replace(/[^a-zA-Z0-9_]/g, '_');
								if (sites.some(function(site) { return site.id === siteId; })) {
									ui.addNotification(null, E('p', {}, _('A site with the same normalized ID already exists.')), 'error');
									return;
								}
								creating = true;
								createBtn.disabled = true;
								createBtn.textContent = _('Creating site...');
								// redirect_https defaults on to match the standalone Add Site form.
								callSetSite(
									siteId, name, mode, domain,
									'', '80',
									proxyPass, root, '',
									'',
									(mode === 'reverse_proxy' ? 'http' : ''), '', '', '',
									'1', '', '0', '1', '1', '1', '1',
									'', '', '', '',
									'0', '1', customBlock, redirectTarget, '1',
									'', '', '',
									'1'
								).then(function(result) {
									if (result && result.error) {
										resetCreateBtn();
										ui.addNotification(null, E('p', {}, rpcError.formatRpcError(result)), 'error');
										return;
									}
									resetCreateBtn();
									ui.hideModal();
									openSiteEditModal(siteId, { reloadOnClose: true });
								}).catch(function(err) {
									resetCreateBtn();
									ui.addNotification(null, E('p', {}, rpcError.formatRpcError(null, (err && err.message) || String(err))), 'error');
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
