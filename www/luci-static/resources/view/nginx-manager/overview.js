'use strict';
// SPDX-License-Identifier: AGPL-3.0-only

'require view';
'require ui';
'require rpc';
'require nginx-manager/utils as utils';

var callStatus = rpc.declare({
	object: 'nginx_manager',
	method: 'status',
	expect: {}
});

var callTestConfig = rpc.declare({
	object: 'nginx_manager',
	method: 'test_config',
	expect: {}
});

var callReloadNginx = rpc.declare({
	object: 'nginx_manager',
	method: 'reload_nginx',
	expect: {}
});

var callRestartNginx = rpc.declare({
	object: 'nginx_manager',
	method: 'restart_nginx',
	expect: {}
});

var callStartNginx = rpc.declare({
	object: 'nginx_manager',
	method: 'start_nginx',
	expect: {}
});

var callCheckCertExpiry = rpc.declare({
	object: 'nginx_manager',
	method: 'check_cert_expiry',
	expect: {}
});

var callCheckEnv = rpc.declare({
	object: 'nginx_manager',
	method: 'check_env',
	expect: {}
});

var callGetNginxT = rpc.declare({
	object: 'nginx_manager',
	method: 'get_nginx_T',
	expect: {}
});

function safeApply(fn) {
	return fn().catch(function(err) {
		if (err.code === 5) {
			ui.addNotification(null, E('p', _('Permission denied. Make sure UCI changes are applied.')));
		} else {
			ui.addNotification(null, E('p', _('Error:') + ' ' + (err.message || JSON.stringify(err))));
		}
	});
}

function setBusy(btn) {
	btn.disabled = true;
	btn.setAttribute('data-original-title', btn.textContent);
	btn.textContent = _('Loading...');
}

function resetBusy(btn) {
	btn.disabled = false;
	btn.textContent = btn.getAttribute('data-original-title') || btn.textContent;
	btn.removeAttribute('data-original-title');
}

function reloadSoon(ms) {
	setTimeout(function() { location.reload(); }, ms || 1200);
}

