#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const moduleSource = fs.readFileSync(path.join(root, 'www/luci-static/resources/nginx-manager/rpc-error.js'), 'utf8');
const rpcSource = fs.readFileSync(path.join(root, 'root/usr/libexec/rpcd/nginx_manager'), 'utf8');
const poSources = {
	zh_Hans: fs.readFileSync(path.join(root, 'po/zh_Hans/nginx-manager.po'), 'utf8'),
	en: fs.readFileSync(path.join(root, 'po/en/nginx-manager.po'), 'utf8'),
	es: fs.readFileSync(path.join(root, 'po/es/nginx-manager.po'), 'utf8'),
	ru: fs.readFileSync(path.join(root, 'po/ru/nginx-manager.po'), 'utf8')
};
const poSource = poSources.zh_Hans;

function makeFormatter() {
	const dict = new Map();
	const _ = function(s) { return dict.has(s) ? dict.get(s) : s; };
	const baseclass = { extend: value => value };
	const mod = new Function('baseclass', '_', moduleSource)(baseclass, _);
	return { format: mod.formatRpcError, dict };
}

const f = makeFormatter();
for (const key of [
	'Apply failed', 'Invalid value', 'Backend Address', 'gRPC Backend Address',
	'Timeout must be at least 5 seconds', 'Name conflicts with an existing section',
	'Another site already owns the HTTP redirect for this domain and port',
	'proxy_pass is required'
])
	f.dict.set(key, 'T:' + key);

assert.equal(f.format({ error: 'apply failed', detail: 'nginx: [emerg] bad' }), 'T:Apply failed: nginx: [emerg] bad');
assert.equal(f.format({ error: 'redirect_owner_conflict', detail: 'obsidian' }),
	'T:Another site already owns the HTTP redirect for this domain and port: obsidian');
assert.equal(f.format({ error: 'invalid proxy_pass' }), 'T:Invalid value: T:Backend Address');
assert.equal(f.format({ error: 'invalid grpc_pass: timeout must be at least 5s' }),
	'T:Timeout must be at least 5 seconds (T:gRPC Backend Address)');
assert.equal(f.format({ error: 'certificate name conflicts with an existing certificate (resolved to cert_copy)' }),
	'T:Name conflicts with an existing section (certificate)');
assert.equal(f.format({ error: 'proxy_pass is required' }), 'T:proxy_pass is required');
assert.equal(f.format({ error: 'unknown rpc failure' }, 'fallback'), 'fallback');
assert.equal(f.format({ error: 'weird', detail: 'extra detail' }), 'weird: extra detail');
assert.equal(f.format(null, 'fallback'), 'fallback');

function poMsgids(source) {
	const ids = new Map();
	const re = /^msgid "((?:[^"\\]|\\.)*)"\nmsgstr "((?:[^"\\]|\\.)*)"/gm;
	let m;
	while ((m = re.exec(source))) {
		const unescape = s => s.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
		ids.set(unescape(m[1]), unescape(m[2]));
	}
	return ids;
}
const pos = Object.fromEntries(Object.entries(poSources).map(([lang, src]) => [lang, poMsgids(src)]));
const po = pos.zh_Hans;

const staticErrors = new Set();
const errRe = /json_add_string "error" "([^"]*)"/g;
let match;
while ((match = errRe.exec(rpcSource))) {
	const value = match[1];
	if (value.includes('${')) continue;
	staticErrors.add(value);
}
for (const code of staticErrors) {
	for (const lang of Object.keys(pos)) {
		assert.ok(pos[lang].has(code), 'missing ' + lang + ' msgid for RPC error: ' + code);
		assert.notEqual(pos[lang].get(code), '', 'empty ' + lang + ' msgstr for RPC error: ' + code);
	}
}

