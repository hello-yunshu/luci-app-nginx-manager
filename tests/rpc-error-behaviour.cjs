#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const moduleSource = fs.readFileSync(path.join(root, 'www/luci-static/resources/nginx-manager/rpc-error.js'), 'utf8');
const rpcSource = fs.readFileSync(path.join(root, 'root/usr/libexec/rpcd/nginx_manager'), 'utf8');
const poSource = fs.readFileSync(path.join(root, 'po/zh_Hans/nginx-manager.po'), 'utf8');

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
const po = poMsgids(poSource);

const staticErrors = new Set();
const errRe = /json_add_string "error" "([^"]*)"/g;
let match;
while ((match = errRe.exec(rpcSource))) {
	const value = match[1];
	if (value.includes('${')) continue;
	staticErrors.add(value);
}
for (const code of staticErrors) {
	assert.ok(po.has(code), 'missing zh_Hans msgid for RPC error: ' + code);
	assert.notEqual(po.get(code), '', 'empty zh_Hans msgstr for RPC error: ' + code);
}

const literalRe = /_\('((?:[^'\\]|\\.)*)'\)/g;
let lmatch;
while ((lmatch = literalRe.exec(moduleSource))) {
	const key = lmatch[1].replace(/\\'/g, "'");
	assert.ok(po.has(key), 'missing zh_Hans msgid for rpc-error UI string: ' + key);
	assert.notEqual(po.get(key), '', 'empty zh_Hans msgstr for rpc-error UI string: ' + key);
}

const views = {
	sites: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/sites.js'), 'utf8'),
	edit: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/site-edit.js'), 'utf8')
};
function paramsOf(source) {
	const m = source.match(/var callSetSite = rpc\.declare\(\{[\s\S]*?params:\s*\[([\s\S]*?)\],\s*expect/);
	assert.ok(m, 'callSetSite declaration not found');
	return m[1].split(',').map(s => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
}
const pSites = paramsOf(views.sites);
const pEdit = paramsOf(views.edit);
assert.deepEqual(pSites, pEdit, 'sites.js and site-edit.js callSetSite parameter orders drifted');
assert.ok(pEdit.includes('redirect_owner'), 'callSetSite params missing redirect_owner');

console.log('rpc-error behaviour and zh_Hans coverage tests passed');