return view.extend({
	load: function() {
		return callStatus().catch(function(err) {
			console.error('nginx-manager: status load failed', err);
			return { _loadError: err };
		});
	},

	render: function(data) {
		var status = data || {};
		var running = status.running === '1';

		var container = E('div', { 'class': 'cbi-map' });

		utils.loadSharedCSS();

		if (status._loadError) {
			container.appendChild(E('h2', { 'name': 'content' }, _('Nginx Manager')));
			container.appendChild(utils.errorPanel(_('Unable to load status'), _('Retry the page; if it keeps failing, check the service log.'), status._loadError));
			return utils.appendFooter(container, utils.FOOTER_OPTIONS);
		}

		container.appendChild(E('h2', { 'name': 'content' }, _('Nginx Manager')));

		/* Status Banner */
		var banner = E('div', {
			'class': 'cbi-section alert-message ' + (running ? 'success' : 'warning')
		});
		banner.appendChild(E('h3', {},
			running ? _('Nginx is running') : _('Nginx is stopped')));
		banner.appendChild(E('p', {},
			running ? _('Nginx service is active and serving requests.')
				: _('Nginx service is not running. Click Start or Reload to begin.')));
		container.appendChild(banner);

		/* Stats Grid */
		var statsGrid = E('div', { 'class': 'nm-stats-grid' });

		var managedCount = parseInt(status.managed_sites) || 0;
		statsGrid.appendChild(E('div', { 'class': 'cbi-section nm-stat-card' }, [
			E('div', { 'class': 'nm-stat-value' + (managedCount > 0 ? ' green' : '') }, String(managedCount)),
			E('div', { 'class': 'nm-stat-label' }, _('Managed Sites'))
		]));

		var nonManagedCount = parseInt(status.non_managed_configs) || 0;
		var nonManagedNames = (status.non_managed_names || '').split(',').filter(Boolean);

		var certValueEl = E('div', { 'class': 'nm-stat-value' }, '-');
		statsGrid.appendChild(E('div', { 'class': 'cbi-section nm-stat-card' }, [
			certValueEl,
			E('div', { 'class': 'nm-stat-label' }, _('Certificate Expiry'))
		]));

		var sslLabel = status.ssl_module === '1' ? _('Enabled') : _('Disabled');
		var sslClass = status.ssl_module === '1' ? 'nm-stat-value green' : 'nm-stat-value orange';
		statsGrid.appendChild(E('div', { 'class': 'cbi-section nm-stat-card' }, [
			E('div', { 'class': sslClass }, sslLabel),
			E('div', { 'class': 'nm-stat-label' }, _('SSL Module'))
		]));

		var testLines = (status.last_test_result || '').split('\n');
		var testResultRaw = testLines[0];
		var testTime = (testLines[1] || '').trim();
		var testResult = !testResultRaw || testResultRaw === 'unknown' ? _('Unknown') : testResultRaw;
		var testClass = (!testResultRaw || testResultRaw === 'unknown') ? 'nm-stat-value' :
			(testResultRaw.indexOf('pass') === 0 ? 'nm-stat-value green' : 'nm-stat-value red');
		var testValueEl = E('div', { 'class': testClass }, testResult);
		if (testTime)
			testValueEl.setAttribute('title', testTime);
		statsGrid.appendChild(E('div', { 'class': 'cbi-section nm-stat-card' }, [
			testValueEl,
			E('div', { 'class': 'nm-stat-label' }, _('Last Config Test'))
		]));

		container.appendChild(statsGrid);

		/* Service Control */
		var controlSection = E('div', { 'class': 'cbi-section nm-overview-control-section' });
		controlSection.appendChild(E('h3', {}, _('Service Control')));

		var btnGroup = E('div', { 'class': 'ys-actions' });

		if (!running) {
			btnGroup.appendChild(E('button', {
				'class': 'cbi-button cbi-button-apply',
				'click': function() {
					var btn = this;
					setBusy(btn);
					return safeApply(callStartNginx).then(function() {
						resetBusy(btn);
						reloadSoon();
					});
				}
			}, '\u25B6 ' + _('Start')));
		}

		if (running) {
			btnGroup.appendChild(E('button', {
				'class': 'cbi-button cbi-button-apply',
				'click': function() {
					var btn = this;
					setBusy(btn);
					return safeApply(callReloadNginx).then(function() {
						resetBusy(btn);
						reloadSoon();
					});
				}
			}, '\u21BB ' + _('Reload')));
		}

		btnGroup.appendChild(E('button', {
			'class': 'cbi-button cbi-button-apply',
			'click': function() {
				var btn = this;
				setBusy(btn);
				return safeApply(callRestartNginx).then(function() {
					resetBusy(btn);
					reloadSoon();
				});
			}
		}, '\u21BB ' + _('Restart')));

		btnGroup.appendChild(E('button', {
			'class': 'cbi-button',
			'click': function() {
				var btn = this;
				setBusy(btn);
				return callTestConfig().then(function(result) {
					resetBusy(btn);
					/* Reflect the fresh result without a page reload */
					var passed = result && (result.success === '1' || result.success === 1 || result.success === true);
					testValueEl.textContent = passed ? 'pass' : 'fail';
					testValueEl.className = 'nm-stat-value ' + (passed ? 'green' : 'red');
					testValueEl.removeAttribute('title');

					var output = (result && result.output) || _('No output');
					/* 结论面板置顶、诊断明细折叠；正文与逐字原文分开，避免警告出现两遍 */
					ui.showModal(_('Config Test Result'),
						utils.testOutputModalBody(output).concat([
							E('div', { 'class': 'right' }, [
								E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('OK'))
							])
						]));
				}).catch(function(err) {
					resetBusy(btn);
					ui.addNotification(null, E('p', {}, _('Error:') + ' ' + (err.message || JSON.stringify(err))));
				});
			}
		}, _('Test Config')));

		btnGroup.appendChild(E('button', {
			'class': 'cbi-button',
			'click': function() {
				return callGetNginxT().then(function(result) {
					var content = (result && result.content) || '';
					ui.showModal(_('View Full Config'),
						utils.testOutputModalBody(content).concat([
							E('div', { 'class': 'right' }, [
								E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Close'))
							])
						]));
				});
			}
		}, _('View Full Config')));

		controlSection.appendChild(btnGroup);
		container.appendChild(controlSection);

		/* Service Information */
		var infoSection = E('div', { 'class': 'cbi-section' });
		infoSection.appendChild(E('h3', {}, _('Service Information')));

		var infoTable = E('table', { 'class': 'table nm-overview-detail-table' });

		infoTable.appendChild(E('tr', { 'class': 'tr' }, [
			E('th', { 'class': 'th', 'scope': 'row' }, _('Version')),
			E('td', { 'class': 'td' }, status.version || '-')
		]));

		infoTable.appendChild(E('tr', { 'class': 'tr' }, [
			E('th', { 'class': 'th', 'scope': 'row' }, _('Listening Ports')),
			E('td', { 'class': 'td' }, status.listening_ports || '-')
		]));

		infoTable.appendChild(E('tr', { 'class': 'tr' }, [
			E('th', { 'class': 'th', 'scope': 'row' }, _('Last Reload')),
			E('td', { 'class': 'td' }, !status.last_reload || status.last_reload === 'unknown' ? _('Unknown') : status.last_reload)
		]));

		if (nonManagedCount > 0) {
			var nonManagedText = String(nonManagedCount);
			if (nonManagedNames.length)
				nonManagedText += ' (' + nonManagedNames.join(', ') + ')';
			infoTable.appendChild(E('tr', { 'class': 'tr' }, [
				E('th', { 'class': 'th', 'scope': 'row' }, _('Non-Managed Configs')),
				E('td', { 'class': 'td' }, nonManagedText)
			]));
		}

		infoSection.appendChild(infoTable);
		container.appendChild(infoSection);

		function renderEnvTable(envData) {
			envData = envData || {};
			while (envTable.firstChild)
				envTable.removeChild(envTable.firstChild);

			envTable.appendChild(E('tr', { 'class': 'tr' }, [
				E('th', { 'class': 'th', 'scope': 'row' }, _('OpenWrt version')),
				E('td', { 'class': 'td' }, envData.openwrt_version || '-')
			]));

			envTable.appendChild(E('tr', { 'class': 'tr' }, [
				E('th', { 'class': 'th', 'scope': 'row' }, _('Package manager')),
				E('td', { 'class': 'td' }, envData.package_manager || '-')
			]));

			envTable.appendChild(E('tr', { 'class': 'tr' }, [
				E('th', { 'class': 'th', 'scope': 'row' }, _('Plugin version')),
				E('td', { 'class': 'td' }, envData.version || status.version || '-')
			]));

			var depChecks = [
				{ key: 'nginx_ssl', label: _('HTTPS') },
				{ key: 'openssl_util', label: _('OpenSSL') },
				{ key: 'acme', label: _('ACME service') },
				{ key: 'acme_dnsapi', label: _('DNS plugins') },
				{ key: 'initd_nginx', label: _('Nginx service') },
				{ key: 'uci_template', label: _('Config template') },
				{ key: 'nginx_quic', label: _('HTTP/3') }
			];

			depChecks.forEach(function(dep) {
				var hasValue = envData[dep.key] !== undefined;
				var passed = envData[dep.key] === 1 || envData[dep.key] === '1';
				var badge = E('span', {
					'class': (hasValue ? (passed ? 'label success' : 'label important') : 'label')
				}, hasValue ? ((passed ? '\u2714 ' : '\u2718 ') + (passed ? _('OK') : _('Missing'))) : _('Loading...'));
				envTable.appendChild(E('tr', { 'class': 'tr' }, [
					E('th', { 'class': 'th', 'scope': 'row' }, dep.label),
					E('td', { 'class': 'td' }, badge)
				]));
			});
		}

		function renderCertExpiry(certExpiry) {
			while (certHost.firstChild)
				certHost.removeChild(certHost.firstChild);

			certValueEl.removeAttribute('title');
			if (!certExpiry) {
				certValueEl.textContent = _('Unknown');
				return;
			}

			var certificates = certExpiry.certificates || [];
			var dated = certificates.filter(function(c) {
				return c.days_remaining !== undefined && !isNaN(parseInt(c.days_remaining));
			});
			if (!dated.length) {
				certValueEl.textContent = _('None');
				return;
			}

			function daysText(days) {
				return days < 0 ? _('Expired') : _('%d days').replace('%d', days);
			}

			var nearest = dated.reduce(function(a, b) {
				return parseInt(b.days_remaining) < parseInt(a.days_remaining) ? b : a;
			});
			certValueEl.textContent = daysText(parseInt(nearest.days_remaining));
			certValueEl.setAttribute('title', dated.map(function(c) {
				return c.name + ': ' + daysText(parseInt(c.days_remaining));
			}).join(', '));

			var expiring = certificates.filter(function(c) {
				return c.days_remaining !== undefined && parseInt(c.days_remaining) < 30;
			});
			if (!expiring.length)
				return;

			var certSection = E('div', { 'class': 'cbi-section' });
			certSection.appendChild(E('h3', {}, _('Certificate Expiry')));
			var certAlert = E('div', { 'class': 'alert-message warning' });
			expiring.forEach(function(cert) {
				var days = parseInt(cert.days_remaining);
				var msg = days < 0
					? cert.name + ': ' + _('Expired')
					: cert.name + ': ' + days + ' ' + _('days remaining');
				certAlert.appendChild(E('p', {}, msg));
			});
			certSection.appendChild(certAlert);
			certHost.appendChild(certSection);
		}

		/* Environment Detection */
		var envSection = E('div', { 'class': 'cbi-section' });
		envSection.appendChild(E('h3', {}, _('Environment Detection')));

		var envTable = E('table', { 'class': 'table nm-overview-detail-table' });
		renderEnvTable({});
		envSection.appendChild(envTable);
		container.appendChild(envSection);

		/* Certificate Expiry Warning */
		var certHost = E('div', {});
		container.appendChild(certHost);
		window.setTimeout(function() {
			callCheckEnv().then(renderEnvTable).catch(function() {
				renderEnvTable({});
			});
			callCheckCertExpiry().then(renderCertExpiry).catch(function() {
				renderCertExpiry(null);
			});
		}, 0);

		return utils.appendFooter(container, utils.FOOTER_OPTIONS);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
