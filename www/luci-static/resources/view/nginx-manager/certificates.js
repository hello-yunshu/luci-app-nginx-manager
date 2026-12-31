'use strict';
// SPDX-License-Identifier: AGPL-3.0-only

'require view';
'require ui';
'require rpc';
'require nginx-manager/utils as utils';
'require nginx-manager/rpc-error as rpcError';
'require nginx-manager/onboarding as onboarding';

var DNS_API_INFO = {
	'dns_cf':  { name: 'Cloudflare',       keys: [
		{ key: 'CF_Token', desc: _('API Token from Cloudflare dashboard > My Profile > API Tokens') },
		{ key: 'CF_Account_ID', desc: _('Cloudflare Account ID (optional, needed for some tokens)'), optional: true },
		{ key: 'CF_Zone_ID', desc: _('Cloudflare Zone ID (optional, needed for some tokens)'), optional: true }
	] },
	'dns_dp':  { name: 'DNSPod / Tencent', keys: [
		{ key: 'DP_Id', desc: _('DNSPod API ID from console.dnspod.cn') },
		{ key: 'DP_Key', desc: _('DNSPod API Token from console.dnspod.cn') }
	] },
	'dns_ali': { name: 'Alibaba Cloud',    keys: [
		{ key: 'Ali_Key', desc: _('AccessKey ID from Alibaba Cloud RAM console') },
		{ key: 'Ali_Secret', desc: _('AccessKey Secret from Alibaba Cloud RAM console') }
	] },
	'dns_huaweicloud': { name: 'Huawei Cloud', keys: [
		{ key: 'HUAWEICLOUD_Username', desc: _('IAM username from Huawei Cloud console > My Credentials') },
		{ key: 'HUAWEICLOUD_Password', desc: _('Password for the IAM user') },
		{ key: 'HUAWEICLOUD_DomainName', desc: _('Account name from Huawei Cloud console > My Credentials') },
		{ key: 'HUAWEICLOUD_Region', desc: _('Region for Huawei Cloud DNS API (optional, default ap-southeast-1)'), optional: true }
	] },
	'dns_aws': { name: 'AWS Route53',      keys: [
		{ key: 'AWS_ACCESS_KEY_ID', desc: _('AWS IAM Access Key ID with Route53 permissions') },
		{ key: 'AWS_SECRET_ACCESS_KEY', desc: _('AWS IAM Secret Access Key') }
	] },
	'dns_gd':  { name: 'GoDaddy',          keys: [
		{ key: 'GD_Key', desc: _('API Key from developer.godaddy.com (Production key)') },
		{ key: 'GD_Secret', desc: _('API Secret from developer.godaddy.com') }
	] },
	'dns_namecheap': { name: 'Namecheap',  keys: [
		{ key: 'NAMECHEAP_USERNAME', desc: _('Namecheap account username') },
		{ key: 'NAMECHEAP_API_KEY', desc: _('API Key from Namecheap dashboard > Profile > Tools') },
		{ key: 'NAMECHEAP_SOURCEIP', desc: _('Whitelisted IP address for API access') }
	] }
};

var callListCerts = rpc.declare({
	object: 'nginx_manager',
	method: 'list_certs',
	expect: {}
});

var callDeleteCert = rpc.declare({
	object: 'nginx_manager',
	method: 'delete_cert',
	params: ['id'],
	expect: {}
});

var callIssueSelfSigned = rpc.declare({
	object: 'nginx_manager',
	method: 'issue_self_signed',
	params: ['id', 'name', 'domain'],
	expect: {}
});

var callAcmeIssue = rpc.declare({
	object: 'nginx_manager',
	method: 'acme_issue',
	params: ['id', 'domain', 'account_email', 'validation_method', 'dns_api', 'credentials', 'dns_wait', 'auto_renew'],
	expect: {}
});

var callAcmeUpdate = rpc.declare({
	object: 'nginx_manager',
	method: 'acme_update',
	params: ['id', 'domain', 'account_email', 'validation_method', 'dns_api', 'credentials', 'dns_wait', 'auto_renew'],
	expect: {}
});

var callAcmeRenew = rpc.declare({
	object: 'nginx_manager',
	method: 'acme_renew',
	params: ['id', 'disable_auto_renew'],
	expect: {}
});

var callAcmeStatus = rpc.declare({
	object: 'nginx_manager',
	method: 'acme_status',
	params: ['task_id'],
	expect: {}
});

var callAcmeCheckDns = rpc.declare({
	object: 'nginx_manager',
	method: 'acme_check_dns',
	params: ['dns_api', 'credentials', 'domain', 'id'],
	expect: {}
});

var callUploadCert = rpc.declare({
	object: 'nginx_manager',
	method: 'upload_cert',
	expect: {}
});

var ACME_POLL_INTERVAL = 3000;

var DNS_CHECK_BUTTON_LABEL = _('Checking DNS credentials...');

function modalActive(button) {
	return !!(button && document.body &&
		document.body.classList.contains('modal-overlay-active') &&
		document.body.contains(button));
}

function dnsProviderName(dnsApi) {
	var info = DNS_API_INFO[dnsApi];
	return info ? info.name : dnsApi;
}

function dnsCheckDetail(result) {
	var parts = [];
	if (result && result.provider_code)
		parts.push('provider_code: ' + result.provider_code);
	if (result && result.http_code && result.http_code !== '000')
		parts.push('HTTP ' + result.http_code);
	if (result && result.provider_message)
		parts.push(result.provider_message);
	return parts.join('\n');
}

function showDnsCheckError(result, dnsApi) {
	var provider = dnsProviderName(dnsApi);
	var code = (result && result.provider_code) || '';
	var providerMessage = (result && result.provider_message) || '';
	var title = _('DNS credential check failed');
	var message = '';
	if (code === 'invalid_domain') {
		title = _('Invalid domain');
		message = providerMessage;
	} else if (code === 'invalid_source_ip' || code === 'invalid_dns_api') {
		title = _('Invalid value');
		message = providerMessage;
	} else if (code === 'missing_credential' || code === 'missing_credentials')
		message = _('Missing required DNS credentials') + (providerMessage ? ': ' + providerMessage : '');
	else if (code === 'invalid_credentials_format')
		message = _('DNS credentials must use KEY=VALUE lines');
	else if (code === 'ip_not_whitelisted')
		message = _('The router public IP is not in the Namecheap API whitelist. Add it in Namecheap and try again.');
	else if (code === 'domain_not_found')
		message = _('The domain was not found in this DNS provider account') + (providerMessage ? ': ' + providerMessage : '');
	else if (code === 'sign_failed' || code === 'internal_error')
		message = providerMessage;
	else
		message = _('The DNS provider rejected the credentials') + (providerMessage ? ': ' + providerMessage : '');
	var children = [];
	if (message)
		children.push(E('p', {}, message));
	var detail = dnsCheckDetail(result);
	if (detail)
		children.push(utils.technicalDetails(detail));
	ui.addNotification((provider ? provider + ': ' : '') + title, E('div', {}, children), 'error');
}

