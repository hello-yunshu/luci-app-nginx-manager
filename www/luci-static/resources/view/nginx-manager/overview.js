'use strict';
// SPDX-License-Identifier: AGPL-3.0-only

'require view';
'require ui';
'require rpc';
'require nginx-manager/utils as utils';
'require nginx-manager/rpc-error as rpcError';
'require nginx-manager/onboarding as onboarding';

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

var callListSites = rpc.declare({
	object: 'nginx_manager',
	method: 'list_sites',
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
		return Promise.all([
			callStatus().catch(function(err) {
				console.error('nginx-manager: status load failed', err);
				return { _loadError: err };
			}),
			callListSites().catch(function(err) {
				console.error('nginx-manager: sites load failed', err);
				return { _loadError: err };
			}),
			onboarding.readState()
		]);
	},

	render: function(data) {
		var status = (data && data[0]) || {};
		var sitesData = (data && data[1]) || {};
		var guideState = (data && data[2]) || {};
		var seenGuides = onboarding.parseSeen(guideState);
		var replayGuide = !!guideState.replay;
		var statusError = !!status._loadError;
		var sitesError = !!(sitesData && sitesData._loadError);
		var sites = (sitesData && Array.isArray(sitesData.sites)) ? sitesData.sites : [];
		var enabledSites = sites.filter(function(site) { return site.enabled === '1'; });
		var siteCount = sites.length;
		var enabledCount = enabledSites.length;
		var running = status.running === '1';
		var testLines = String(status.last_test_result || '').split('\n');
		var testFirst = (testLines[0] || '').trim();
		var configTestPassed = testFirst.indexOf('pass') === 0;
		var configTestFailed = testFirst.indexOf('fail') === 0;

		var container = E('div', { 'class': 'cbi-map' });

		utils.loadSharedCSS();

		function notifyError(error) {
			ui.addNotification(null, E('p', {},
				_('Error:') + ' ' + (error && error.message ? error.message : error)), 'error');
		}

		function retryGuideButton() {
			var button = E('button', {
				'class': 'btn cbi-button',
				'type': 'button',
				'data-nm-guide-retry': '1'
			}, [ _('Retry') ]);
			button.addEventListener('click', function() { window.location.reload(); });
			return button;
		}

		function startGuideButton() {
			var button = E('button', {
				'class': 'btn cbi-button cbi-button-action',
				'type': 'button',
				'data-nm-guide-start': '1'
			}, [ _('Start Nginx') ]);
			button.addEventListener('click', function() {
				if (button.disabled)
					return;
				var original = button.textContent;
				button.disabled = true;
				button.textContent = _('Loading...');
				callStartNginx().then(function(result) {
					if (result && result.error)
						throw new Error(rpcError.formatRpcError(result));
					window.location.reload();
				}).catch(function(error) {
					button.disabled = false;
					button.textContent = original;
					notifyError(error);
				});
			});
			return button;
		}

		function testGuideButton() {
			var button = E('button', {
				'class': 'btn cbi-button cbi-button-action',
				'type': 'button',
				'data-nm-guide-test': '1'
			}, [ _('Test Config') ]);
			button.addEventListener('click', function() {
				if (button.disabled)
					return;
				var original = button.textContent;
				button.disabled = true;
				button.textContent = _('Loading...');
				callTestConfig().then(function(result) {
					button.disabled = false;
					button.textContent = original;
					var output = (result && result.output) || _('No output');
					ui.showModal(_('Config Test Result'),
						utils.testOutputModalBody(output).concat([
							E('div', { 'class': 'right' }, [
								E('button', {
									'class': 'btn',
									'click': function() {
										ui.hideModal();
										window.location.reload();
									}
								}, _('OK'))
							])
						]));
				}).catch(function(error) {
					button.disabled = false;
					button.textContent = original;
					notifyError(error);
				});
			});
			return button;
		}

		var stepBadge = function(state) {
			var map = {
				done: [ _('Done'), 'success' ],
				action: [ _('Needs your action'), 'warning' ],
				waiting: [ _('Waiting'), '' ],
				blocked: [ _('Needs your attention'), 'important' ]
			};
			return map[state] || map.waiting;
		};

		var step1;
		if (statusError) {
			step1 = {
				state: 'action',
				title: _('Check the Nginx service'),
				text: _('Service status is unavailable. Retry to load it.'),
				actionNode: retryGuideButton()
			};
		} else if (!running && configTestFailed) {
			step1 = {
				state: 'blocked',
				title: _('Turn on Nginx'),
				text: _('The last configuration test failed. Fix the error in Sites or Core Config, then test again.'),
				actionNode: testGuideButton()
			};
		} else if (!running) {
			step1 = {
				state: 'action',
				title: _('Turn on Nginx'),
				text: _('Nginx is not running. Start the service before testing your first site.'),
				actionNode: startGuideButton()
			};
		} else {
			step1 = {
				state: 'done',
				title: _('Check the Nginx service'),
				text: _('Nginx is running and ready to serve requests.')
			};
		}

		var step2;
		if (statusError) {
			step2 = {
				state: 'waiting',
				title: _('Create and enable a site'),
				text: _('Waiting for service status.')
			};
		} else if (sitesError) {
			step2 = {
				state: 'action',
				title: _('Create and enable a site'),
				text: _('Site list is unavailable. Retry to load it.'),
				actionNode: retryGuideButton()
			};
		} else if (!siteCount) {
			step2 = {
				state: 'action',
				title: _('Create the first site'),
				text: _('Add a reverse proxy, static website, redirect, or custom server block. You only need one to start.'),
				action: { href: L.url('admin/services/nginx-manager/sites'), label: _('Open Sites') }
			};
		} else if (!enabledCount) {
			step2 = {
				state: 'action',
				title: _('Enable a site'),
				text: _('You have sites, but none are enabled yet. Enable one in Sites so Nginx can serve it.'),
				action: { href: L.url('admin/services/nginx-manager/sites'), label: _('Open Sites') }
			};
		} else {
			step2 = {
				state: 'done',
				title: _('Create and enable a site'),
				text: _('A site is created and enabled.')
			};
		}

		var step3;
		var step3Title = _('Test and apply the configuration');
		if (statusError) {
			step3 = { state: 'waiting', title: step3Title, text: _('Waiting for service status.') };
		} else if (sitesError) {
			step3 = { state: 'waiting', title: step3Title, text: _('Waiting for the site list.') };
		} else if (!enabledCount) {
			step3 = { state: 'waiting', title: step3Title, text: _('After a site is enabled, run a configuration test and reload Nginx.') };
		} else if (configTestFailed) {
			step3 = {
				state: 'blocked',
				title: step3Title,
				text: _('The last configuration test failed. Fix the error in Sites or Core Config, then test again.'),
				actionNode: testGuideButton()
			};
		} else if (!configTestPassed) {
			step3 = {
				state: 'action',
				title: step3Title,
				text: _('Run Test Config to verify the current configuration before using the site.'),
				actionNode: testGuideButton()
			};
		} else if (!running) {
			step3 = { state: 'waiting', title: step3Title, text: _('The configuration test passed. Start Nginx from the first step.') };
		} else {
			step3 = { state: 'done', title: step3Title, text: _('The configuration test passed and Nginx is running with an enabled site.') };
		}

		var basicGuideSeen = onboarding.isSeen(seenGuides, onboarding.BASIC_GUIDE_ID);
		var canPersistGuide = onboarding.canPersistGuide();
		var guideComplete = step1.state == 'done' && step2.state == 'done' && step3.state == 'done';
		var guideVisible = replayGuide || (!basicGuideSeen && !(guideComplete && canPersistGuide));

		if (!replayGuide && !basicGuideSeen && guideComplete && canPersistGuide) {
			onboarding.markSeen(onboarding.BASIC_GUIDE_ID, seenGuides).catch(function(error) {
				console.error('nginx-manager: onboarding state save failed', error);
			});
		}

		var guideNext = (function() {
			if (step1.state == 'action' || step1.state == 'blocked' || step1.state == 'waiting')
				return step1;
			if (step2.state == 'action' || step2.state == 'blocked')
				return step2;
			if (step3.state == 'done')
				return {
					state: 'done',
					title: _('Everything is ready'),
					text: _('Nginx is running and your first site passed the configuration test. You can add HTTPS certificates or more sites later.')
				};
			return step3;
		})();
		var guideNextKicker = {
			done: _('All set'),
			action: _('Next step'),
			blocked: _('Needs your attention'),
			waiting: _('Please wait')
		}[guideNext.state] || _('Please wait');
		var nextActionNode = guideNext.actionNode || (guideNext.action
			? E('a', {
				'class': 'btn cbi-button' + (guideNext.state == 'action' ? ' cbi-button-action' : ''),
				'href': guideNext.action.href
			}, [ guideNext.action.label ])
			: null);
		var guideNextChildren = [
			E('div', { 'class': 'nm-guide-next-kicker' }, [ guideNextKicker ]),
			E('h3', {}, [ guideNext.title ]),
			E('p', {}, [ guideNext.text ])
		];
		if (nextActionNode)
			guideNextChildren.push(E('div', { 'class': 'nm-guide-next-actions' }, [ nextActionNode ]));

		var renderGuideStep = function(number, step) {
			var badge = stepBadge(step.state);
			return E('li', { 'class': 'nm-guide-step nm-guide-step--' + step.state, 'data-nm-guide-step': String(number) }, [
				E('div', { 'class': 'nm-guide-step-head' }, [
					E('span', { 'class': 'nm-guide-step-number', 'aria-hidden': 'true' }, [ String(number) ]),
					E('strong', {}, [ step.title ]),
					E('span', { 'class': 'label' + (badge[1] ? ' ' + badge[1] : '') }, [ badge[0] ])
				]),
				E('p', { 'class': 'nm-guide-step-text' }, [ step.text ])
			]);
		};
		var guideCard = !guideVisible ? null : E('div', { 'class': 'cbi-section nm-guide', 'data-nm-guide': 'overview' }, [
			E('div', { 'class': 'nm-guide-head' }, [
				E('h3', {}, [ _('Start here') ]),
				onboarding.createDismissButton(seenGuides)
			]),
			E('p', { 'class': 'nm-guide-intro' }, [ _('Follow the highlighted step. You only need one site to get started; HTTPS certificates are optional and can be added later.') ]),
			E('div', { 'class': 'nm-guide-next nm-guide-next--' + guideNext.state, 'role': 'status', 'aria-live': 'polite' }, guideNextChildren),
			E('ol', { 'class': 'nm-guide-steps' }, [
				renderGuideStep(1, step1),
				renderGuideStep(2, step2),
				renderGuideStep(3, step3)
			])
		]);

		container.appendChild(E('h2', { 'name': 'content' }, _('Nginx Manager')));

		if (statusError) {
			if (guideCard)
				container.appendChild(guideCard);
			container.appendChild(utils.errorPanel(_('Unable to load status'), _('Retry the page; if it keeps failing, check the service log.'), status._loadError));
			return utils.appendFooter(container, utils.FOOTER_OPTIONS);
		}

		/* Status Banner */
		var banner = E('div', {
			'class': 'cbi-section alert-message ' + (running ? 'success' : 'warning')
		});
		if (guideVisible) {
			banner.appendChild(E('strong', {},
				running ? _('Nginx is running') : _('Nginx is stopped')));
		} else {
			banner.appendChild(E('h3', {},
				running ? _('Nginx is running') : _('Nginx is stopped')));
			banner.appendChild(E('p', {},
				running ? _('Nginx service is active and serving requests.')
					: _('Nginx service is not running. Click Start or Reload to begin.')));
		}
		container.appendChild(banner);
		if (guideCard)
			container.appendChild(guideCard);

		/* Stats Grid */
		var statsGrid = E('div', { 'class': 'nm-stats-grid' });

		var managedCount = parseInt(status.managed_sites) || 0;
		statsGrid.appendChild(E('div', { 'class': 'cbi-section nm-stat-card' }, [
			E('div', { 'class': 'nm-stat-value' }, String(managedCount)),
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
		statsGrid.appendChild(E('div', { 'class': 'cbi-section nm-stat-card' }, [
			E('div', { 'class': 'nm-stat-value' }, sslLabel),
			E('div', { 'class': 'nm-stat-label' }, _('SSL Module'))
		]));

		var testLines = (status.last_test_result || '').split('\n');
		var testResultRaw = testLines[0];
		var testTime = (testLines[1] || '').trim();
		var testResult = !testResultRaw || testResultRaw === 'unknown' ? _('Unknown') :
			(testResultRaw.indexOf('pass') === 0 ? _('Pass') : _('Fail'));
		var testValueEl = E('div', { 'class': 'nm-stat-value' }, testResult);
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
					testValueEl.textContent = passed ? _('Pass') : _('Fail');
					testValueEl.className = 'nm-stat-value';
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

		var envDeps = [
			{ key: 'nginx_ssl', label: _('HTTPS') },
			{ key: 'openssl_util', label: _('OpenSSL') },
			{ key: 'acme', label: _('ACME service') },
			{ key: 'acme_dnsapi', label: _('DNS plugins') },
			{ key: 'initd_nginx', label: _('Nginx service') },
			{ key: 'uci_template', label: _('Config template') },
			{ key: 'nginx_quic', label: _('HTTP/3') }
		];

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

			envDeps.forEach(function(dep) {
				var hasValue = envData[dep.key] !== undefined;
				var passed = envData[dep.key] === 1 || envData[dep.key] === '1';
				var badge = E('span', {
					'class': (hasValue ? (passed ? 'label success' : 'nm-env-missing') : 'label')
				}, hasValue ? ((passed ? '\u2714 ' : '\u2718 ') + (passed ? _('OK') : _('Missing'))) : _('Loading...'));
				envTable.appendChild(E('tr', { 'class': 'tr' }, [
					E('th', { 'class': 'th', 'scope': 'row' }, dep.label),
					E('td', { 'class': 'td' }, badge)
				]));
			});

			if (!Object.keys(envData).length)
				return;

			var missing = envDeps.filter(function(dep) {
				return !(envData[dep.key] === 1 || envData[dep.key] === '1');
			});
			if (missing.length) {
				var missingNames = missing.map(function(dep) { return dep.label; });
				envSummaryStatus.className = 'nm-env-status';
				envSummaryStatus.textContent = '\u26A0 ' + _('Missing') + ' (' + missing.length + ')';
				envSummaryStatus.title = missingNames.join(', ');
				envSummaryStatus.removeAttribute('hidden');
				while (envAlertHost.firstChild)
					envAlertHost.removeChild(envAlertHost.firstChild);
				envAlertHost.appendChild(E('div', { 'class': 'alert-message warning', 'role': 'status' }, [
					E('p', {}, [
						E('strong', {}, '\u26A0 ' + _('Missing') + ' (' + missing.length + ')'),
						': ' + missingNames.join(', ')
					])
				]));
				/* Surface failed checks immediately; the badge remains visible if
				 * the user collapses the disclosure again. */
				envSection.open = true;
			} else {
				while (envAlertHost.firstChild)
					envAlertHost.removeChild(envAlertHost.firstChild);
				envSummaryStatus.className = 'nm-env-status';
				envSummaryStatus.textContent = '';
				envSummaryStatus.removeAttribute('title');
				envSummaryStatus.hidden = true;
			}
		}

		function renderEnvError(error) {
			while (envAlertHost.firstChild)
				envAlertHost.removeChild(envAlertHost.firstChild);
			envTable.style.display = 'none';
			while (envErrorHost.firstChild)
				envErrorHost.removeChild(envErrorHost.firstChild);
			envErrorHost.appendChild(E('div', { 'class': 'alert-message warning' }, [
				E('p', {}, _('Error:') + ' ' + ((error && error.message) || String(error)))
			]));
			envSummaryStatus.className = 'nm-env-status';
			envSummaryStatus.textContent = '\u26A0 ' + _('Failed');
			envSummaryStatus.title = (error && error.message) || String(error);
			envSummaryStatus.removeAttribute('hidden');
			envSection.open = true;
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
		var envTable = E('table', { 'class': 'table nm-overview-detail-table' });
		var envAlertHost = E('div', { 'class': 'nm-env-notice' });
		var envErrorHost = E('div', {});
		var envSummaryStatus = E('span', {
			'class': 'nm-env-status',
			'data-nm-env-status': '1',
			'hidden': true
		});
		var envSection = E('details', { 'class': 'cbi-section nm-disclosure' }, [
			E('summary', {}, [
				_('Environment Detection'),
				' ',
				envSummaryStatus
			]),
			E('div', { 'class': 'nm-env-body' }, [
				envAlertHost,
				envTable,
				envErrorHost
			])
		]);
		renderEnvTable({});
		container.appendChild(envSection);

		/* Certificate Expiry Warning */
		var certHost = E('div', {});
		container.appendChild(certHost);
		window.setTimeout(function() {
			callCheckEnv().then(renderEnvTable).catch(renderEnvError);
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
