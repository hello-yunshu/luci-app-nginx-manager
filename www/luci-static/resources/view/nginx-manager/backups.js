'use strict';
// SPDX-License-Identifier: AGPL-3.0-only

'require view';
'require ui';
'require rpc';
'require nginx-manager/utils as utils';
'require nginx-manager/rpc-error as rpcError';

var callListBackups = rpc.declare({
	object: 'nginx_manager',
	method: 'list_backups',
	expect: {}
});

var callCreateBackup = rpc.declare({
	object: 'nginx_manager',
	method: 'create_backup',
	expect: {}
});

var callSetBackupSettings = rpc.declare({
	object: 'nginx_manager',
	method: 'set_backup_settings',
	params: ['max_backups'],
	expect: {}
});

var callRestoreBackup = rpc.declare({
	object: 'nginx_manager',
	method: 'restore_backup',
	params: ['id'],
	expect: {}
});

var callDiffBackup = rpc.declare({
	object: 'nginx_manager',
	method: 'diff_backup',
	params: ['id'],
	expect: {}
});

var callDeleteBackup = rpc.declare({
	object: 'nginx_manager',
	method: 'delete_backup',
	params: ['id'],
	expect: {}
});

return view.extend({
	load: function() {
		return callListBackups().catch(function(err) {
			console.error('nginx-manager: backups load failed', err);
			return { _loadError: err };
		});
	},

	render: function(data) {
		var backups = (data && data.backups) || [];
		var maxBackups = (data && data.max_backups) || '10';

		var page = E('div', { 'class': 'cbi-map' });

		utils.loadSharedCSS();

		if (data && data._loadError) {
			page.appendChild(E('h2', { 'name': 'content' }, _('Backups')));
			page.appendChild(utils.errorPanel(_('Unable to load backups'), _('Retry the page; if it keeps failing, check the service log.'), data._loadError));
			return utils.appendFooter(page, utils.FOOTER_OPTIONS);
		}

		page.appendChild(E('h2', { 'name': 'content' }, _('Backups')));

		var section = E('div', { 'class': 'cbi-section' });
		section.appendChild(E('h3', {}, _('Backup Management')));

		var settingsRow = E('div', {
			'class': 'cbi-value nm-backup-settings'
		}, [
			E('label', {
				'class': 'cbi-value-title',
				'for': 'backup-max-backups'
			}, _('Maximum Backups')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('input', {
					'id': 'backup-max-backups',
					'type': 'number',
					'class': 'cbi-input-text',
					'min': '1',
					'max': '100',
					'value': maxBackups
				}),
				E('button', {
					'class': 'cbi-button cbi-button-apply',
					'click': function() {
						var input = document.getElementById('backup-max-backups');
						var value = input ? input.value.trim() : '';

						if (!/^[0-9]+$/.test(value) || +value < 1 || +value > 100) {
							ui.addNotification(null, E('p', {}, _('Maximum backups must be between 1 and 100')), 'error');
							return;
						}

						callSetBackupSettings(value).then(function(result) {
							if (result && result.error) {
								ui.addNotification(null, E('p', {}, rpcError.formatRpcError(result)), 'error');
							} else {
								ui.addNotification(null, E('p', {}, _('Backup settings saved')), 'info');
							}
						});
					}
				}, _('Save'))
			])
		]);

		var createBtn = E('button', {
			'class': 'cbi-button cbi-button-apply nm-backup-create',
			'click': function() {
				callCreateBackup().then(function(result) {
					if (result && result.error) {
						ui.addNotification(null, E('p', {}, rpcError.formatRpcError(result)), 'error');
					} else {
						ui.addNotification(null, E('p', {}, _('Backup created')), 'info');
						setTimeout(function() { location.reload(); }, 500);
					}
				});
			}
		}, '\u271A ' + _('Create Backup'));

		section.appendChild(E('div', { 'class': 'nm-backup-controls' }, [ createBtn, settingsRow ]));

		if (backups.length === 0) {
			section.appendChild(E('div', {},
				_('No backups available.')));
			page.appendChild(section);
			return utils.appendFooter(page, utils.FOOTER_OPTIONS);
		}

		var table = E('table', { 'class': 'table' });
		var thead = E('thead');
		var headerRow = E('tr', { 'class': 'tr cbi-section-table-titles' });
		[_('Backup Time'), _('Source'), _('Actions')].forEach(function(title) {
			headerRow.appendChild(E('th', { 'class': 'th' }, title));
		});
		thead.appendChild(headerRow);
		table.appendChild(thead);

		var tbody = E('tbody');

		backups.forEach(function(backup) {
			var row = E('tr', { 'class': 'tr' });
			row.appendChild(E('td', { 'class': 'td', 'data-title': _('Backup Time') }, backup.timestamp || '-'));
			row.appendChild(E('td', { 'class': 'td', 'data-title': _('Source') }, backup.source || '-'));

			var actionsCell = E('td', { 'class': 'td nm-actions-cell', 'data-title': _('Actions') });
			var actions = E('div', { 'class': 'nm-actions' });

			actions.appendChild(E('button', {
				'class': 'cbi-button',
				'click': function() {
					callDiffBackup(backup.id).then(function(result) {
						var diffEditor = utils.createCodeEditor((result && result.diff) || _('No differences'), 'backup.diff', { readonly: true });
						ui.showModal(_('Compare with Current'), [
							diffEditor.container,
							E('div', { 'class': 'right' }, [
								E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Close'))
							])
						]);
					}).catch(function(err) {
						utils.showErrorModal(_('Error:'), rpcError.formatRpcError(null, (err && err.message) || String(err)));
					});
				}
			}, _('Compare')));

			actions.appendChild(E('button', {
				'class': 'cbi-button cbi-button-apply',
				'click': function() {
					var restoring = false;
					var restoreBtn = E('button', {
						'class': 'cbi-button cbi-button-apply',
						'click': function() {
							if (restoring)
								return;
							restoring = true;
							restoreBtn.disabled = true;
							utils.clearModalNotification();
							callRestoreBackup(backup.id).then(function(result) {
								if (result && result.error) {
									restoring = false;
									restoreBtn.disabled = false;
									ui.addNotification(null, E('p', {}, _('Restore failed') + ': ' + rpcError.formatRpcError(result)), 'error');
									return;
								}
								ui.hideModal();
								ui.addNotification(null, E('p', {}, _('Backup restored')), 'info');
								setTimeout(function() { location.reload(); }, 500);
							}).catch(function(err) {
								restoring = false;
								restoreBtn.disabled = false;
								ui.addNotification(null, E('p', {}, _('Restore failed') + ': ' + ((err && err.message) || err)), 'error');
							});
						}
					}, '\u21A9 ' + _('Restore'));
					ui.showModal(_('Confirm Restore'), [
						E('div', { 'class': 'alert-message warning' },
							_('Are you sure you want to restore this backup? A backup of the current configuration will be created first.')),
						E('div', { 'class': 'right' }, [
							E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
							restoreBtn
						])
					]);
				}
			}, '\u21A9 ' + _('Restore')));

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
							callDeleteBackup(backup.id).then(function(result) {
								if (result && result.error) {
									deleting = false;
									deleteBtn.disabled = false;
									ui.addNotification(null, E('p', {}, rpcError.formatRpcError(result)), 'error');
									return;
								}
								ui.hideModal();
								ui.addNotification(null, E('p', {}, _('Backup deleted')), 'info');
								setTimeout(function() { location.reload(); }, 500);
							}).catch(function(err) {
								deleting = false;
								deleteBtn.disabled = false;
								ui.addNotification(null, E('p', {}, rpcError.formatRpcError(null, (err && err.message) || String(err))), 'error');
							});
						}
					}, _('Delete'));
					ui.showModal(_('Confirm Delete'), [
						E('p', {}, _('Are you sure you want to delete this backup?')),
						E('div', { 'class': 'right' }, [
							E('button', { 'class': 'btn', 'click': function() { ui.hideModal(); } }, _('Cancel')),
							deleteBtn
						])
					]);
				}
			}, _('Delete')));

			actionsCell.appendChild(actions);
			row.appendChild(actionsCell);
			tbody.appendChild(row);
		});

		table.appendChild(tbody);
		section.appendChild(utils.makeScrollableTable(table));
		page.appendChild(section);

		utils.updateResponsiveTableSizing();
		return utils.appendFooter(page, utils.FOOTER_OPTIONS);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