function showDnsCheckNetworkWarning(result, dnsApi, onContinue) {
	var provider = dnsProviderName(dnsApi);
	var children = [
		E('p', {}, provider + ': ' + _('Could not verify DNS credentials now. The DNS provider API may be unreachable, rate limited, or temporarily unavailable. Try again later or continue to save without verification.')),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', 'type': 'button', 'click': function() {
				utils.clearModalNotification();
			} }, _('Back to Edit')),
			E('button', { 'class': 'cbi-button cbi-button-apply', 'type': 'button', 'click': function() {
				utils.clearModalNotification();
				onContinue();
			} }, _('Continue Anyway'))
		])
	];
	var detail = dnsCheckDetail(result);
	if (detail)
		children.splice(1, 0, utils.technicalDetails(detail));
	ui.addNotification(null, E('div', {}, children), 'warning');
}

function certStatusLabel(status) {
	switch (status) {
		case 'valid': return _('Valid');
		case 'expiring': return _('Expiring Soon');
		case 'expired': return _('Expired');
		case 'missing': return _('File Missing');
		case 'acme_running': return _('Generating...');
		case 'acme_failed': return _('Failed');
		case 'unknown': return _('Unknown');
		default: return status || '-';
	}
}

function certStatusClass(status) {
	switch (status) {
		case 'valid': return 'label success';
		case 'expiring': return 'label warning';
		case 'expired': return 'label important';
		case 'missing': return 'label important';
		case 'acme_running': return 'label warning';
		case 'acme_failed': return 'label important';
		default: return 'label';
	}
}

function certStatusIcon(status) {
	switch (status) {
		case 'valid': return '\u2713';
		case 'expiring': return '\u26A0';
		case 'expired': return '\u2717';
		case 'missing': return '\u2717';
		case 'acme_running': return '\u21BB';
		case 'acme_failed': return '\u2717';
		default: return '\u25CF';
	}
}

function certStatusText(status) {
	return certStatusIcon(status) + ' ' + certStatusLabel(status);
}

function isAcmeTaskStatus(status) {
	return status === 'acme_running' || status === 'acme_failed';
}

function certTypeLabel(type) {
	switch (type) {
		case 'manual': return _('Manual');
		case 'self_signed': return _('Self-Signed Certificate');
		case 'acme': return _('Auto (ACME)');
		default: return type || '-';
	}
}

function acmeModeLabel(cert) {
	if (!cert || cert.type !== 'acme')
		return certTypeLabel(cert && cert.type);
	if (cert.validation_method === 'dns')
		return _('Auto (ACME DNS-01)');
	if (cert.validation_method === 'standalone')
		return _('Auto (ACME Standalone)');
	return _('Auto (ACME HTTP-01)');
}

function showAcmeTaskModal(cert) {
	var statusNode = E('span', { 'class': certStatusClass(cert.status) }, certStatusText(cert.status));
	var commandNode = E('pre', { 'class': 'nm-code-block nm-tech-pre' }, _('Loading...'));
	var detailNode = E('pre', { 'class': 'nm-code-block nm-tech-pre' }, '');
	var logNode = E('textarea', {
		'class': 'cbi-input-textarea nm-log-area is-loading',
		'rows': 20,
		'readonly': 'readonly'
	}, '');
	var modalOpen = true;

	function setLogText(text) {
		logNode.value = text;
	}

	function update(result) {
		var status = (result && result.status) || cert.acme_status || 'unknown';
		var displayStatus = status === 'running' ? 'acme_running'
			: status === 'failed' ? 'acme_failed'
			: status === 'success' ? 'valid'
			: status;
		statusNode.className = certStatusClass(displayStatus);
		statusNode.textContent = certStatusText(displayStatus);
		commandNode.textContent = (result && result.command) || '/etc/init.d/acme renew';

		var detail = (result && result.detail) || '';
		if (detail) {
			detailNode.textContent = detail;
		} else {
			detailNode.textContent = _('No output yet.');
		}

		var log = (result && result.log) || '';
		if (log && log.trim()) {
			logNode.className = 'cbi-input-textarea nm-log-area';
			setLogText(log);
			logNode.scrollTop = logNode.scrollHeight;
		} else {
			logNode.className = 'cbi-input-textarea nm-log-area is-empty';
			setLogText(_('No ACME log entries yet.'));
		}

		if (modalOpen && status === 'running')
			setTimeout(refresh, ACME_POLL_INTERVAL);
	}

	function refresh() {
		callAcmeStatus(cert.id).then(update).catch(function(err) {
			logNode.className = 'cbi-input-textarea nm-log-area is-error';
			setLogText(String(err));
		});
	}

	ui.showModal(_('ACME Task'), [
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Status')),
			E('div', { 'class': 'cbi-value-field' }, statusNode)
		]),
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Command')),
			E('div', { 'class': 'cbi-value-field' }, utils.codePanel(commandNode))
		]),
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Output')),
			E('div', { 'class': 'cbi-value-field' }, utils.codePanel(detailNode))
		]),
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Recent ACME Log')),
			E('div', { 'class': 'cbi-value-field' }, logNode)
		]),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', 'click': refresh }, _('Refresh')),
			E('button', {
				'class': 'btn',
				'click': function() {
					modalOpen = false;
					ui.hideModal();
					location.reload();
				}
			}, _('Close'))
		])
	]);

	refresh();
}

function showCertStatusModal(cert) {
	if (cert.type === 'acme' && isAcmeTaskStatus(cert.status)) {
		showAcmeTaskModal(cert);
		return;
	}

	var infoItems = [
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Certificate Name')),
			E('div', { 'class': 'cbi-value-field' }, cert.name || cert.id)
		]),
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Type')),
			E('div', { 'class': 'cbi-value-field' }, certTypeLabel(cert.type))
		])
	];

	if (cert.domain) {
		infoItems.push(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Domain')),
			E('div', { 'class': 'cbi-value-field' }, cert.domain)
		]));
	}

	infoItems.push(E('div', { 'class': 'cbi-value' }, [
		E('label', { 'class': 'cbi-value-title' }, _('Status')),
		E('div', { 'class': 'cbi-value-field' }, E('span', { 'class': certStatusClass(cert.status) }, certStatusText(cert.status)))
	]));

	if (cert.expiry_days) {
		var daysInt = parseInt(cert.expiry_days, 10);
		var expiryText;
		if (daysInt < 0) {
			expiryText = _('Expired %d days ago').replace('%d', Math.abs(daysInt));
		} else if (daysInt === 0) {
			expiryText = _('Expires today');
		} else {
			expiryText = _('Expires in %d days').replace('%d', daysInt);
		}
		infoItems.push(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Remaining')),
			E('div', { 'class': 'cbi-value-field' }, expiryText)
		]));
	}

	if (cert.expiry_date) {
		infoItems.push(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Expiry Date')),
			E('div', { 'class': 'cbi-value-field' }, cert.expiry_date)
		]));
	}

	var statusMsg = '';
	if (cert.status === 'valid') {
		statusMsg = _('Certificate is valid and active.');
	} else if (cert.status === 'expiring') {
		statusMsg = _('Certificate is expiring soon. Consider renewing it.');
	} else if (cert.status === 'expired') {
		statusMsg = _('Certificate has expired. Please renew or replace it.');
	} else if (cert.status === 'missing') {
		statusMsg = _('Certificate file is missing. The certificate may have been issued but the file link is broken. Try regenerating.');
	}

	if (statusMsg) {
		infoItems.push(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Details')),
			E('div', { 'class': 'cbi-value-field' }, statusMsg)
		]));
	}

	var buttons = [
		E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Close'))
	];

	if (cert.type === 'acme' && (cert.status === 'expired' || cert.status === 'expiring' || cert.status === 'missing')) {
		buttons.unshift(E('button', {
			'class': 'cbi-button cbi-button-apply',
			'click': function() {
				ui.hideModal();
				requestAcmeRenew(cert);
			}
		}, '\u21BB ' + _('Regenerate')));
	}

	infoItems.push(E('div', { 'class': 'right' }, buttons));

	ui.showModal(_('Certificate Status'), infoItems);
}

