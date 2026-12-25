'use strict';
'require baseclass';

function fieldLabel(field) {
	switch (field) {
	case 'proxy_pass':
		return _('Backend Address');
	case 'grpc_pass':
		return _('gRPC Backend Address');
	case 'grpc_path':
		return _('gRPC Path');
	case 'root':
		return _('Root Directory');
	case 'redirect_target':
		return _('Redirect Target');
	case 'redirect_owner':
		return _('HTTP Redirect Owner');
	case 'redirect_http_port':
		return _('Redirect HTTP Port');
	case 'listen_addr':
		return _('Listen Address');
	case 'listen_port':
		return _('Listen Port');
	case 'server_name':
		return _('Domain');
	case 'ssl_cert':
		return _('SSL Certificate');
	case 'ssl_protocols':
		return _('SSL Protocols');
	case 'ssl_ciphers':
		return _('SSL Ciphers');
	case 'hsts_max_age':
		return _('HSTS Max Age');
	case 'proxy_type':
		return _('Proxy Type');
	case 'custom_server_block':
		return _('Custom Server Block Content');
	default:
		return field;
	}
}

function formatRpcError(result, fallback) {
	var code = result && result.error != null ? String(result.error).trim() : '';
	var detail = result && result.detail != null ? String(result.detail).trim() : '';
	var match, translated;

	if (!code)
		return detail || fallback || '';

	if (code === 'apply failed')
		return _('Apply failed') + (detail ? ': ' + detail : '');

	if (code === 'redirect_owner_conflict') {
		var owner = detail ? ': ' + detail : '';
		return _('Another site already owns the HTTP redirect for this domain and port') + owner;
	}

	match = code.match(/^invalid ([a-z0-9_]+)$/);
	if (match)
		return _('Invalid value') + ': ' + fieldLabel(match[1]);

	match = code.match(/^invalid ([a-z0-9_]+): timeout must be at least 5s$/);
	if (match)
		return _('Timeout must be at least 5 seconds') + ' (' + fieldLabel(match[1]) + ')';

	match = code.match(/^(?:certificate )?name conflicts with an existing ([a-z]+)(?: \(resolved to [^)]+\))?$/);
	if (match)
		return _('Name conflicts with an existing section') + ' (' + match[1] + ')';

	translated = _(code);
	if (translated && translated !== code)
		return translated + (detail ? ': ' + detail : '');
	if (detail)
		return code + ': ' + detail;
	return fallback || code;
}

return baseclass.extend({
	formatRpcError: formatRpcError
});