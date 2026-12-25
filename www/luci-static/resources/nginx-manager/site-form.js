'use strict';
// SPDX-License-Identifier: AGPL-3.0-only

'require ui';
'require rpc';
'require baseclass';
'require nginx-manager/utils as utils';
'require nginx-manager/rpc-error as rpcError';

var callGetSite = rpc.declare({
	object: 'nginx_manager',
	method: 'get_site',
	params: ['id'],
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

var callListCerts = rpc.declare({
	object: 'nginx_manager',
	method: 'list_certs',
	expect: {}
});

var callRenderSite = rpc.declare({
	object: 'nginx_manager',
	method: 'render_site',
	params: ['id'],
	expect: {}
});

var callSaveFile = rpc.declare({
	object: 'nginx_manager',
	method: 'save_file',
	params: ['path', 'content'],
	expect: {}
});

var callGetFileReadonly = rpc.declare({
	object: 'nginx_manager',
	method: 'get_file_readonly',
	params: ['path'],
	expect: {}
});

function loadSite(siteId) {
	var promises = [callListCerts()];
	if (siteId)
		promises.push(callGetSite(siteId));
	else
		promises.push(Promise.resolve(null));

	return Promise.all(promises.map(function(p) {
		return p.catch(function(err) {
			console.error('nginx-manager: site-edit load failed', err);
			return { _loadError: err };
		});
	})).then(function(data) {
		return {
			certs: (data[0] && data[0].certs) || [],
			certError: (data[0] && data[0]._loadError) || null,
			site: data[1] || null
		};
	});
}

function renderSiteForm(siteId, site, certs, options) {
options = options || {};
var inModal = !!options.inModal;
siteId = siteId || '';
site = site || null;
var isNew = !site || !!site.error;

var page = E('div', { 'class': 'cbi-map' + (inModal ? ' nm-site-modal-form' : '') });

utils.loadSharedCSS();

if (options.loadError || (site && site._loadError)) {
	if (!inModal)
		page.appendChild(E('h2', { 'name': 'content' }, _('Edit Site')));
	page.appendChild(utils.errorPanel(_('Unable to load site'), _('Retry the page; if it keeps failing, check the service log.'), options.loadError || site._loadError));
	return page;
}

if (!inModal)
	page.appendChild(E('h2', { 'name': 'content' }, isNew ? _('Add Site') : _('Edit Site')));

	/* ---- helpers ---- */

	function makeField(id, label, inputEl, desc) {
		var row = E('div', { 'class': 'cbi-value' });
		row.appendChild(E('label', { 'class': 'cbi-value-title', 'for': id }, label));
		var field = E('div', { 'class': 'cbi-value-field' });
		inputEl.id = id;
		field.appendChild(inputEl);
		if (desc)
			field.appendChild(E('div', { 'class': 'cbi-value-description' }, desc));
		row.appendChild(field);
		return row;
	}

	function makeFlag(id, label, checked, desc) {
		var row = E('div', { 'class': 'cbi-value' });
		row.appendChild(E('label', { 'class': 'cbi-value-title', 'for': id }, label));
		var field = E('div', { 'class': 'cbi-value-field' });
		var cb = E('input', { 'type': 'checkbox', 'id': id, 'class': 'cbi-input-checkbox' });
		if (checked) cb.checked = true;
		field.appendChild(cb);
		if (desc)
			field.appendChild(E('div', { 'class': 'cbi-value-description' }, desc));
		row.appendChild(field);
		return row;
	}

	/* ---- conditional sections ---- */
	var sslSection, proxySection, staticSection, redirectSection, customSection;

	/* references for visibility updates */
	var proxyTypeSelect, proxyPassInput, websocketRow, grpcPassthroughRow, grpcPassthroughFields;
	var proxyHostRow, proxyXffRow, proxyXfpRow, proxyXriRow;
	var proxyHeadersTabLink, customHeadersField, customHeadersInput, customHeadersDesc;

	function updateVisibility() {
		var mode = modeSelect.value;
		sslSection.style.display      = (mode === 'reverse_proxy' || mode === 'static') ? '' : 'none';
		proxySection.style.display    = mode === 'reverse_proxy' ? '' : 'none';
		staticSection.style.display   = mode === 'static'        ? '' : 'none';
		redirectSection.style.display = mode === 'redirect'      ? '' : 'none';
		customSection.style.display   = mode === 'custom'        ? '' : 'none';

		/* proxy-type specific: update proxy_pass placeholder and sub-sections */
		if (mode === 'reverse_proxy' && proxyTypeSelect) {
			var ptype = proxyTypeSelect.value;
			var isGrpc = (ptype === 'grpc');
			if (isGrpc) {
				proxyPassInput.placeholder = 'grpc://127.0.0.1:9000';
				websocketRow.style.display = 'none';
				grpcPassthroughRow.style.display = 'none';
				grpcPassthroughFields.style.display = 'none';
			} else {
				proxyPassInput.placeholder = 'http://127.0.0.1:3000';
				websocketRow.style.display = '';
				grpcPassthroughRow.style.display = '';
				/* gRPC passthrough fields visibility depends on checkbox */
				var grpcPassthroughCb = document.getElementById('opt-grpc_passthrough');
				grpcPassthroughFields.style.display = (grpcPassthroughCb && grpcPassthroughCb.checked) ? '' : 'none';
			}

			/* gRPC: hide XFF/XFP (not applicable), update headers title & custom placeholder */
			if (proxyXffRow) proxyXffRow.style.display = isGrpc ? 'none' : '';
			if (proxyXfpRow) proxyXfpRow.style.display = isGrpc ? 'none' : '';
			if (proxyHeadersTabLink) proxyHeadersTabLink.textContent = isGrpc ? _('gRPC Headers') : _('Common Proxy Headers');
			if (customHeadersInput) customHeadersInput.placeholder = isGrpc
				? 'grpc_set_header X-Custom-Header "value";\ngrpc_set_header Authorization $http_authorization;'
				: 'proxy_set_header Accept-Encoding "";\nsub_filter_once on;';
			if (customHeadersDesc) customHeadersDesc.textContent = isGrpc
				? _('Persistent directives added inside the main gRPC location. Use grpc_set_header for headers.')
				: _('Persistent directives added inside location /. Supports proxy_set_header, sub_filter, and other location directives.');
		}
	}

	/* ========== Basic Settings ========== */
	var basicSection = E('div', { 'class': 'cbi-section' });
	basicSection.appendChild(E('h3', {}, _('Basic Settings')));

	basicSection.appendChild(makeFlag('opt-enabled', _('Enabled'),
		isNew ? true : site && site.enabled === '1'));

	var nameInput = E('input', { 'type': 'text', 'class': 'cbi-input-text' });
	if (isNew && siteId) nameInput.value = siteId;
	if (!isNew && site && site.name) nameInput.value = site.name;
	basicSection.appendChild(makeField('opt-name', _('Site Name'), nameInput, utils.NAME_TIP));
	utils.validateNameInput(nameInput);

	var modeSelect = E('select', {}, [
		E('option', { 'value': 'reverse_proxy' }, _('Reverse Proxy')),
		E('option', { 'value': 'static' },        _('Static Website')),
		E('option', { 'value': 'custom' },        _('Custom Server Block')),
		E('option', { 'value': 'redirect' },      _('Redirect'))
	]);
	if (!isNew && site && site.mode) modeSelect.value = site.mode;
	modeSelect.addEventListener('change', updateVisibility);
	basicSection.appendChild(makeField('opt-mode', _('Type'), modeSelect));

	var serverNameInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': 'example.com' });
	if (!isNew && site && site.server_name) serverNameInput.value = site.server_name;
	basicSection.appendChild(makeField('opt-server_name', _('Domain'), serverNameInput));

	/* Listen Address — optional IP to bind to */
	var listenAddrInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': _('All interfaces') });
	if (!isNew && site && site.listen_addr) listenAddrInput.value = site.listen_addr;
	basicSection.appendChild(makeField('opt-listen_addr', _('Listen Address'), listenAddrInput,
		_('Leave empty for all interfaces, or specify an IP (e.g. 127.0.0.1).')));

	/* Listen Port */
	var listenPortInput = E('input', { 'type': 'number', 'class': 'cbi-input-text', 'min': '1', 'max': '65535', 'placeholder': '80' });
	if (!isNew && site && site.listen_port) {
		listenPortInput.value = site.listen_port;
	} else {
		listenPortInput.value = '80';
	}
	basicSection.appendChild(makeField('opt-listen_port', _('Listen Port'), listenPortInput,
		_('SSL can be enabled on any port, no need to switch to 443.')));

	page.appendChild(basicSection);

	/* ========== SSL Settings ========== */
	sslSection = E('div', { 'class': 'cbi-section' });
	sslSection.appendChild(E('h3', {}, _('SSL Settings')));

	var sslCertSelect = E('select', {}, [
		E('option', { 'value': '' }, _('-- None --'))
	]);
	certs.forEach(function(cert) {
		sslCertSelect.appendChild(E('option', { 'value': cert.id },
			cert.name + (cert.domain ? ' (' + cert.domain + ')' : '')));
	});
	if (!isNew && site && site.ssl_cert) sslCertSelect.value = site.ssl_cert;
	sslSection.appendChild(makeField('opt-ssl_cert', _('SSL Certificate'), sslCertSelect));

	/* 只在证书即将过期/已过期时才把提示条挂进 DOM，避免正常态留一个空提示条 */
	var sslWarning = null;
	function updateSslWarning(cert) {
		var text = cert && cert.status === 'expired' ? _('This certificate has expired.')
			: cert && cert.status === 'expiring' ? _('This certificate is expiring soon.')
			: '';
		if (!text) {
			if (sslWarning) sslWarning.style.display = 'none';
			return;
		}
		if (!sslWarning) {
			sslWarning = E('div', { 'class': 'alert-message warning' });
			sslSection.appendChild(sslWarning);
		}
		sslWarning.style.display = '';
		sslWarning.textContent = text;
	}

	sslCertSelect.addEventListener('change', function() {
		updateSslWarning(certs.find(function(c) { return c.id === sslCertSelect.value; }));

		/* Auto-update listen defaults when SSL is toggled */
		updateListenDefaults();
	});

	updateSslWarning(certs.find(function(c) { return c.id === sslCertSelect.value; }));

	var redirectHttpsRow = makeFlag('opt-redirect_https', _('HTTP to HTTPS Redirect'),
		!isNew && site ? site.redirect_https === '1' : true,
		_('Requires an SSL certificate. Only one HTTP redirect is generated per domain and port; if another enabled site already listens on the same domain and port (80), this redirect is skipped.'));
	var redirectHttpsCb = redirectHttpsRow.querySelector('input[type="checkbox"]');
	sslSection.appendChild(redirectHttpsRow);

	var redirectHttpPortInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'placeholder': '80'
	});
	if (!isNew && site && site.redirect_http_port) redirectHttpPortInput.value = site.redirect_http_port;
	var redirectHttpPortRow = makeField('opt-redirect_http_port', _('HTTP Redirect Port'), redirectHttpPortInput,
		_('Empty = listen on 80. The target uses this site\'s HTTPS port, and plain HTTP on the HTTPS port is also redirected. Requires an SSL certificate.'));
	sslSection.appendChild(redirectHttpPortRow);

	var redirectOwnerRow = makeFlag('opt-redirect_owner', _('HTTP Redirect Owner'),
		!isNew && site ? site.redirect_owner === '1' : false,
		_('Use this site as the HTTP→HTTPS entry for the domain when several enabled sites share it and the same redirect port. Only one site can own the redirect.'));
	var redirectOwnerCb = redirectOwnerRow.querySelector('input[type="checkbox"]');
	sslSection.appendChild(redirectOwnerRow);

	function updateRedirectHttpPortVisibility() {
		redirectHttpPortRow.style.display = redirectHttpsCb.checked ? '' : 'none';
		redirectOwnerRow.style.display = redirectHttpsCb.checked ? '' : 'none';
	}
	redirectHttpsCb.addEventListener('change', updateRedirectHttpPortVisibility);
	updateRedirectHttpPortVisibility();

	/* SSL Advanced Options */
	var sslAdvancedWrapper = E('div');
	sslAdvancedWrapper.style.display = 'none';

	var sslProtocolsInput = E('input', {
		'type': 'text', 'class': 'cbi-input-text',
		'placeholder': 'TLSv1.2 TLSv1.3',
		'value': !isNew && site ? (site.ssl_protocols || '') : ''
	});
	sslAdvancedWrapper.appendChild(makeField('opt-ssl_protocols', _('SSL Protocols'), sslProtocolsInput,
		_('Leave empty to use default: TLSv1.2 TLSv1.3')));

	var sslCiphersInput = E('input', {
		'type': 'text', 'class': 'cbi-input-text',
		'placeholder': 'ECDHE-ECDSA-AES128-GCM-SHA256:...',
		'value': !isNew && site ? (site.ssl_ciphers || '') : ''
	});
	sslAdvancedWrapper.appendChild(makeField('opt-ssl_ciphers', _('SSL Ciphers'), sslCiphersInput,
		_('Leave empty to use default ciphers.')));

	var hstsMaxAgeInput = E('input', {
		'type': 'text', 'class': 'cbi-input-text',
		'placeholder': '31536000'
	});
	if (!isNew && site && site.hsts_max_age) hstsMaxAgeInput.value = site.hsts_max_age;
	sslAdvancedWrapper.appendChild(makeField('opt-hsts_max_age', _('HSTS Max-Age'), hstsMaxAgeInput,
		_('HSTS max-age in seconds. Default: 31536000 (1 year). Set to 0 to disable.')));

	sslSection.appendChild(sslAdvancedWrapper);

	function updateSslAdvancedVisibility() {
		var hasCert = sslCertSelect.value !== '';
		sslAdvancedWrapper.style.display = hasCert ? '' : 'none';
	}
	sslCertSelect.addEventListener('change', updateSslAdvancedVisibility);
	updateSslAdvancedVisibility();

	page.appendChild(sslSection);

	/* Helper */
	function updateListenDefaults() {
		// Port stays as-is when toggling SSL; nginx adds ssl flag to any port
	}

	/* ========== Reverse Proxy ========== */
	proxySection = E('div', { 'class': 'cbi-section' });
	proxySection.appendChild(E('h3', {}, _('Reverse Proxy')));

	var proxyBasicPanel = E('div', {
		'id': 'proxy-tab-basic', 'class': 'nm-proxy-tab-panel', 'role': 'tabpanel',
		'aria-labelledby': 'proxy-tab-basic-tab', 'tabindex': '0'
	});
	var proxyHeadersPanel = E('div', {
		'id': 'proxy-tab-headers', 'class': 'nm-proxy-tab-panel', 'role': 'tabpanel',
		'aria-labelledby': 'proxy-tab-headers-tab', 'tabindex': '0'
	});
	var proxyCustomPanel = E('div', {
		'id': 'proxy-tab-custom', 'class': 'nm-proxy-tab-panel', 'role': 'tabpanel',
		'aria-labelledby': 'proxy-tab-custom-tab', 'tabindex': '0'
	});
	var proxyTimeoutsPanel = E('div', {
		'id': 'proxy-tab-timeouts', 'class': 'nm-proxy-tab-panel', 'role': 'tabpanel',
		'aria-labelledby': 'proxy-tab-timeouts-tab', 'tabindex': '0'
	});

	/* Proxy Type: HTTP / gRPC (WebSocket is a checkbox under HTTP) */
	proxyTypeSelect = E('select', {}, [
		E('option', { 'value': 'http' }, _('HTTP')),
		E('option', { 'value': 'grpc' }, _('gRPC'))
	]);
	/* Backward compat: migrate proxy_type=websocket → http + websocket=1 */
	if (!isNew && site && site.proxy_type) {
		if (site.proxy_type === 'websocket') {
			proxyTypeSelect.value = 'http';
			site.websocket = '1';
		} else {
			proxyTypeSelect.value = site.proxy_type;
		}
	}
	proxyTypeSelect.addEventListener('change', updateVisibility);
	proxyBasicPanel.appendChild(makeField('opt-proxy_type', _('Proxy Type'), proxyTypeSelect));

	/* Proxy Pass */
	proxyPassInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': 'http://127.0.0.1:3000' });
	if (!isNew && site && site.proxy_pass) proxyPassInput.value = site.proxy_pass;
	proxyBasicPanel.appendChild(makeField('opt-proxy_pass', _('Backend Address'), proxyPassInput,
		_('Uses grpc:// or grpcs:// scheme.')));

	/* WebSocket Support (only visible when proxy_type=http) */
	websocketRow = makeFlag('opt-websocket', _('WebSocket Support'),
		!isNew && site ? site.websocket === '1' : false);
	proxyBasicPanel.appendChild(websocketRow);

	/* gRPC Passthrough (only visible when proxy_type=http, requires checkbox) */
	grpcPassthroughRow = makeFlag('opt-grpc_passthrough', _('gRPC Passthrough'),
		!isNew && site ? (site.grpc_path || site.grpc_pass) : false);
	var grpcPassthroughCb = grpcPassthroughRow.querySelector('input[type="checkbox"]');
	proxyBasicPanel.appendChild(grpcPassthroughRow);

	grpcPassthroughFields = E('div');
	grpcPassthroughFields.style.display = 'none';

	var grpcPathInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': '/grpc' });
	if (!isNew && site && site.grpc_path) grpcPathInput.value = site.grpc_path;
	grpcPassthroughFields.appendChild(makeField('opt-grpc_path', _('gRPC Path'), grpcPathInput,
		_('URL path for gRPC traffic, e.g. /grpc or /api.Service')));

	var grpcPassInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': 'grpc://127.0.0.1:9000' });
	if (!isNew && site && site.grpc_pass) grpcPassInput.value = site.grpc_pass;
	grpcPassthroughFields.appendChild(makeField('opt-grpc_pass', _('gRPC Backend Address'), grpcPassInput,
		_('Uses grpc:// or grpcs:// scheme.')));

	proxyBasicPanel.appendChild(grpcPassthroughFields);

	function updateGrpcPassthroughVisibility() {
		var isHttp = proxyTypeSelect.value === 'http';
		grpcPassthroughFields.style.display = (isHttp && grpcPassthroughCb.checked) ? '' : 'none';
	}
	grpcPassthroughCb.addEventListener('change', updateGrpcPassthroughVisibility);

	/* Common Proxy Headers */
	proxyHostRow = makeFlag('opt-proxy_host', _('Proxy Host Header'),
		!isNew && site ? site.proxy_host === '1' : true);
	proxyHeadersPanel.appendChild(proxyHostRow);

	proxyXffRow = makeFlag('opt-proxy_xff', _('X-Forwarded-For'),
		!isNew && site ? site.proxy_xff === '1' : true);
	proxyHeadersPanel.appendChild(proxyXffRow);

	proxyXfpRow = makeFlag('opt-proxy_xfp', _('X-Forwarded-Proto'),
		!isNew && site ? site.proxy_xfp === '1' : true);
	proxyHeadersPanel.appendChild(proxyXfpRow);

	proxyXriRow = makeFlag('opt-proxy_xri', _('X-Real-IP'),
		!isNew && site ? site.proxy_xri === '1' : true);
	proxyHeadersPanel.appendChild(proxyXriRow);

	/* Persistent custom directives inside the main proxy location */
	customHeadersInput = E('textarea', {
		'class': 'cbi-input-textarea',
		'rows': 5,
		'placeholder': 'proxy_set_header Accept-Encoding "";\nsub_filter \'</head>\' \'<script src="https://example.com/inject.js"></script></head>\';\nsub_filter_once on;'
	});
	if (!isNew && site && site.custom_proxy_headers) customHeadersInput.value = site.custom_proxy_headers;
	customHeadersField = makeField('opt-custom_proxy_headers', _('Custom Location Directives'), customHeadersInput, null);
	customHeadersDesc = E('div', { 'class': 'cbi-value-description' },
		_('Persistent directives added inside location /. Supports proxy_set_header, sub_filter, and other location directives.'));
	customHeadersField.querySelector('.cbi-value-field').appendChild(customHeadersDesc);
	proxyCustomPanel.appendChild(customHeadersField);

	/* Proxy Timeouts */
	var proxyConnectTimeoutInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': '60s' });
	if (!isNew && site && site.proxy_connect_timeout) proxyConnectTimeoutInput.value = site.proxy_connect_timeout;
	proxyTimeoutsPanel.appendChild(makeField('opt-proxy_connect_timeout', _('Connect Timeout'), proxyConnectTimeoutInput,
		_('Timeout for establishing a connection to the backend. Default: 60s.')));

	var proxyReadTimeoutInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': '60s' });
	if (!isNew && site && site.proxy_read_timeout) proxyReadTimeoutInput.value = site.proxy_read_timeout;
	proxyTimeoutsPanel.appendChild(makeField('opt-proxy_read_timeout', _('Read Timeout'), proxyReadTimeoutInput,
		_('Timeout for reading a response from the backend. Default: 60s.')));

	var proxySendTimeoutInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': '60s' });
	if (!isNew && site && site.proxy_send_timeout) proxySendTimeoutInput.value = site.proxy_send_timeout;
	proxyTimeoutsPanel.appendChild(makeField('opt-proxy_send_timeout', _('Send Timeout'), proxySendTimeoutInput,
		_('Timeout for sending a request to the backend. Default: 60s.')));

	/* Native LuCI tab strip, same pattern as the PM expert tools block. */
	var proxyTabMenu = E('ul', { 'class': 'cbi-tabmenu', 'role': 'tablist', 'aria-label': _('Reverse Proxy') });
	var proxyTabItems = [];
	var proxyTabLinks = [];
	var proxyTabPanels = [];
	var proxyTabSpecs = [
		[ 'basic', _('Proxy'), proxyBasicPanel ],
		[ 'headers', _('Common Proxy Headers'), proxyHeadersPanel ],
		[ 'custom', _('Custom Directives'), proxyCustomPanel ],
		[ 'timeouts', _('Proxy Timeouts'), proxyTimeoutsPanel ]
	];

	function selectProxyTab(index) {
		proxyTabItems.forEach(function(item, i) {
			var active = i === index;
			item.setAttribute('class', active ? 'cbi-tab' : 'cbi-tab-disabled');
			proxyTabLinks[i].setAttribute('aria-selected', String(active));
			proxyTabLinks[i].setAttribute('tabindex', active ? '0' : '-1');
			proxyTabPanels[i].hidden = !active;
		});
	}

	proxyTabSpecs.forEach(function(spec, index) {
		var panelId = 'proxy-tab-' + spec[0];
		var link = E('a', {
			'id': panelId + '-tab',
			'href': '#' + panelId,
			'role': 'tab',
			'aria-controls': panelId
		}, [ spec[1] ]);
		link.addEventListener('click', function(event) {
			event.preventDefault();
			selectProxyTab(index);
		});
		link.addEventListener('keydown', function(event) {
			var next = {
				ArrowRight: (index + 1) % proxyTabSpecs.length,
				ArrowLeft: (index + proxyTabSpecs.length - 1) % proxyTabSpecs.length,
				Home: 0,
				End: proxyTabSpecs.length - 1,
				' ': index
			}[event.key];
			if (next == null) return;
			event.preventDefault();
			selectProxyTab(next);
			proxyTabLinks[next].focus();
		});
		if (spec[0] === 'headers') proxyHeadersTabLink = link;
		proxyTabLinks.push(link);
		proxyTabItems.push(E('li', { 'role': 'presentation' }, [ link ]));
		proxyTabMenu.appendChild(proxyTabItems[index]);
		proxyTabPanels.push(spec[2]);
	});

	proxySection.appendChild(E('div', { 'class': 'nm-proxy-tabs' }, [
		E('div', { 'class': 'nm-proxy-tab-nav' }, [ proxyTabMenu ]),
		proxyBasicPanel,
		proxyHeadersPanel,
		proxyCustomPanel,
		proxyTimeoutsPanel
	]));
	selectProxyTab(0);
	page.appendChild(proxySection);

	/* ========== Static Website ========== */
	staticSection = E('div', { 'class': 'cbi-section' });
	staticSection.appendChild(E('h3', {}, _('Static Website')));

	var rootInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': '/www/mysite' });
	if (!isNew && site && site.root) rootInput.value = site.root;
	staticSection.appendChild(makeField('opt-root', _('Root Directory'), rootInput));

	var indexInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': 'index.html' });
	if (!isNew && site && site.index) indexInput.value = site.index;
	else indexInput.value = 'index.html';
	staticSection.appendChild(makeField('opt-index', _('Index File'), indexInput));

	page.appendChild(staticSection);

	/* ========== Redirect ========== */
	redirectSection = E('div', { 'class': 'cbi-section' });
	redirectSection.appendChild(E('h3', {}, _('Redirect')));

	var redirectTargetInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': 'https://example.com' });
	if (!isNew && site && site.redirect_target) redirectTargetInput.value = site.redirect_target;
	redirectSection.appendChild(makeField('opt-redirect_target', _('Redirect Target'), redirectTargetInput));

	page.appendChild(redirectSection);

	/* ========== Custom Server Block ========== */
	customSection = E('div', { 'class': 'cbi-section' });
	customSection.appendChild(E('h3', {}, _('Custom Server Block')));

	var customBlockEditor = utils.createCodeEditor(
		(!isNew && site && site.custom_server_block) ? site.custom_server_block : '',
		'site.conf',
		{ readonly: false }
	);

	var customBlockEditorRow = E('div', { 'class': 'cbi-value' });
	customBlockEditorRow.appendChild(E('label', { 'class': 'cbi-value-title' }, _('Custom Server Block Content')));
	var customBlockEditorField = E('div', { 'class': 'cbi-value-field' });
	customBlockEditorField.appendChild(customBlockEditor.container);
	customBlockEditorRow.appendChild(customBlockEditorField);
	customSection.appendChild(customBlockEditorRow);

	page.appendChild(customSection);

	/* ========== Logging ========== */
	var loggingSection = E('div', { 'class': 'cbi-section' });
	loggingSection.appendChild(E('h3', {}, _('Logging')));

	loggingSection.appendChild(makeFlag('opt-access_log', _('Access Log'),
		!isNew && site ? site.access_log === '1' : false));

	loggingSection.appendChild(makeFlag('opt-error_log', _('Error Log'),
		!isNew && site ? site.error_log === '1' : true));

	page.appendChild(loggingSection);

	/* ========== Config File ========== */
	if (!isNew) {
		var configSection = E('div', { 'class': 'cbi-section' });
		configSection.appendChild(E('h3', {}, _('Config File')));

		var configPath = site.config_path || '';
		var configPathRow = E('div', { 'class': 'cbi-value' });
		configPathRow.appendChild(E('label', { 'class': 'cbi-value-title' }, _('File Path')));
		var configPathField = E('div', { 'class': 'cbi-value-field' });
		configPathField.appendChild(E('code', {}, configPath || '-'));
		configPathRow.appendChild(configPathField);
		configSection.appendChild(configPathRow);

		/* Enable edit checkbox */
		var enableEditRow = E('div', { 'class': 'cbi-value' });
		enableEditRow.appendChild(E('label', { 'class': 'cbi-value-title' }, _('Direct Edit')));
		var enableEditField = E('div', { 'class': 'cbi-value-field' });
		var enableEditCb = E('input', { 'type': 'checkbox', 'id': 'opt-enable_config_edit', 'class': 'cbi-input-checkbox' });
		var enableEditCheck = E('div', { 'class': 'cbi-checkbox' }, [
			enableEditCb,
			E('label', { 'for': 'opt-enable_config_edit' }, _('Enable direct editing of the config file'))
		]);
		enableEditField.appendChild(enableEditCheck);
		enableEditRow.appendChild(enableEditField);
		configSection.appendChild(enableEditRow);

		/* Warning */
		var configWarning = E('div', { 'class': 'alert-message warning' });
		configWarning.appendChild(E('p', {}, _('Direct edits are temporary and will be overwritten whenever managed configuration is applied. Use Custom Location Directives for persistent reverse-proxy changes.')));

		/* Code editor - wrapped in cbi-value row to align with form fields */
		var configEditor = utils.createCodeEditor('', configPath || 'site.conf', { readonly: true });

		/* Save button for config file */
		var configSaveBtn = E('button', {
			'class': 'cbi-button cbi-button-apply nm-config-save-btn',
			'click': function() {
				utils.clearModalNotification();
				if (!configPath) {
					ui.addNotification(null, E('p', {}, _('Config file path not available')), 'error');
					return;
				}
				callSaveFile(configPath, configEditor.textarea.value).then(function(result) {
					if (result && result.error) {
						ui.addNotification(null, E('p', {}, _('Save failed') + ': ' + rpcError.formatRpcError(result)), 'error');
					} else {
						ui.addNotification(null, E('p', {}, _('Config file saved successfully')), 'info');
					}
				}).catch(function(err) {
					ui.addNotification(null, E('p', {}, _('Save failed') + ': ' + (err.message || err)), 'error');
				});
			}
		}, _('Save Config File'));
		configSaveBtn.style.display = 'none';

		var configEditorRow = E('div', { 'class': 'cbi-value' });
		configEditorRow.appendChild(E('label', { 'class': 'cbi-value-title' }, _('Content')));
		var configEditorField = E('div', { 'class': 'cbi-value-field' });
		configEditorField.appendChild(configWarning);
		configEditorField.appendChild(configEditor.container);
		configEditorField.appendChild(configSaveBtn);
		configEditorRow.appendChild(configEditorField);
		configSection.appendChild(configEditorRow);

		/* Toggle edit mode */
		enableEditCb.addEventListener('change', function() {
			var edit = enableEditCb.checked;
			configEditor.setReadonly(!edit);
			configWarning.style.display = edit ? '' : 'none';
			configSaveBtn.style.display = edit ? '' : 'none';
		});

		/* Load config file content */
		if (configPath) {
			callGetFileReadonly(configPath).then(function(result) {
				if (result && result.error) {
					configEditor.setContent(_('Unable to load config file: ') + rpcError.formatRpcError(result));
					ui.addNotification(null, E('p', {}, _('Unable to load config file') + ': ' + rpcError.formatRpcError(result)), 'error');
					return;
				}
				configEditor.setContent((result && result.content) || '');
			}).catch(function(err) {
				var message = (err && err.message) || String(err);
				configEditor.setContent(_('Unable to load config file: ') + message);
				ui.addNotification(null, E('p', {}, _('Unable to load config file') + ': ' + message), 'error');
			});
		}

		page.appendChild(configSection);
	}

	/* ========== Actions ========== */
	var actionsDiv = E('div', { 'class': 'ys-actions' });

	if (!isNew) {
		actionsDiv.appendChild(E('button', {
			'class': 'cbi-button nm-view-config-btn',
			'click': function() {
				callRenderSite(siteId).then(function(result) {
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
		}, '\u21BB ' + _('View Generated Config')));
	}

	if (!inModal) {
		actionsDiv.appendChild(E('button', {
			'class': 'cbi-button cbi-button-apply',
			'click': function() { saveSite(); }
		}, _('Save')));

		actionsDiv.appendChild(E('button', {
			'class': 'cbi-button',
			'click': function() {
				location.href = L.url('admin/services/nginx-manager/sites');
			}
		}, '\u2190 ' + _('Back to Sites')));

		page.appendChild(actionsDiv);
	} else {
		var footer = E('div', { 'class': 'right nm-site-modal-footer' }, [
			E('button', {
				'class': 'btn',
				'click': function() {
					if (typeof options.onCancel === 'function')
						options.onCancel();
					else
						ui.hideModal();
				}
			}, _('Cancel')),
			E('button', {
				'class': 'cbi-button cbi-button-apply',
				'click': function() { saveSite(); }
			}, _('Save'))
		]);
		while (actionsDiv.firstChild)
			footer.insertBefore(actionsDiv.firstChild, footer.firstChild);
		page.appendChild(footer);
	}

	/* initial visibility */
	updateVisibility();

	/* ---- save logic ---- */
	function saveSite() {
		utils.clearModalNotification();
		var data = { id: siteId || document.getElementById('opt-name').value.trim() };

		data.enabled             = document.getElementById('opt-enabled').checked ? '1' : '0';
		data.name                = document.getElementById('opt-name').value.trim();

		if (!data.name) {
			ui.addNotification(null, E('p', {}, _('Site name is required')), 'error');
			return;
		}
		if (!utils.NAME_PATTERN.test(data.name)) {
			ui.addNotification(null, E('p', {}, _('Invalid site name')), 'error');
			return;
		}
		data.mode                = document.getElementById('opt-mode').value;
		data.server_name         = document.getElementById('opt-server_name').value.trim();

		data.listen_addr         = document.getElementById('opt-listen_addr').value.trim();
		data.listen_port         = document.getElementById('opt-listen_port').value.trim() || '80';

		data.ssl_cert            = document.getElementById('opt-ssl_cert').value;
		data.ssl_protocols       = document.getElementById('opt-ssl_protocols').value.trim();
		data.ssl_ciphers         = document.getElementById('opt-ssl_ciphers').value.trim();
		data.hsts_max_age        = document.getElementById('opt-hsts_max_age').value.trim();
		data.redirect_https      = document.getElementById('opt-redirect_https').checked ? '1' : '0';
		data.redirect_http_port  = document.getElementById('opt-redirect_http_port').value.trim();
		data.redirect_owner      = (data.redirect_https === '1' && document.getElementById('opt-redirect_owner').checked) ? '1' : '0';
		data.proxy_pass          = document.getElementById('opt-proxy_pass').value.trim();
		data.proxy_type          = document.getElementById('opt-proxy_type').value;
		data.websocket           = document.getElementById('opt-websocket').checked ? '1' : '0';
		data.grpc_path           = document.getElementById('opt-grpc_path').value.trim();
		data.grpc_pass           = document.getElementById('opt-grpc_pass').value.trim();
		data.custom_proxy_headers = document.getElementById('opt-custom_proxy_headers').value.trim();
		data.proxy_host          = document.getElementById('opt-proxy_host').checked ? '1' : '0';
		data.proxy_xff           = document.getElementById('opt-proxy_xff').checked ? '1' : '0';
		data.proxy_xfp           = document.getElementById('opt-proxy_xfp').checked ? '1' : '0';
		data.proxy_xri           = document.getElementById('opt-proxy_xri').checked ? '1' : '0';
		data.root                = document.getElementById('opt-root').value.trim();
		data.index               = document.getElementById('opt-index').value.trim();
		data.redirect_target     = document.getElementById('opt-redirect_target').value.trim();
		data.custom_server_block = customBlockEditor.textarea.value;
		data.access_log          = document.getElementById('opt-access_log').checked ? '1' : '0';
		data.error_log           = document.getElementById('opt-error_log').checked ? '1' : '0';

		data.proxy_connect_timeout = document.getElementById('opt-proxy_connect_timeout').value.trim();
		data.proxy_read_timeout    = document.getElementById('opt-proxy_read_timeout').value.trim();
		data.proxy_send_timeout    = document.getElementById('opt-proxy_send_timeout').value.trim();

		return callSetSite(
			data.id,
			data.name,
			data.mode,
			data.server_name,
			data.listen_addr,
			data.listen_port,
			data.proxy_pass,
			data.root,
			data.index,
			data.websocket,
			data.proxy_type,
			data.grpc_path,
			data.grpc_pass,
			data.custom_proxy_headers,
			data.redirect_https,
			data.redirect_http_port,
			data.redirect_owner,
			data.proxy_host,
			data.proxy_xff,
			data.proxy_xfp,
			data.proxy_xri,
			data.ssl_cert,
			data.ssl_protocols,
			data.ssl_ciphers,
			data.hsts_max_age,
			data.access_log,
			data.error_log,
			data.custom_server_block,
			data.redirect_target,
			data.enabled,
			data.proxy_connect_timeout,
			data.proxy_read_timeout,
			data.proxy_send_timeout,
			'0'
		).then(function(result) {
			if (result && result.error) {
				ui.addNotification(null, E('p', {}, rpcError.formatRpcError(result)), 'error');
			} else {
				ui.addNotification(null, E('p', {}, _('Site saved successfully')), 'info');
				if (typeof options.onSaved === 'function') {
					options.onSaved(data.id || siteId);
				} else {
					setTimeout(function() {
						location.href = L.url('admin/services/nginx-manager/sites');
					}, 800);
				}
			}
		}).catch(function(err) {
			ui.addNotification(null, E('p', {}, _('Save failed') + ': ' + (err.message || JSON.stringify(err))), 'error');
		});
	}

return page;
}



return baseclass.extend({
	load: loadSite,
	render: renderSiteForm
});