function requestAcmeRenew(cert) {
	var disableAutoRenew = cert.auto_renew === '1';

	function startRenew() {
		ui.showModal(_('Renewing...'), [E('p', {}, _('Please wait, ACME renewal may take a while...'))]);
		callAcmeRenew(cert.id, disableAutoRenew ? '1' : '0').then(function(result) {
			ui.hideModal();
			if (result && result.error) {
				utils.showErrorModal(_('Failed to renew ACME certificate'), rpcError.formatRpcError(result));
				return;
			}
			ui.addNotification(null, E('p', {}, _('ACME certificate requested')), 'info');
			setTimeout(function() { location.reload(); }, 500);
		}).catch(function(err) {
			ui.hideModal();
			utils.showErrorModal(_('Failed to renew ACME certificate'), (err && err.message) || String(err));
		});
	}

	if (!disableAutoRenew) {
		startRenew();
		return;
	}

	ui.showModal(_('Manual Renewal'), [
		E('p', {}, _('Manual renewal will disable automatic renewal. You can re-enable it via Edit.')),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
			E('button', {
				'class': 'cbi-button cbi-button-apply',
				'click': function() {
					ui.hideModal();
					startRenew();
				}
			}, _('Continue'))
		])
	]);
}

function showEditCertModal(cert) {
	var domainInput = E('input', { 'type': 'text', 'class': 'cbi-input-text' });
	domainInput.value = cert.domain || '';

	var accountEmailInput = E('input', {
		'type': 'email',
		'class': 'cbi-input-text',
		'placeholder': 'admin@your-domain.com'
	});
	accountEmailInput.value = cert.account_email || '';

	var autoRenewInput = E('input', { 'type': 'checkbox', 'class': 'cbi-input-checkbox' });
	autoRenewInput.checked = cert.auto_renew === '1';

	var methodSelect = E('select', {}, [
		E('option', { 'value': 'webroot' }, _('HTTP-01 Webroot')),
		E('option', { 'value': 'dns' }, _('DNS-01')),
		E('option', { 'value': 'standalone' }, _('HTTP-01 Standalone'))
	]);
	methodSelect.value = cert.validation_method || 'webroot';

	var dnsApiSelectOptions = [E('option', { 'value': '' }, _('-- Please choose --'))];
	var dnsApiKeys = Object.keys(DNS_API_INFO);
	for (var k = 0; k < dnsApiKeys.length; k++) {
		var apiId = dnsApiKeys[k];
		dnsApiSelectOptions.push(E('option', { 'value': apiId }, apiId + ' (' + DNS_API_INFO[apiId].name + ')'));
	}
	dnsApiSelectOptions.push(E('option', { 'value': '_custom' }, _('Custom...')));
	var dnsApiSelect = E('select', {}, dnsApiSelectOptions);
	if (cert.dns_api && DNS_API_INFO[cert.dns_api]) {
		dnsApiSelect.value = cert.dns_api;
	} else if (cert.dns_api) {
		dnsApiSelect.value = '_custom';
	}

	var dnsApiCustomInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'placeholder': 'dns_xx'
	});
	if (cert.dns_api && !DNS_API_INFO[cert.dns_api]) {
		dnsApiCustomInput.value = cert.dns_api;
	}

	var dnsCredsContainer = E('div', { 'class': 'nm-dns-credentials' });
	var dnsCredentialsInput = E('textarea', {
		'class': 'cbi-input-textarea nm-modal-textarea',
		'rows': 5,
		'placeholder': 'KEY=VALUE\nKEY2=VALUE2'
	});
	var dnsWaitInput = E('input', {
		'type': 'number',
		'class': 'cbi-input-text',
		'min': '0',
		'placeholder': '120'
	});
	dnsWaitInput.value = cert.dns_wait || '';

	var customRow = E('div', { 'class': 'cbi-value', 'id': 'edit-dns-api-custom-row' }, [
		E('label', { 'class': 'cbi-value-title' }, _('Custom DNS API Name')),
		E('div', { 'class': 'cbi-value-field' }, [
			dnsApiCustomInput,
			E('div', { 'class': 'cbi-value-description' }, _('acme.sh DNS API script name, e.g. dns_myapi'))
		])
	]);

	var credsRow = E('div', { 'class': 'cbi-value', 'id': 'edit-dns-creds-row' }, [
		E('label', { 'class': 'cbi-value-title' }, _('DNS Credentials')),
		E('div', { 'class': 'cbi-value-field' }, [
			E('div', { 'class': 'cbi-value-description' }, _('Leave empty to keep existing credentials.')),
			dnsCredsContainer,
			dnsCredentialsInput,
			E('div', { 'class': 'cbi-value-description', 'id': 'edit-dns-creds-desc' }, _('One credential per line in KEY=VALUE format'))
		])
	]);

	function updateDnsCredsFields() {
		var apiId = dnsApiSelect.value;
		var info = DNS_API_INFO[apiId];
		var isDns = methodSelect.value === 'dns';
		dnsCredsContainer.innerHTML = '';
		dnsCredentialsInput.style.display = 'none';

		if (!isDns) {
			customRow.style.display = 'none';
			credsRow.style.display = 'none';
			dnsApiCustomInput.style.display = 'none';
			return;
		}

		credsRow.style.display = apiId === '_custom' || !!DNS_API_INFO[apiId] ? '' : 'none';

		if (apiId === '_custom') {
			dnsApiCustomInput.style.display = '';
			customRow.style.display = '';
			dnsCredentialsInput.style.display = '';
			document.getElementById('edit-dns-creds-desc').style.display = '';
		} else if (info) {
			dnsApiCustomInput.style.display = 'none';
			customRow.style.display = 'none';
			document.getElementById('edit-dns-creds-desc').style.display = 'none';
			/* Parse existing credential keys from cert data */
			var existingKeys = {};
			if (cert && cert.credential_keys) {
				cert.credential_keys.split(',').forEach(function(k) { existingKeys[k.trim()] = true; });
			}
			for (var i = 0; i < info.keys.length; i++) {
				var keyInfo = info.keys[i];
				var hasExisting = !!existingKeys[keyInfo.key];
				var inputAttrs = {
					'type': 'password',
					'class': 'cbi-input-text',
					'data-cred-key': keyInfo.key,
					'placeholder': hasExisting ? '••••••••' : keyInfo.key + '=...',
					'autocomplete': 'new-password'
				};
				var row = E('div', { 'class': 'nm-dns-credential' }, [
					E('label', {}, keyInfo.key + (keyInfo.optional ? ' (' + _('Optional') + ')' : '') + (hasExisting ? ' (' + _('Configured') + ')' : '')),
					E('input', inputAttrs),
					keyInfo.desc ? E('div', { 'class': 'cbi-value-description' }, keyInfo.desc) : null
				]);
				dnsCredsContainer.appendChild(row);
			}
		} else {
			dnsApiCustomInput.style.display = 'none';
			customRow.style.display = 'none';
			document.getElementById('edit-dns-creds-desc').style.display = 'none';
		}
	}

	function updateMethodRows() {
		var isDns = methodSelect.value === 'dns';
		var dnsBasicRows = document.querySelectorAll('.edit-dns-row');
		for (var i = 0; i < dnsBasicRows.length; i++)
			dnsBasicRows[i].style.display = isDns ? '' : 'none';
		updateDnsCredsFields();
	}

	methodSelect.addEventListener('change', updateMethodRows);
	dnsApiSelect.addEventListener('change', updateDnsCredsFields);

	var reissueNote = E('div', { 'class': 'cbi-value-description' },
		_('Changing domain, validation method, or DNS provider requires re-issuing the certificate.'));

	function checkReissueNeeded() {
		var domainChanged = domainInput.value.trim() !== (cert.domain || '');
		var methodChanged = methodSelect.value !== (cert.validation_method || 'webroot');
		var newDnsApi = dnsApiSelect.value === '_custom' ? dnsApiCustomInput.value.trim() : dnsApiSelect.value;
		var dnsApiChanged = methodSelect.value === 'dns' && newDnsApi !== (cert.dns_api || '');
		reissueNote.style.display = (domainChanged || methodChanged || dnsApiChanged) ? '' : 'none';
	}

	domainInput.addEventListener('input', checkReissueNeeded);
	methodSelect.addEventListener('change', checkReissueNeeded);
	dnsApiSelect.addEventListener('change', checkReissueNeeded);
	dnsApiCustomInput.addEventListener('input', checkReissueNeeded);

	var editSaving = false;
	var editChecking = false;
	var editCheckSeq = 0;
	var editSaveBtn;
	var pendingEdit = null;

	function resetEditSaveBtn() {
		editSaving = false;
		editChecking = false;
		if (editSaveBtn) {
			editSaveBtn.disabled = false;
			editSaveBtn.textContent = _('Save');
		}
	}

	function proceedEditSave() {
		if (editSaving)
			return;
		editSaving = true;
		editChecking = false;
		editSaveBtn.disabled = true;
		editSaveBtn.textContent = _('Saving...');

		callAcmeUpdate(cert.id, pendingEdit.domain, pendingEdit.email, pendingEdit.method, pendingEdit.dnsApi, pendingEdit.credentials, pendingEdit.dnsWait, pendingEdit.autoRenew).then(function(result) {
			if (result && result.error) {
				resetEditSaveBtn();
				ui.addNotification(null, E('p', {}, _('Failed to update certificate') + ': ' + rpcError.formatRpcError(result)), 'error');
				return;
			}
			resetEditSaveBtn();

			if (result && result.needs_reissue === '1') {
				ui.hideModal();
				ui.showModal(_('Re-issue Required'), [
					E('p', {}, _('The changes you made require re-issuing the certificate. Would you like to re-issue now?')),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': function() {
							ui.hideModal();
							ui.addNotification(null, E('p', {}, _('Settings saved. Certificate will be re-issued on next renewal.')), 'info');
							setTimeout(function() { location.reload(); }, 500);
						} }, _('Later')),
						E('button', {
							'class': 'cbi-button cbi-button-apply',
							'click': function() {
								ui.hideModal();
								requestAcmeRenew(cert);
							}
						}, '\u21BB ' + _('Re-issue Now'))
					])
				]);
			} else {
				ui.hideModal();
				ui.addNotification(null, E('p', {}, _('Certificate settings updated')), 'info');
				setTimeout(function() { location.reload(); }, 500);
			}
		}).catch(function(err) {
			resetEditSaveBtn();
			ui.addNotification(null, E('p', {}, _('Failed to update certificate') + ': ' + ((err && err.message) || err)), 'error');
		});
	}

	function checkEditDnsCredentials() {
		if (editSaving || editChecking)
			return;
		editChecking = true;
		editSaveBtn.disabled = true;
		editSaveBtn.textContent = DNS_CHECK_BUTTON_LABEL;
		var seq = ++editCheckSeq;
		callAcmeCheckDns(pendingEdit.dnsApi, pendingEdit.credentials || '', pendingEdit.domain, cert.id).then(function(result) {
			if (seq !== editCheckSeq || !modalActive(editSaveBtn))
				return;
			if (!result || result.error) {
				resetEditSaveBtn();
				ui.addNotification(null, E('p', {}, _('Failed to update certificate') + ': ' + rpcError.formatRpcError(result)), 'error');
				return;
			}
			if (result.status === 'ok' || result.status === 'skipped') {
				proceedEditSave();
				return;
			}
			resetEditSaveBtn();
			if (result.status === 'network_error') {
				showDnsCheckNetworkWarning(result, pendingEdit.dnsApi, function() {
					if (seq === editCheckSeq && modalActive(editSaveBtn))
						proceedEditSave();
				});
				return;
			}
			showDnsCheckError(result, pendingEdit.dnsApi);
		}).catch(function(err) {
			if (seq !== editCheckSeq || !modalActive(editSaveBtn))
				return;
			resetEditSaveBtn();
			showDnsCheckNetworkWarning({ provider_message: (err && err.message) || String(err) }, pendingEdit.dnsApi, function() {
				if (seq === editCheckSeq && modalActive(editSaveBtn))
					proceedEditSave();
			});
		});
	}

	ui.showModal(_('Edit Certificate'), [
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Certificate Name')),
			E('div', { 'class': 'cbi-value-field' }, cert.name || cert.id)
		]),
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Domain')),
			E('div', { 'class': 'cbi-value-field' }, domainInput)
		]),
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('ACME Account Email')),
			E('div', { 'class': 'cbi-value-field' }, [
				accountEmailInput,
				E('div', { 'class': 'cbi-value-description' }, _('A real email address is required for ACME account registration.'))
			])
		]),
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('ACME Validation')),
			E('div', { 'class': 'cbi-value-field' }, methodSelect)
		]),
		E('div', { 'class': 'cbi-value edit-dns-row' }, [
			E('label', { 'class': 'cbi-value-title' }, _('DNS Provider')),
			E('div', { 'class': 'cbi-value-field' }, dnsApiSelect)
		]),
		customRow,
		credsRow,
		E('div', { 'class': 'cbi-value edit-dns-row' }, [
			E('label', { 'class': 'cbi-value-title' }, _('DNS Wait Seconds')),
			E('div', { 'class': 'cbi-value-field' }, [
				dnsWaitInput,
				E('div', { 'class': 'cbi-value-description' }, _('Seconds to wait for DNS propagation before validation.'))
			])
		]),
		E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Automatic Renewal')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('label', {}, [
					autoRenewInput,
					' ',
					_('Enable automatic renewal')
				])
			])
		]),
		reissueNote,
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', 'click': function() { editCheckSeq++; ui.hideModal(); } }, _('Cancel')),
			editSaveBtn = E('button', {
				'class': 'cbi-button cbi-button-apply',
				'click': function() {
					if (editSaving || editChecking)
						return;
					utils.clearModalNotification();
					var newDomain = domainInput.value.trim();
					var newEmail = accountEmailInput.value.trim();
					var newMethod = methodSelect.value;
					var newDnsApi, newCredentials, newDnsWait;

					if (newMethod === 'dns') {
						newDnsApi = dnsApiSelect.value === '_custom' ? dnsApiCustomInput.value.trim() : dnsApiSelect.value;
						var credInputs = dnsCredsContainer.querySelectorAll('input[data-cred-key]');
						if (credInputs.length > 0) {
							var lines = [];
							for (var ci = 0; ci < credInputs.length; ci++) {
								var cVal = credInputs[ci].value.trim();
								if (cVal) lines.push(credInputs[ci].getAttribute('data-cred-key') + '=' + cVal);
							}
							newCredentials = lines.join('\n');
						} else {
							newCredentials = dnsCredentialsInput.value.trim();
						}
					}
					newDnsWait = dnsWaitInput.value.trim();

					if (!newDomain) {
						ui.addNotification(null, E('p', {}, _('Domain is required')), 'error');
						return;
					}
					if (!newEmail) {
						ui.addNotification(null, E('p', {}, _('ACME account email is required')), 'error');
						return;
					}
					if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(newEmail) || /@(example\.(com|net|org)|localhost)$/i.test(newEmail)) {
						ui.addNotification(null, E('p', {}, _('Invalid ACME account email')), 'error');
						return;
					}
					if (newMethod === 'dns') {
						if (!newDnsApi) {
							ui.addNotification(null, E('p', {}, _('DNS API is required for DNS-01 validation')), 'error');
							return;
						}
					}

					pendingEdit = {
						domain: newDomain,
						email: newEmail,
						method: newMethod,
						dnsApi: newDnsApi,
						credentials: newCredentials,
						dnsWait: newDnsWait,
						autoRenew: autoRenewInput.checked ? '1' : '0'
					};
					if (newMethod === 'dns' && DNS_API_INFO[newDnsApi]) {
						checkEditDnsCredentials();
						return;
					}
					proceedEditSave();
				}
			}, _('Save'))
		])
	]);
	updateMethodRows();
	checkReissueNeeded();
}