const literalRe = /_\('((?:[^'\\]|\\.)*)'\)/g;
let lmatch;
const checkedLiterals = new Set();
while ((lmatch = literalRe.exec(moduleSource))) {
	const key = lmatch[1].replace(/\\'/g, "'");
	checkedLiterals.add(key);
}
for (const key of Array.from(checkedLiterals)) {
	for (const lang of Object.keys(pos)) {
		assert.ok(pos[lang].has(key), 'missing ' + lang + ' msgid for rpc-error UI string: ' + key);
		assert.notEqual(pos[lang].get(key), '', 'empty ' + lang + ' msgstr for rpc-error UI string: ' + key);
	}
}

for (const key of [
	'HTTP Redirect', 'HTTP Redirect Owner', 'HTTP Redirect Port', 'Skipped', 'Active',
	"Empty = listen on 80. The target uses this site's HTTPS port, and plain HTTP on the HTTPS port is also redirected. Requires an SSL certificate.",
	'Conflict', 'HTTP redirect is handled by another enabled site: %s',
	'Use this site as the HTTP→HTTPS entry for the domain when several enabled sites share it and the same redirect port. Only one site can own the redirect.',
	'Domain is required', 'Invalid domain', 'Backend address is required', 'Proxy', 'Custom Directives',
	'DNS credential check failed',
	'Could not verify DNS credentials now. The DNS provider API may be unreachable, rate limited, or temporarily unavailable. Try again later or continue to save without verification.'
]) {
	for (const lang of Object.keys(pos)) {
		assert.ok(pos[lang].has(key), 'missing ' + lang + ' msgid for UI string: ' + key);
		assert.notEqual(pos[lang].get(key), '', 'empty ' + lang + ' msgstr for UI string: ' + key);
	}
}
const zhOwners = [
	[pos.zh_Hans.get('HTTP Redirect Owner'), '由此站点提供 HTTP 跳转'],
	[pos.zh_Hans.get('Skipped'), '已跳过'],
	[pos.zh_Hans.get('HTTP redirect is handled by another enabled site: %s'), 'HTTP 跳转由其他已启用站点提供：%s'],
	[pos.zh_Hans.get('Use this site as the HTTP→HTTPS entry for the domain when several enabled sites share it and the same redirect port. Only one site can own the redirect.'),
		'多个已启用站点共用同一域名和跳转端口时，勾选后由本站点负责 HTTP→HTTPS 跳转入口；同一域名和跳转端口只能有一个站点拥有该跳转。']
];
for (const [actual, expected] of zhOwners)
	assert.equal(actual, expected, 'unexpected zh_Hans translation: ' + expected);

const views = {
	sites: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/sites.js'), 'utf8'),
	edit: fs.readFileSync(path.join(root, 'www/luci-static/resources/nginx-manager/site-form.js'), 'utf8'),
	editPage: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/site-edit.js'), 'utf8'),
	utils: fs.readFileSync(path.join(root, 'www/luci-static/resources/nginx-manager/utils.js'), 'utf8'),
	overview: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/overview.js'), 'utf8'),
	nginxManagerCss: fs.readFileSync(path.join(root, 'www/luci-static/resources/nginx-manager/nginx-manager.css'), 'utf8'),
	certificates: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/certificates.js'), 'utf8'),
	backups: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/backups.js'), 'utf8'),
	coreConfig: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/core-config.js'), 'utf8'),
	logs: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/logs.js'), 'utf8'),
	files: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/files.js'), 'utf8')
};
function paramsOf(source) {
	const m = source.match(/var callSetSite = rpc\.declare\(\{[\s\S]*?params:\s*\[([\s\S]*?)\],\s*expect/);
	assert.ok(m, 'callSetSite declaration not found');
	return m[1].split(',').map(s => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
}
assert.ok(views.edit.includes("'class': 'cbi-tabmenu', 'role': 'tablist'"),
	'reverse proxy settings should use the native LuCI tab strip');
assert.ok(views.edit.includes("[ 'basic', _('Proxy'), proxyBasicPanel ]") &&
	views.edit.includes("[ 'headers', _('Common Proxy Headers'), proxyHeadersPanel ]") &&
	views.edit.includes("[ 'custom', _('Custom Directives'), proxyCustomPanel ]") &&
	views.edit.includes("[ 'timeouts', _('Proxy Timeouts'), proxyTimeoutsPanel ]"),
	'reverse proxy tabs should cover proxy, headers, custom directives and timeouts');
assert.ok(views.edit.includes("proxyTabPanels[i].hidden = !active;"),
	'inactive reverse proxy tab panels should be hidden');
assert.ok(views.edit.includes("proxyHeadersTabLink.textContent = isGrpc ? _('gRPC Headers') : _('Common Proxy Headers')"),
	'gRPC mode should update the headers tab label');
assert.ok(views.sites.includes("openSiteEditModal(site.id)"),
	'Edit action should open the site form as a modal');
assert.ok(views.sites.includes("openSiteEditModal(siteId, { reloadOnClose: true })") &&
	views.sites.includes("openSiteEditModal(result.new_id, { reloadOnClose: true })"),
	'Add Site and Clone should open the shared edit modal after creation');
assert.ok(!views.sites.includes("sites/edit', siteId") && !views.sites.includes("sites/edit', result.new_id"),
	'Add Site and Clone should not redirect to the standalone edit page');
assert.ok(views.sites.includes("form.querySelector('.nm-site-modal-footer')") &&
	views.sites.includes("[ form, footer ]"),
	'site edit modal should hand its footer to the native modal footer slot');
assert.ok(views.edit.includes("var enableEditCheck = E('div', { 'class': 'cbi-checkbox' }") &&
	views.edit.includes("E('label', { 'for': 'opt-enable_config_edit' }, _('Enable direct editing of the config file'))"),
	'direct edit checkbox and its label should use the native .cbi-checkbox spacing wrapper');
assert.ok(views.edit.includes("'class': 'right nm-site-modal-footer'") &&
	views.edit.includes("nm-config-save-btn") &&
	views.edit.includes("configSaveBtn.style.display = 'none'"),
	'site form should keep config save hidden until direct editing and use the native modal footer');
assert.ok(views.sites.includes("siteForm.render(siteId, data.site, data.certs, {") &&
	views.sites.includes("'cbi-modal'"),
	'site edit modal should reuse the shared site form in a cbi-modal');
assert.ok(views.editPage.includes("siteForm.render") && views.editPage.includes("siteForm.load"),
	'direct site edit route should reuse the shared site form');
assert.ok(views.edit.includes("var inModal = !!options.inModal") && views.edit.includes("options.onSaved"),
	'shared site form should support modal cancel/saved callbacks');
assert.ok(views.sites.includes("redirectStatus === 'active' || redirectStatus === 'same_port'"),
	'same-port redirect should be shown as active in the Sites table');
assert.ok(views.sites.includes("}, _('Skipped')));"), 'Skipped badge should show only the short label');
assert.ok(!views.sites.includes("_('Skipped') + ': '"), 'Skipped badge should not append the owner name');
assert.ok(views.sites.includes("_('HTTP redirect is handled by another enabled site: %s').format(ownerName)"),
	'Skipped badge tooltip should expose the owning site');
const pSites = paramsOf(views.sites);
const pEdit = paramsOf(views.edit);
assert.deepEqual(pSites, pEdit, 'sites.js and site-form.js callSetSite parameter orders drifted');
const addCallMatch = views.sites.match(/callSetSite\(([\s\S]*?)\)\.then\(/);
assert.ok(addCallMatch, 'Add Site callSetSite call not found');
const addCallArgs = addCallMatch[1].split(',').filter(s => s.trim()).length;
assert.equal(addCallArgs, pSites.length, 'Add Site callSetSite argument count must match its params');
assert.ok(/new-site-mode[\s\S]*cbi-value-field[\s\S]*modeSelect/.test(views.sites) ||
	/for': 'new-site-mode'[\s\S]*cbi-value-field[\s\S]*modeSelect/.test(views.sites),
	'Add Site Type select should use the native cbi-value-field wrapper');
assert.ok(pEdit.includes('redirect_owner'), 'callSetSite params missing redirect_owner');
assert.ok(views.utils.includes('function installModalNotifications()') &&
	views.utils.includes("document.querySelector('#modal_overlay > .modal')") &&
	views.utils.includes("'alert-message nm-modal-notification '") &&
	views.utils.includes("role': 'alert'"),
	'error notifications should render inside the active modal');
assert.ok(views.sites.includes('function showSiteLoadFailureModal(') &&
	views.sites.includes("utils.errorPanel(_('Unable to load site')"),
	'site load failures should stay inside the edit modal');
assert.ok(!views.sites.includes("ui.showModal(_('Creating site...')") &&
	views.sites.includes("createBtn.textContent = _('Creating site...')"),
	'Add Site should keep the add dialog open while creating and show errors inline');
assert.ok(views.sites.includes('utils.clearModalNotification()') &&
	views.edit.includes('utils.clearModalNotification()'),
	'retried modal actions should clear stale inline notifications');
assert.ok(views.utils.includes('function showErrorModal(') &&
	views.certificates.includes('utils.showErrorModal('),
	'long certificate actions should show failures in an error dialog');
assert.ok(views.certificates.indexOf("_('Domain is required for self-signed certificates')") <
	views.certificates.indexOf("ui.showModal(_('Generating...')") &&
	views.certificates.indexOf("_('DNS credentials are required for DNS-01 validation')") <
	views.certificates.indexOf("ui.showModal(_('Requesting...')"),
	'certificate creation validation should run before closing the add dialog');
assert.ok(views.certificates.includes("method: 'acme_check_dns'") &&
	views.certificates.match(/callAcmeCheckDns\(/g).length >= 2 &&
	views.certificates.includes('showDnsCheckError(') &&
	views.certificates.includes('showDnsCheckNetworkWarning(') &&
	views.certificates.includes("_('Continue Anyway')") &&
	views.certificates.includes("_('Back to Edit')") &&
	views.utils.includes('technicalDetails: technicalDetails'),
	'certificate DNS-01 create and edit should check credentials before saving and offer continue on network errors');
assert.ok(views.certificates.includes('function modalActive(button)') &&
	views.certificates.includes("document.body.classList.contains('modal-overlay-active')") &&
	views.certificates.includes('editCheckSeq++; ui.hideModal()') &&
	views.certificates.includes('createCheckSeq++; ui.hideModal()') &&
	views.certificates.includes('seq !== editCheckSeq || !modalActive(editSaveBtn)') &&
	views.certificates.includes('createSeq !== createCheckSeq || !modalActive(createBtn)') &&
	views.certificates.includes("code === 'invalid_domain'") &&
	views.certificates.includes("code === 'invalid_source_ip' || code === 'invalid_dns_api'") &&
	views.certificates.includes("code === 'sign_failed' || code === 'internal_error'") &&
	views.certificates.includes('rate limited, or temporarily unavailable'),
	'DNS credential checks must ignore stale responses after closing the modal and map provider codes accurately');
assert.ok(views.certificates.includes("var title = _('DNS credential check failed')") &&
	views.certificates.includes("title = _('Invalid domain')") &&
	views.certificates.includes("title = _('Invalid value')") &&
	views.certificates.includes("ui.addNotification((provider ? provider + ': ' : '') + title") &&
	!views.certificates.includes("ui.addNotification(provider + ': ' + _('DNS credential check failed')"),
	'DNS credential error banners should use a code-specific title and avoid duplicated generic wording');
assert.ok(!views.backups.includes("Restoring...\'), [E('p'") &&
	views.backups.includes("ui.showModal(_('Confirm Restore')"),
	'backup restore confirmation should stay open until completion');
assert.ok(views.coreConfig.includes("ui.showModal(_('Confirm Save')") &&
	views.coreConfig.includes('saveCoreFileBtn.disabled = true'),
	'core config save confirmation should remain open while saving');
assert.ok(views.logs.includes('clearAllModalBtn.disabled = true') &&
	views.files.includes("document.body.classList.contains('modal-overlay-active')"),
	'clear-all and overwrite-upload dialogs should remain consistent');
assert.ok(views.nginxManagerCss.includes('.nm-log-filter-field > span') &&
	views.nginxManagerCss.includes('white-space: nowrap;'),
	'logs filter labels must not wrap vertically inside the action row');
assert.ok(views.logs.includes("var clearBtn = E('button', {\n\t\t\t'class': 'cbi-button cbi-button-negative'") &&
	views.logs.includes("var clearAllBtn = E('button', {\n\t\t\t'class': 'cbi-button cbi-button-negative'"),
	'logs clear actions should use native negative button styling');
assert.ok(views.logs.includes("E('div', { 'class': 'nm-log-output-header' }, [") &&
	views.nginxManagerCss.includes('.nm-log-output-header') &&
	views.nginxManagerCss.includes('font-variant-numeric: tabular-nums;'),
	'log size should sit beside the Log Output heading as compact metadata');
assert.ok(views.certificates.includes("E('div', { 'class': 'nm-dns-credentials' })") &&
	views.certificates.includes("'id': 'new-acme-dns-creds-container', 'class': 'nm-dns-credentials'") &&
	views.nginxManagerCss.includes('.cbi-value-field > .nm-dns-credentials'),
	'certificate DNS credential containers should stay full-width vertical stacks across themes');
assert.ok(views.overview.includes("E('details', { 'class': 'cbi-section nm-disclosure' }, [") &&
	views.overview.includes("E('summary', {}, _('Environment Detection'))") === false &&
	views.overview.includes("_('Environment Detection'),") &&
	views.overview.includes('data-nm-env-status') &&
	views.overview.includes("envSummaryStatus.textContent = '\\u26A0 ' + _('Missing') + ' (' + missing.length + ')'") &&
	views.overview.includes("envSummaryStatus.className = 'nm-env-status'") &&
	views.overview.includes("passed ? 'label success' : 'nm-env-missing'") &&
	views.overview.includes("E('strong', {}, '\\u26A0 ' + _('Missing') + ' (' + missing.length + ')')") &&
	views.overview.includes('envSection.open = true') &&
	views.overview.includes('callCheckEnv().then(renderEnvTable).catch(renderEnvError)') &&
	views.nginxManagerCss.includes('.cbi-section.nm-disclosure > summary'),
	'overview environment detection should use a native collapsed disclosure with failure surfacing');

console.log('rpc-error behaviour and zh_Hans coverage tests passed');