return view.extend({
	load: function() {
		return Promise.all([
			callListCerts().catch(function(err) {
				console.error('nginx-manager: certificates load failed', err);
				return { _loadError: err };
			}),
			onboarding.readState()
		]);
	},

	render: function(data) {
		var certData = (data && data[0]) || {};
		var guideState = (data && data[1]) || {};
		var seenGuides = onboarding.parseSeen(guideState);
		var replayGuide = !!guideState.replay;
		var certs = (certData && certData.certs) || [];

		var container = E('div', { 'class': 'cbi-map' });

		utils.loadSharedCSS();

		if (certData && certData._loadError) {
			container.appendChild(E('h2', { 'name': 'content' }, _('Certificates')));
			container.appendChild(utils.errorPanel(_('Unable to load certificates'), _('Retry the page; if it keeps failing, check the service log.'), certData._loadError));
			return utils.appendFooter(container, utils.FOOTER_OPTIONS);
		}

		container.appendChild(E('h2', { 'name': 'content' }, _('Certificates')));

		if (!onboarding.isSeen(seenGuides, onboarding.CERTIFICATES_GUIDE_ID) &&
			(replayGuide || !onboarding.isSeen(seenGuides, onboarding.BASIC_GUIDE_ID))) {
			var certGuideActions = [
				E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/services/nginx-manager/overview') }, [ _('Back to overview') ])
			];
			if (certs.length > 0)
				certGuideActions.push(E('a', { 'class': 'btn cbi-button cbi-button-action', 'href': L.url('admin/services/nginx-manager/sites') }, [ _('Open Sites') ]));
			var certGuideBody = [
				E('div', { 'class': 'nm-guide-head' }, [
					E('h3', {}, [ _('HTTPS is optional') ]),
					onboarding.createDismissButton(seenGuides, {
						guideId: onboarding.CERTIFICATES_GUIDE_ID,
						preserveReplay: true,
						replay: replayGuide
					})
				]),
				E('p', { 'class': 'nm-guide-intro' }, [ _('Plain HTTP sites can work without a certificate. Add a certificate when you want HTTPS or need a secure login page.') ]),
				E('ol', { 'class': 'nm-guide-list' }, [
					E('li', {}, _('Click Add Certificate below and choose a type: Manual (upload existing files), Self-Signed (testing only), or Auto (ACME) for Let\'s Encrypt.')),
					E('li', {}, _('Enter the domain. For Auto (ACME), choose HTTP-01 or DNS-01 validation and fill in the requested fields.')),
					E('li', {}, _('After the certificate is ready, open Sites, edit the site, select the certificate under SSL, and save.'))
				])
			];
			if (certs.length > 0)
				certGuideBody.push(E('p', { 'class': 'cbi-value-description' }, _('You already have certificates. Open Sites to bind one to a site.')));
			certGuideBody.push(E('div', { 'class': 'ys-actions' }, certGuideActions));
			container.appendChild(E('div', { 'class': 'cbi-section nm-guide', 'data-nm-guide': 'certificates' }, certGuideBody));
		}

		var headerSection = E('div', { 'class': 'cbi-section' });

		headerSection.appendChild(E('button', {
			'class': 'cbi-button cbi-button-apply',
			'click': function() {
				var certNameInput = E('input', { 'type': 'text', 'id': 'new-cert-name', 'class': 'cbi-input-text' });
				var certNameDesc = E('div', { 'class': 'cbi-value-description' }, utils.NAME_TIP + ' ' + _('e.g. my-cert'));
				utils.validateNameInput(certNameInput, certNameDesc);
				var certTypeSelect = E('select', { 'id': 'new-cert-type' }, [
					E('option', { 'value': 'manual' }, _('Manual')),
					E('option', { 'value': 'self_signed' }, _('Self-Signed Certificate')),
					E('option', { 'value': 'acme' }, _('Auto (ACME)'))
				]);
				var certDomainInput = E('input', { 'type': 'text', 'id': 'new-cert-domain', 'class': 'cbi-input-text' });
				var acmeAccountEmailInput = E('input', {
					'type': 'email',
					'id': 'new-acme-account-email',
					'class': 'cbi-input-text',
					'placeholder': 'admin@your-domain.com'
				});
				var acmeAutoRenewInput = E('input', {
					'type': 'checkbox',
					'id': 'new-acme-auto-renew',
					'class': 'cbi-input-checkbox'
				});
				acmeAutoRenewInput.checked = true;
				var acmeMethodSelect = E('select', { 'id': 'new-acme-method' }, [
					E('option', { 'value': 'webroot' }, _('HTTP-01 Webroot')),
					E('option', { 'value': 'dns' }, _('DNS-01')),
					E('option', { 'value': 'standalone' }, _('HTTP-01 Standalone'))
				]);
				var dnsApiSelectOptions = [E('option', { 'value': '' }, _('-- Please choose --'))];
				var dnsApiKeys = Object.keys(DNS_API_INFO);
				for (var k = 0; k < dnsApiKeys.length; k++) {
					var apiId = dnsApiKeys[k];
					dnsApiSelectOptions.push(E('option', { 'value': apiId }, apiId + ' (' + DNS_API_INFO[apiId].name + ')'));
				}
				dnsApiSelectOptions.push(E('option', { 'value': '_custom' }, _('Custom...')));
				var dnsApiSelect = E('select', { 'id': 'new-acme-dns-api' }, dnsApiSelectOptions);
				var dnsApiCustomInput = E('input', {
					'type': 'text',
					'id': 'new-acme-dns-api-custom',
					'class': 'cbi-input-text',
					'placeholder': 'dns_xx'
				});
				var dnsCredsContainer = E('div', { 'id': 'new-acme-dns-creds-container', 'class': 'nm-dns-credentials' });
				var dnsCredentialsInput = E('textarea', {
					'id': 'new-acme-dns-credentials',
					'class': 'cbi-input-textarea nm-modal-textarea',
					'rows': 5,
					'placeholder': 'KEY=VALUE\nKEY2=VALUE2'
				});
				var dnsWaitInput = E('input', {
					'type': 'number',
					'id': 'new-acme-dns-wait',
					'class': 'cbi-input-text',
					'min': '0',
					'placeholder': '120'
				});

				function updateDnsCredsFields() {
					var apiId = dnsApiSelect.value;
					var info = DNS_API_INFO[apiId];
					var customRow = document.getElementById('cert-dns-api-custom-row');
					var credsRow = document.getElementById('cert-dns-creds-row');
					var credsDesc = document.getElementById('cert-dns-creds-desc');
					var isDns = certTypeSelect.value === 'acme' && acmeMethodSelect.value === 'dns';
					dnsCredsContainer.innerHTML = '';
					dnsCredentialsInput.style.display = 'none';

					if (!isDns) {
						if (customRow) customRow.style.display = 'none';
						if (credsRow) credsRow.style.display = 'none';
						dnsApiCustomInput.style.display = 'none';
						return;
					}

					if (credsRow) credsRow.style.display = apiId === '_custom' || !!info ? '' : 'none';

					if (apiId === '_custom') {
						dnsApiCustomInput.style.display = '';
						if (customRow) customRow.style.display = '';
						dnsCredentialsInput.style.display = '';
						if (credsDesc) credsDesc.style.display = '';
					} else if (info) {
						dnsApiCustomInput.style.display = 'none';
						if (customRow) customRow.style.display = 'none';
						if (credsDesc) credsDesc.style.display = 'none';
						for (var i = 0; i < info.keys.length; i++) {
							var keyInfo = info.keys[i];
							var keyName = keyInfo.key;
							var row = E('div', { 'class': 'nm-dns-credential' }, [
								E('label', {}, keyName + (keyInfo.optional ? ' (' + _('Optional') + ')' : '')),
								E('input', { 'type': 'password', 'class': 'cbi-input-text', 'data-cred-key': keyName, 'placeholder': keyName + '=...', 'autocomplete': 'new-password' }),
								keyInfo.desc ? E('div', { 'class': 'cbi-value-description' }, keyInfo.desc) : null
							]);
							dnsCredsContainer.appendChild(row);
						}
					} else {
						dnsApiCustomInput.style.display = 'none';
						if (customRow) customRow.style.display = 'none';
						if (credsDesc) credsDesc.style.display = 'none';
					}
				}

				function updateAcmeRows() {
					var domainRow = document.getElementById('cert-domain-row');
					var acmeEmailRow = document.getElementById('cert-acme-email-row');
					var acmeAutoRenewRow = document.getElementById('cert-acme-auto-renew-row');
					var acmeMethodRow = document.getElementById('cert-acme-method-row');
					var isAcme = certTypeSelect.value === 'acme';
					var isDns = isAcme && acmeMethodSelect.value === 'dns';

					if (domainRow) domainRow.style.display = certTypeSelect.value === 'manual' ? 'none' : '';
					if (acmeEmailRow) acmeEmailRow.style.display = isAcme ? '' : 'none';
					if (acmeAutoRenewRow) acmeAutoRenewRow.style.display = isAcme ? '' : 'none';
					if (acmeMethodRow) acmeMethodRow.style.display = isAcme ? '' : 'none';

					// Toggle basic DNS rows (provider select + wait)
					var dnsBasicRows = document.querySelectorAll('.cert-dns-row');
					for (var i = 0; i < dnsBasicRows.length; i++)
						dnsBasicRows[i].style.display = isDns ? '' : 'none';

					// Update credential fields (also handles custom-row and creds-row visibility)
					updateDnsCredsFields();
				}

				certTypeSelect.addEventListener('change', updateAcmeRows);
				acmeMethodSelect.addEventListener('change', updateAcmeRows);
				dnsApiSelect.addEventListener('change', updateDnsCredsFields);

				var createChecking = false;
				var createCheckSeq = 0;
				var createBtn = null;
				function resetCreateBtn() {
					createChecking = false;
					if (createBtn) {
						createBtn.disabled = false;
						createBtn.textContent = '\u271A ' + _('Create');
					}
				}
				ui.showModal(_('Add Certificate'), [
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Certificate Name')),
						E('div', { 'class': 'cbi-value-field' }, [certNameInput, certNameDesc])
					]),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Type')),
						E('div', { 'class': 'cbi-value-field' }, certTypeSelect)
					]),
					E('div', { 'class': 'cbi-value', 'id': 'cert-domain-row' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Domain')),
						E('div', { 'class': 'cbi-value-field' }, certDomainInput)
					]),
					E('div', { 'class': 'cbi-value', 'id': 'cert-acme-email-row' }, [
						E('label', { 'class': 'cbi-value-title' }, _('ACME Account Email')),
						E('div', { 'class': 'cbi-value-field' }, [
							acmeAccountEmailInput,
							E('div', { 'class': 'cbi-value-description' }, _('A real email address is required for ACME account registration.'))
						])
					]),
					E('div', { 'class': 'cbi-value', 'id': 'cert-acme-auto-renew-row' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Automatic Renewal')),
						E('div', { 'class': 'cbi-value-field' }, [
							E('label', {}, [
								acmeAutoRenewInput,
								' ',
								_('Enable automatic renewal')
							])
						])
					]),
					E('div', { 'class': 'cbi-value', 'id': 'cert-acme-method-row' }, [
						E('label', { 'class': 'cbi-value-title' }, _('ACME Validation')),
						E('div', { 'class': 'cbi-value-field' }, acmeMethodSelect)
					]),
					E('div', { 'class': 'cbi-value cert-dns-row' }, [
						E('label', { 'class': 'cbi-value-title' }, _('DNS Provider')),
						E('div', { 'class': 'cbi-value-field' }, dnsApiSelect)
					]),
					E('div', { 'class': 'cbi-value', 'id': 'cert-dns-api-custom-row' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Custom DNS API Name')),
						E('div', { 'class': 'cbi-value-field' }, [
							dnsApiCustomInput,
							E('div', { 'class': 'cbi-value-description' }, _('acme.sh DNS API script name, e.g. dns_myapi'))
						])
					]),
					E('div', { 'class': 'cbi-value', 'id': 'cert-dns-creds-row' }, [
						E('label', { 'class': 'cbi-value-title' }, _('DNS Credentials')),
						E('div', { 'class': 'cbi-value-field' }, [
							dnsCredsContainer,
							dnsCredentialsInput,
							E('div', { 'class': 'cbi-value-description', 'id': 'cert-dns-creds-desc' }, _('One credential per line in KEY=VALUE format'))
						])
					]),
					E('div', { 'class': 'cbi-value cert-dns-row' }, [
						E('label', { 'class': 'cbi-value-title' }, _('DNS Wait Seconds')),
						E('div', { 'class': 'cbi-value-field' }, [
							dnsWaitInput,
							E('div', { 'class': 'cbi-value-description' }, _('Seconds to wait for DNS propagation before validation.'))
						])
					]),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': function() { createCheckSeq++; ui.hideModal(); } }, _('Cancel')),
						createBtn = E('button', {
							'class': 'cbi-button cbi-button-apply',
							'click': function() {
								if (createChecking)
									return;
								utils.clearModalNotification();
								var certName = certNameInput.value.trim();
								var certType = certTypeSelect.value;
								var certDomain = certDomainInput.value.trim();
								var acmeAccountEmail = acmeAccountEmailInput.value.trim();
								var acmeAutoRenew = acmeAutoRenewInput.checked ? '1' : '0';
								var acmeMethod = acmeMethodSelect.value;
								var dnsApi, dnsCredentials, dnsWait;

								// Resolve DNS API name
								if (acmeMethod === 'dns') {
									if (dnsApiSelect.value === '_custom') {
										dnsApi = dnsApiCustomInput.value.trim();
									} else {
										dnsApi = dnsApiSelect.value;
									}
									// Build credentials from dynamic fields or textarea
									var credInputs = dnsCredsContainer.querySelectorAll('input[data-cred-key]');
									if (credInputs.length > 0) {
										var lines = [];
										for (var ci = 0; ci < credInputs.length; ci++) {
											var cVal = credInputs[ci].value.trim();
											if (cVal) lines.push(credInputs[ci].getAttribute('data-cred-key') + '=' + cVal);
										}
										dnsCredentials = lines.join('\n');
									} else {
										dnsCredentials = dnsCredentialsInput.value.trim();
									}
								}
								dnsWait = dnsWaitInput.value.trim();

								if (!certName) {
									ui.addNotification(null, E('p', {}, _('Certificate name is required')), 'error');
									return;
								}
								if (!utils.NAME_PATTERN.test(certName)) {
									ui.addNotification(null, E('p', {}, _('Invalid certificate name')), 'error');
									return;
								}
								if (certType === 'self_signed' && !certDomain) {
									ui.addNotification(null, E('p', {}, _('Domain is required for self-signed certificates')), 'error');
									return;
								}
								if (certType === 'acme') {
									if (!certDomain) {
										ui.addNotification(null, E('p', {}, _('Domain is required for ACME certificates')), 'error');
										return;
									}
									if (!acmeAccountEmail) {
										ui.addNotification(null, E('p', {}, _('ACME account email is required')), 'error');
										return;
									}
									if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(acmeAccountEmail) || /@(example\.(com|net|org)|localhost)$/i.test(acmeAccountEmail)) {
										ui.addNotification(null, E('p', {}, _('Invalid ACME account email')), 'error');
										return;
									}
									if ((acmeMethod === 'webroot' || acmeMethod === 'standalone') && certDomain.includes('*')) {
										ui.addNotification(null, E('p', {}, _('Wildcard domains are not supported for ACME certificates')), 'error');
										return;
									}
									if (acmeMethod === 'dns') {
										if (!dnsApi) {
											ui.addNotification(null, E('p', {}, _('DNS API is required for DNS-01 validation')), 'error');
											return;
										}
										if (!dnsCredentials) {
											ui.addNotification(null, E('p', {}, _('DNS credentials are required for DNS-01 validation')), 'error');
											return;
										}
									}
								}

				function submitAcmeCreate(certName, certDomain, acmeAccountEmail, acmeMethod, dnsApi, dnsCredentials, dnsWait, acmeAutoRenew) {
					createChecking = false;
					ui.hideModal();
					ui.showModal(_('Requesting...'), [E('p', {}, _('Please wait, ACME certificate issuance may take a while...'))]);
					callAcmeIssue(certName, certDomain, acmeAccountEmail, acmeMethod, dnsApi, dnsCredentials, dnsWait, acmeAutoRenew).then(function(result) {
						ui.hideModal();
						if (result && result.error) {
							utils.showErrorModal(_('Failed to issue ACME certificate'), rpcError.formatRpcError(result));
							return;
						}
						ui.addNotification(null, E('p', {}, _('ACME certificate requested')), 'info');
						setTimeout(function() { location.reload(); }, 500);
					}).catch(function(err) {
						ui.hideModal();
						utils.showErrorModal(_('Failed to issue ACME certificate'), (err && err.message) || String(err));
					});
				}

								if (certType === 'self_signed') {
									ui.hideModal();
									ui.showModal(_('Generating...'), [E('p', {}, _('Please wait...'))]);
									callIssueSelfSigned(certName, certName, certDomain).then(function(result) {
										ui.hideModal();
										if (result && result.error) {
											utils.showErrorModal(_('Failed to generate self-signed certificate'), rpcError.formatRpcError(result));
										} else {
											ui.addNotification(null, E('p', {}, _('Self-signed certificate generated')), 'info');
											setTimeout(function() { location.reload(); }, 500);
										}
									}).catch(function(err) {
										ui.hideModal();
										utils.showErrorModal(_('Failed to generate self-signed certificate'), (err && err.message) || String(err));
									});
								} else if (certType === 'acme') {
									if (acmeMethod === 'dns' && DNS_API_INFO[dnsApi]) {
										createChecking = true;
										createBtn.disabled = true;
										createBtn.textContent = DNS_CHECK_BUTTON_LABEL;
										var createSeq = ++createCheckSeq;
										callAcmeCheckDns(dnsApi, dnsCredentials, certDomain, '').then(function(result) {
											if (createSeq !== createCheckSeq || !modalActive(createBtn))
												return;
											if (!result || result.error) {
												resetCreateBtn();
												ui.addNotification(null, E('p', {}, _('Failed to issue ACME certificate') + ': ' + rpcError.formatRpcError(result)), 'error');
												return;
											}
											if (result.status === 'ok' || result.status === 'skipped') {
												submitAcmeCreate(certName, certDomain, acmeAccountEmail, acmeMethod, dnsApi, dnsCredentials, dnsWait, acmeAutoRenew);
												return;
											}
											resetCreateBtn();
											if (result.status === 'network_error') {
												showDnsCheckNetworkWarning(result, dnsApi, function() {
													if (createSeq === createCheckSeq && modalActive(createBtn))
														submitAcmeCreate(certName, certDomain, acmeAccountEmail, acmeMethod, dnsApi, dnsCredentials, dnsWait, acmeAutoRenew);
												});
												return;
											}
											showDnsCheckError(result, dnsApi);
										}).catch(function(err) {
											if (createSeq !== createCheckSeq || !modalActive(createBtn))
												return;
											resetCreateBtn();
											showDnsCheckNetworkWarning({ provider_message: (err && err.message) || String(err) }, dnsApi, function() {
												if (createSeq === createCheckSeq && modalActive(createBtn))
													submitAcmeCreate(certName, certDomain, acmeAccountEmail, acmeMethod, dnsApi, dnsCredentials, dnsWait, acmeAutoRenew);
											});
										});
										return;
									}
									submitAcmeCreate(certName, certDomain, acmeAccountEmail, acmeMethod, dnsApi, dnsCredentials, dnsWait, acmeAutoRenew);
								} else {
									ui.hideModal();
									var certPemInput = E('textarea', { 'id': 'cert-pem', 'class': 'cbi-input-textarea nm-modal-textarea', 'rows': 10 });
									var keyPemInput = E('textarea', { 'id': 'key-pem', 'class': 'cbi-input-textarea nm-modal-textarea', 'rows': 10 });
									var uploading = false;
									var uploadBtn = E('button', {
										'class': 'cbi-button cbi-button-apply',
										'click': function() {
											if (uploading)
												return;
											utils.clearModalNotification();
											var certPem = certPemInput.value;
											var keyPem = keyPemInput.value;
											if (!certPem || !keyPem) {
												ui.addNotification(null, E('p', {}, _('Both certificate and key are required')), 'error');
												return;
											}
											uploading = true;
											uploadBtn.disabled = true;
											callUploadCert({ id: certName, name: certName, cert_content: certPem, key_content: keyPem, domain: certDomain }).then(function(result) {
												if (result && result.error) {
													uploading = false;
													uploadBtn.disabled = false;
													ui.addNotification(null, E('p', {}, rpcError.formatRpcError(result)), 'error');
													return;
												}
												uploading = false;
												uploadBtn.disabled = false;
												ui.hideModal();
												ui.addNotification(null, E('p', {}, _('Certificate uploaded')), 'info');
												setTimeout(function() { location.reload(); }, 500);
											}).catch(function(err) {
												uploading = false;
												uploadBtn.disabled = false;
												ui.addNotification(null, E('p', {}, _('Failed to upload certificate') + ': ' + ((err && err.message) || err)), 'error');
											});
										}
									}, '\u271A ' + _('Upload'));
									ui.showModal(_('Upload Certificate'), [
										E('div', { 'class': 'cbi-value' }, [
											E('label', { 'class': 'cbi-value-title' }, _('Certificate (PEM)')),
											E('div', { 'class': 'cbi-value-field' }, certPemInput)
										]),
										E('div', { 'class': 'cbi-value' }, [
											E('label', { 'class': 'cbi-value-title' }, _('Private Key (PEM)')),
											E('div', { 'class': 'cbi-value-field' }, keyPemInput)
										]),
										E('div', { 'class': 'right' }, [
											E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
											uploadBtn
										])
									]);
								}
							}
						}, '\u271A ' + _('Create'))
					])
				]);
				updateAcmeRows();
			}
		}, '\u271A ' + _('Add Certificate')));

		container.appendChild(headerSection);

		if (certs.length === 0) {
			container.appendChild(E('div', { 'class': 'cbi-section' }, [
				E('p', {},
					_('No certificates configured.'))
			]));
			return utils.appendFooter(container, utils.FOOTER_OPTIONS);
		}

		var table = E('table', { 'class': 'table' });
		var thead = E('thead');
		var headerRow = E('tr', { 'class': 'tr cbi-section-table-titles' });
		[_('Name'), _('Type'), _('Domain'), _('Status'), _('Actions')].forEach(function(title) {
			headerRow.appendChild(E('th', { 'class': 'th' }, title));
		});
		thead.appendChild(headerRow);
		table.appendChild(thead);

		certs.forEach(function(cert) {
			var row = E('tr', { 'class': 'tr' });

			row.appendChild(E('td', { 'class': 'td', 'data-title': _('Name') }, cert.name || '-'));
			row.appendChild(E('td', { 'class': 'td', 'data-title': _('Type') }, acmeModeLabel(cert)));

			var domainCell = E('td', { 'class': 'td', 'data-title': _('Domain') });
			domainCell.textContent = cert.domain || '-';
			row.appendChild(domainCell);

			var statusCell = E('td', { 'class': 'td', 'data-title': _('Status') });
			statusCell.appendChild(E('span', {
				'class': certStatusClass(cert.status),
				'data-clickable': 'true',
				'click': function() { showCertStatusModal(cert); }
			}, certStatusText(cert.status)));
			row.appendChild(statusCell);

			var actionsCell = E('td', { 'class': 'td nm-actions-cell', 'data-title': _('Actions') });
			var actions = E('div', { 'class': 'nm-actions' });

			if (cert.type === 'acme') {
				actions.appendChild(E('button', {
					'class': 'cbi-button',
					'click': function() { showEditCertModal(cert); }
				}, _('Edit')));

				actions.appendChild(E('button', {
					'class': 'cbi-button cbi-button-apply',
					'click': function() { requestAcmeRenew(cert); }
				}, '\u21BB ' + (cert.status === 'acme_failed' || cert.status === 'missing' ? _('Regenerate') : _('Renew'))));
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
							callDeleteCert(cert.id).then(function(result) {
								if (result && result.error) {
									deleting = false;
									deleteBtn.disabled = false;
									ui.addNotification(null, E('p', {}, rpcError.formatRpcError(result)), 'error');
									return;
								}
								ui.hideModal();
								ui.addNotification(null, E('p', {}, _('Certificate deleted')), 'info');
								setTimeout(function() { location.reload(); }, 500);
							}).catch(function(err) {
								deleting = false;
								deleteBtn.disabled = false;
								ui.addNotification(null, E('p', {}, _('Failed to delete certificate') + ': ' + ((err && err.message) || err)), 'error');
							});
						}
					}, '\u2718 ' + _('Delete'));
					ui.showModal(_('Confirm Delete'), [
						E('p', {}, _('Are you sure you want to delete this certificate?')),
						E('div', { 'class': 'right' }, [
							E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
							deleteBtn
						])
					]);
				}
			}, '\u2718 ' + _('Delete')));

			actionsCell.appendChild(actions);
			row.appendChild(actionsCell);
			table.appendChild(row);
		});

		container.appendChild(E('div', { 'class': 'cbi-section' }, [
			utils.makeScrollableTable(table)
		]));

		utils.updateResponsiveTableSizing();
		return utils.appendFooter(container, utils.FOOTER_OPTIONS);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
