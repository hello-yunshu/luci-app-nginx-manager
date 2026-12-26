'use strict';
/* Real OpenWrt/LuCI screenshot matrix. Initial states need manual visual
 * review; this gate does not claim to cover all business interactions. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const base = process.env.NGINX_UI_BASE || 'http://127.0.0.1:18080';
const container = process.env.NGINX_UI_CONTAINER || 'nginx-ui-gate';
const password = process.env.NGINX_UI_PASSWORD || 'nginx-gate';
const output = process.env.NGINX_VISUAL_OUT || path.join(process.cwd(), 'real-luci-visual-evidence');
const language = process.env.NGINX_UI_LANG || 'en';
const routes = [
	{ path: 'overview', label: 'overview', title: ['Nginx Manager', 'Nginx 管理器'] },
	{ path: 'sites', label: 'sites', title: ['Sites', '站点'] },
	{ path: 'sites/edit', label: 'site-edit', title: ['Add Site', '添加站点'] },
	{ path: 'certificates', label: 'certificates', title: ['Certificates', '证书'] },
	{ path: 'files', label: 'files', title: ['Files', '文件'] },
	{ path: 'core-config', label: 'core-config', title: ['Core Config', '核心配置'] },
	{ path: 'backups', label: 'backups', title: ['Backups', '备份'] },
	{ path: 'logs', label: 'logs', title: ['Logs', '日志'] }
];
const languageIndex = language === 'en' ? 0 : language === 'zh_cn' ? 1 : -1;
if (languageIndex < 0) throw new Error('Unsupported NGINX_UI_LANG: ' + language);
const commonWidths = [320, 360, 375, 390, 430, 640, 768, 1024, 1280, 1440, 1920];
const breakpoints = [576, 600, 700, 768, 900, 991, 1048, 1319];
const widths = [...new Set([...commonWidths, ...breakpoints.flatMap(w => [w - 1, w, w + 1])])].sort((a, b) => a - b);
const shortViewports = [{ width: 320, height: 568 }, { width: 568, height: 320 }];
const themes = [
	{ id: 'bootstrap-default-light', media: 'bootstrap', theme: 'bootstrap', colorScheme: 'light', dark: 'false' },
	{ id: 'bootstrap-default-dark', media: 'bootstrap', theme: 'bootstrap', colorScheme: 'dark', dark: 'true' },
	{ id: 'bootstrap-light', media: 'bootstrap', theme: 'bootstrap-light', colorScheme: 'light', dark: 'false' },
	{ id: 'bootstrap-dark', media: 'bootstrap', theme: 'bootstrap-dark', colorScheme: 'dark', dark: 'true' },
	{ id: 'aurora-light', media: 'aurora', theme: 'aurora', colorScheme: 'light', dark: 'false', aurora: 'light' },
	{ id: 'aurora-dark', media: 'aurora', theme: 'aurora', colorScheme: 'dark', dark: 'true', aurora: 'dark' }
];
const themeSet = process.env.LUCI_UI_THEME_SET || 'all';
if (!['all', 'bootstrap-only'].includes(themeSet)) throw new Error('Unsupported LUCI_UI_THEME_SET: ' + themeSet);
const themeCandidates = themeSet === 'bootstrap-only' ? themes.filter(theme => !theme.id.startsWith('aurora-')) : themes;
if (themeCandidates.length !== (themeSet === 'all' ? 6 : 4)) throw new Error('Unexpected theme count for LUCI_UI_THEME_SET=' + themeSet);
const smokeOnly = process.env.NGINX_UI_SMOKE_ONLY === '1';
const smokeRoutePaths = ['overview', 'sites', 'sites/edit', 'files', 'logs'];
const selectedRoutes = smokeOnly ? routes.filter(route => smokeRoutePaths.includes(route.path)) : routes;
const smokeThemeId = themeSet === 'bootstrap-only' ? 'bootstrap-default-light' : 'aurora-light';
const selectedThemes = smokeOnly ? themeCandidates.filter(theme => theme.id === smokeThemeId) : themeCandidates;
const selectedWidths = smokeOnly ? [320, 1280] : widths;
const selectedShortViewports = smokeOnly ? [] : shortViewports;
const report = {
	schemaVersion: 1, sha: process.env.GITHUB_SHA || 'unknown',
	environment: 'OpenWrt 24.10.8 rootfs with LuCI, uhttpd, rpcd, nginx and Chromium',
	language, mode: smokeOnly ? 'pr-smoke' : 'full-matrix', routes: selectedRoutes.map(r => r.path),
	widths: selectedWidths, shortViewports: selectedShortViewports,
	themeSet, themes: selectedThemes.map(theme => theme.id),
	playwrightVersion: JSON.parse(fs.readFileSync(path.join(path.dirname(require.resolve('playwright')), 'package.json'), 'utf8')).version,
	method: `Initial route state; all registered views; breakpoint-adjacent and common CSS widths; short portrait and landscape; selected theme set: ${themeSet}.`,
	dataScenario: 'Two disposable managed sites (enabled and disabled), one missing certificate, one backup fixture, plus files/core configuration/log states.',
	notCovered: ['manual visual review', 'business interactions and confirmed mutation flows', 'valid certificate/ACME success and full backup-restore lifecycle', 'installed router behavior'], matrixStatus: 'PENDING', rows: [], scenarios: [], errors: []
};
fs.mkdirSync(output, { recursive: true });
const expectedRows = selectedThemes.length * ((selectedWidths.length + selectedShortViewports.length) * selectedRoutes.length + 1);
if (!smokeOnly && expectedRows !== (themeSet === 'all' ? 1734 : 1156))
	throw new Error('Unexpected full matrix row count for LUCI_UI_THEME_SET=' + themeSet + ': ' + expectedRows);
report.rowsPerTheme = (selectedWidths.length + selectedShortViewports.length) * selectedRoutes.length + 1;
report.expectedRows = expectedRows;

function shell(command) {
	return execFileSync('docker', ['exec', container, 'sh', '-c', command], { encoding: 'utf8' }).trim();
}

async function smoke(page) {
	const smokeErrors = [];
	const failures = [];
	let ubusUnreachable = false;
	const onPageError = function(e) { smokeErrors.push('PAGE_ERROR ' + e.message); };
	const onConsole = function(m) { if (m.type() === 'error') smokeErrors.push('CONSOLE ' + m.text()); };
	page.on('pageerror', onPageError);
	page.on('console', onConsole);
	try {
		for (const route of selectedRoutes) {
			smokeErrors.length = 0;
			const url = base + '/cgi-bin/luci/admin/services/nginx-manager/' + route.path;
			let waitError = null;
			await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
				.catch(function(err) { waitError = err.message; });
			if (!waitError) {
				try {
					await page.waitForFunction(function() {
						var main = document.querySelector('#maincontent');
						if (document.querySelector('input[name="luci_password"]')) return true;
						if (!main) return false;
						var text = main.innerText || '';
						return text.trim().length > 10 && !/Loading view|加载视图/.test(text);
					}, null, { timeout: 15000 });
				} catch (e) {
					waitError = e.message;
				}
			}
			const info = await page.evaluate(function() {
				var main = document.querySelector('#maincontent');
				return {
					url: location.href,
					title: document.title,
					hasMain: !!main,
					loginForm: !!document.querySelector('input[name="luci_password"]'),
					text: (main || document.body).innerText.slice(0, 300)
				};
			}).catch(function(err) { return { url: url, evaluateError: String(err) }; });
			console.log('SMOKE ' + route.path + ' ' + JSON.stringify(info));
			if (waitError) console.log('SMOKE_WAIT ' + route.path + ' ' + JSON.stringify({ error: waitError }));
			if (smokeErrors.length) console.log('SMOKE_ERRORS ' + route.path + ' ' + JSON.stringify(smokeErrors.slice(-10)));
			if (waitError || !info.hasMain || info.loginForm || /Loading view|加载视图/.test(info.text || '')) {
				const diag = await page.evaluate(async function() {
					var result = { html: '', viewStatus: '', viewLength: 0, hasL: typeof window.L };
					if (window.L) {
						result.loaded = window.L.loaded;
						result.preload = (window.L.env && window.L.env.preload) || null;
						result.requestpath = (window.L.env && window.L.env.requestpath) || null;
					}
					result.resources = performance.getEntriesByType('resource').map(function(e) { return e.name; }).filter(function(n) { return n.indexOf('/luci-static/') >= 0; }).slice(-20);
					if (window.L && window.L.env) {
						result.ubuspath = window.L.env.ubuspath;
						var controller = new AbortController();
						var timer = setTimeout(function() { controller.abort(); }, 5000);
						try {
							var response = await fetch(window.L.env.ubuspath, {
								method: 'POST',
								headers: { 'Content-Type': 'application/json' },
								body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'list', params: [] }),
								signal: controller.signal
							});
							result.ubusStatus = response.status;
						} catch (e) { result.ubusStatus = String(e); }
						clearTimeout(timer);
					}
					var main = document.querySelector('#maincontent');
					if (main) result.html = main.innerHTML.slice(0, 500);
					try {
						var response = await fetch('/luci-static/resources/view/nginx-manager/overview.js');
						result.viewStatus = response.status;
						result.viewLength = (await response.text()).length;
					} catch (e) { result.viewStatus = String(e); }
					return result;
				}).catch(function(err) { return { evaluateError: String(err) }; });
				if (diag.ubusStatus != null && !/^[0-9]+$/.test(String(diag.ubusStatus))) ubusUnreachable = true;
				console.log('SMOKE_DIAG ' + route.path + ' ' + JSON.stringify(diag));
				fs.mkdirSync(output, { recursive: true });
				await page.screenshot({ path: path.join(output, 'smoke-failure-' + route.label + '.png'), fullPage: true }).catch(function() {});
				fs.writeFileSync(path.join(output, 'smoke-failure-' + route.label + '.html'), await page.content());
				console.log('SMOKE_FAIL ' + route.path + ' ' + JSON.stringify(info) + ' ' + JSON.stringify(smokeErrors.slice(-10)));
				failures.push({ route: route.path, info: info, waitError: waitError, errors: smokeErrors.slice(-10), diag: diag });
			}
		}
	} finally {
		page.off('pageerror', onPageError);
		page.off('console', onConsole);
	}
	const drifted = failures.length === selectedRoutes.length && ubusUnreachable;
	if (failures.length) {
		report.errors.push({ smoke: true, environmentDrift: drifted, failures: failures });
		if (drifted) {
			let packages = '';
			try {
				packages = shell("opkg list-installed | grep -E '^(luci-base|luci-theme-bootstrap|luci-theme-aurora|uhttpd|rpcd|ubus|ubusd) ' || true");
			} catch (e) { packages = 'unavailable: ' + e.message; }
			report.matrixStatus = 'NOT VERIFIED';
			console.log('ENV_DRIFT LuCI UI environment drift detected: ' + JSON.stringify({
				reason: 'all smoke routes stuck loading and /ubus/ unreachable',
				packages: packages,
				diagnostics: failures.map(function(f) { return { route: f.route, waitError: f.waitError, diag: f.diag }; })
			}));
		}
	}
	return { failures: failures.length, drifted: drifted };
}

async function login(page) {
	await page.goto(base + '/cgi-bin/luci/', { waitUntil: 'domcontentloaded' });
	const username = page.locator('input[name="luci_username"]');
	if (await username.count()) {
		// The bootstrap theme keeps the sysauth form inside a hidden section and
		// renders the real login UI from JS. Submitting the hidden form is fine,
		// but the navigation has to finish before the session cookie exists;
		// otherwise the first page.goto() aborts the login POST and every later
		// request lands on the login page again.
		const navigation = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(function() {});
		if (await username.isVisible().catch(() => false)) {
			await username.fill('root');
			await page.locator('input[name="luci_password"]').fill(password);
			const submit = page.locator('button[type="submit"], input[type="submit"]').first();
			if (await submit.count()) await submit.click();
			else await page.locator('input[name="luci_password"]').press('Enter');
		}
		else {
			await page.evaluate(function(credentials) {
				var form = document.querySelector('form');
				if (!form) return;
				var user = form.querySelector('input[name="luci_username"]');
				var pass = form.querySelector('input[name="luci_password"]');
				if (!user || !pass) return;
				user.value = credentials.user;
				pass.value = credentials.password;
				form.submit();
			}, { user: 'root', password: password });
		}
		await navigation;
	}
	await page.waitForTimeout(500);

	// Verify the session before running the matrix: with an unauthenticated
	// session every route would otherwise burn 20 seconds and look like a
	// rendering regression.
	await page.goto(base + '/cgi-bin/luci/admin/services/nginx-manager/overview', { waitUntil: 'domcontentloaded', timeout: 30000 });
	if (await page.locator('input[name="luci_password"]').count()) throw new Error('LuCI login failed');
}

async function capture(page, theme, route, width, height, label, checkTitle = true) {
	const suffix = height === 900 ? `${width}` : `${width}x${height}`;
	const file = path.join(output, `${theme.id}-${suffix}-${label}.png`);
	const errors = [];
	const onConsole = m => { if (m.type() === 'error') errors.push(m.text()); };
	const onPageError = e => errors.push('PAGE_ERROR ' + e.message);
	page.on('console', onConsole); page.on('pageerror', onPageError);
	let metrics = null, navigationError = null;
	try {
		await page.setViewportSize({ width, height });
		const url = base + '/cgi-bin/luci/admin/services/nginx-manager' + (route ? '/' + route.path : '');
		await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
		await page.waitForFunction(() => {
			const main = document.querySelector('#maincontent');
			return main && main.innerText.trim().length > 10 && !/Loading view|加载视图/.test(main.innerText);
		}, null, { timeout: 20000 });
		await page.waitForTimeout(450);
		let horizontalScrollKeyboard = true;
		const scrollWrapperIndexes = await page.locator('#maincontent .nm-table-scroll').evaluateAll(wrappers =>
			wrappers.map((wrapper, index) => wrapper.scrollWidth > wrapper.clientWidth + 1 ? index : -1).filter(index => index >= 0)
		);
		for (const index of scrollWrapperIndexes) {
			const wrapper = page.locator('#maincontent .nm-table-scroll').nth(index);
			await wrapper.focus();
			await page.keyboard.press('ArrowRight');
			const movedRight = await wrapper.evaluate(el => el.scrollLeft > 0);
			await page.keyboard.press('ArrowLeft');
			const movedLeft = await wrapper.evaluate(el => el.scrollLeft === 0);
			horizontalScrollKeyboard = movedRight && movedLeft && horizontalScrollKeyboard;
			await wrapper.evaluate(el => { el.scrollLeft = 0; });
		}
		await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
		metrics = await page.evaluate(({ media, viewId, width, horizontalScrollKeyboard }) => {
			const root = document.documentElement, main = document.querySelector('#maincontent');
			const h = main && main.querySelector('h2[name="content"], .view h2, h2');
			const active = document.querySelector('#maincontent #tabmenu .active a, #maincontent #tabmenu a[aria-current="page"]');
			const resources = Array.from(document.querySelectorAll('link[href],script[src]')).map(el => el.href || el.src);
			const truncated = Array.from((main || document).querySelectorAll('*')).filter(el => {
				if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.closest('.cbi-dropdown, #tabmenu')) return false;
				const css = getComputedStyle(el);
				return css.whiteSpace === 'nowrap' && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2;
			}).slice(0, 8).map(el => ({ tag: el.tagName, text: (el.innerText || '').trim().slice(0, 80) }));
			const activeRect = active && active.getBoundingClientRect();
			const routeTabLinks = Array.from(document.querySelectorAll('#tabmenu ul.tabs a'));
			const routeTabRects = routeTabLinks.map(link => {
				const rect = link.getBoundingClientRect();
				return rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.right <= innerWidth + 1;
			});
			const detailTables = viewId === 'overview' ? Array.from(main ? main.querySelectorAll('table.nm-overview-detail-table') : []) : null;
			const overviewStatsGrid = viewId === 'overview' && main ? main.querySelector('.nm-stats-grid') : null;
			const overviewStatusBanner = overviewStatsGrid && overviewStatsGrid.previousElementSibling;
			const overviewControlSectionForStats = overviewStatsGrid && overviewStatsGrid.nextElementSibling;
			const overviewStatsTopGap = overviewStatsGrid && overviewStatusBanner
				? Math.round(overviewStatsGrid.getBoundingClientRect().top - overviewStatusBanner.getBoundingClientRect().bottom) : null;
			const overviewStatsBottomGap = overviewStatsGrid && overviewControlSectionForStats
				? Math.round(overviewControlSectionForStats.getBoundingClientRect().top - overviewStatsGrid.getBoundingClientRect().bottom) : null;
			const overviewStatsGapDelta = overviewStatsTopGap == null || overviewStatsBottomGap == null
				? null : Math.abs(overviewStatsTopGap - overviewStatsBottomGap);
			const overviewControlSection = viewId === 'overview' && main
				? main.querySelector('.nm-overview-control-section') : null;
			const visibleTextRect = (element, edge) => {
				if (!element) return null;
				const range = document.createRange();
				range.selectNodeContents(element);
				const rects = Array.from(range.getClientRects());
				if (!rects.length) return null;
				const rect = edge === 'bottom' ? rects[rects.length - 1] : rects[0];
				return edge === 'bottom' ? rect.bottom : rect.top;
			};
			const overviewFirstStatValue = overviewStatsGrid && overviewStatsGrid.querySelector('.nm-stat-value');
			const overviewStatLabels = overviewStatsGrid ? Array.from(overviewStatsGrid.querySelectorAll('.nm-stat-label')) : [];
			const overviewLastStatLabel = overviewStatLabels.length ? overviewStatLabels[overviewStatLabels.length - 1] : null;
			const overviewControlHeading = overviewControlSection && overviewControlSection.querySelector('h3');
			const overviewStatsVisibleTopGap = overviewStatsGrid && overviewStatusBanner && overviewFirstStatValue
				? Math.round(visibleTextRect(overviewFirstStatValue, 'top') - overviewStatusBanner.getBoundingClientRect().bottom) : null;
			const overviewStatsVisibleBottomGap = overviewStatsGrid && overviewLastStatLabel && overviewControlHeading
				? Math.round(visibleTextRect(overviewControlHeading, 'top') - visibleTextRect(overviewLastStatLabel, 'bottom')) : null;
			const overviewStatsVisibleGapDelta = overviewStatsVisibleTopGap == null || overviewStatsVisibleBottomGap == null
				? null : Math.abs(overviewStatsVisibleTopGap - overviewStatsVisibleBottomGap);
			const overviewControlNext = overviewControlSection && overviewControlSection.nextElementSibling;
			const overviewControlGap = overviewControlSection && overviewControlNext
				? Math.round(overviewControlNext.getBoundingClientRect().top - overviewControlSection.getBoundingClientRect().bottom)
				: null;
			const responsiveTableOverflow = Array.from(main ? main.querySelectorAll('.nm-table-scroll') : [])
				.filter(wrapper => wrapper.scrollWidth > wrapper.clientWidth + 1).length;
			const responsiveTableLayouts = Array.from(main ? main.querySelectorAll('.nm-table-scroll > table.table') : []).map(table => {
				const titleRow = table.querySelector('thead tr.cbi-section-table-titles');
				const nativeCards = getComputedStyle(table).display !== 'table' ||
					(titleRow && getComputedStyle(titleRow).display === 'none');
				const headersStatic = Array.from(table.querySelectorAll('thead th')).every(th =>
					getComputedStyle(th).position !== 'sticky');

				return {
					nativeCards: !!nativeCards,
					headersStatic,
					intrinsicWidth: table.classList.contains('nm-table-intrinsic-width')
				};
			});
			const responsiveTableStickyHeaders = responsiveTableLayouts.filter(layout => !layout.headersStatic).length;
			const responsiveTableSizingMismatch = responsiveTableLayouts.filter(layout =>
				width >= 601 && width <= 900 ? layout.nativeCards === layout.intrinsicWidth : layout.intrinsicWidth
			).length;
			const scrollRegions = Array.from(main ? main.querySelectorAll('.nm-table-scroll') : []);
			const scrollRegionsAccessible = scrollRegions.every(wrapper => wrapper.scrollWidth <= wrapper.clientWidth + 1 ||
				(wrapper.tabIndex >= 0 && wrapper.getAttribute('role') === 'region' && !!wrapper.getAttribute('aria-label')));
			const overviewRowsAccessible = detailTables ? detailTables.length === 2 && detailTables.every(table => {
				const rows = Array.from(table.querySelectorAll('tr'));
				return rows.length > 0 && rows.every(row => {
					const heading = row.querySelector('th.th');
					return heading && heading.getAttribute('scope') === 'row' && !row.querySelector('td.td[data-title]');
				});
			}) : null;
			const logFilterFields = Array.from(main ? main.querySelectorAll('.nm-log-filter-field') : []).map(field => ({
				label: (field.querySelector('span') && field.querySelector('span').textContent || '').trim(),
				controls: field.querySelectorAll('select, input').length
			}));
			const logFilterControls = main && main.querySelector('.nm-log-filter-controls');
			const logActionControls = main && main.querySelector('.nm-log-action-controls');
			const logControlsGap = logFilterControls && logActionControls
				? Math.round(logActionControls.getBoundingClientRect().top - logFilterControls.getBoundingClientRect().bottom)
				: null;
			const backupControls = main && main.querySelector('.nm-backup-controls');
			const backupContent = backupControls && backupControls.nextElementSibling;
			const backupControlsGap = backupControls && backupContent
				? Math.round(backupContent.getBoundingClientRect().top - backupControls.getBoundingClientRect().bottom)
				: null;
			const logOutput = main && main.querySelector('.nm-log-area');
			const logSize = main && main.querySelector('.nm-log-size');
			const fileHeader = viewId === 'files' && main && main.querySelector('.nm-file-table thead tr');
			const fileStatus = viewId === 'files' && main && main.querySelector('#nm-file-status');
			const fileTable = viewId === 'files' && main && main.querySelector('.nm-file-table');
			const fileRows = viewId === 'files' && main ? Array.from(main.querySelectorAll('.nm-file-table tbody > .nm-file-row')) : [];
			const fileMobileCompact = viewId === 'files' && innerWidth <= 600
				? fileRows.length > 0 && fileRows.every(row => {
					const type = row.querySelector('.nm-file-type');
					const actions = row.querySelector('.nm-actions');
					const actionLabel = row.querySelector('.nm-actions-cell');
					const actionLabelStyle = actionLabel && getComputedStyle(actionLabel, '::before');
					return getComputedStyle(row).display === 'grid' && type && getComputedStyle(type).display === 'none' &&
						actions && actions.scrollWidth <= actions.clientWidth + 1 &&
						actionLabelStyle && actionLabelStyle.float === 'none' && actionLabelStyle.whiteSpace === 'nowrap' &&
						actionLabelStyle.textOverflow === 'clip' && actionLabelStyle.overflow === 'visible' &&
						actionLabelStyle.maxWidth === 'none';
				})
				: viewId === 'files' ? true : null;
			const siteEditBack = viewId === 'site-edit' && main && main.querySelector('.ys-actions button:last-child');
			const footer = document.querySelector('.ys-tool-footer');
			const footerMark = footer && footer.querySelector('.ys-tool-footer-mark');
			const footerSocial = footer && footer.querySelector('.ys-tool-footer-link.github');
			const footerLabel = footerSocial && footerSocial.querySelector('.ys-tool-footer-link-label');
			const footerCssFresh = resources.some(src => src.includes('nginx-manager.css') && /[?&]ui=[^&]*footer-pm-match-[0-9]+/.test(src));
			const footerMarkHeight = footerMark ? footerMark.getBoundingClientRect().height : null;
			const footerSocialRect = footerSocial && footerSocial.getBoundingClientRect();
			const footerLabelRect = footerLabel && footerLabel.getBoundingClientRect();
			const footerSocialBg = footerSocial && getComputedStyle(footerSocial, '::before');
			const footerMatchesPm = !!(footerMarkHeight && footerSocialRect && footerLabelRect && footerSocialBg &&
				Math.abs(parseFloat(footerSocialBg.height) - footerMarkHeight) <= 1 &&
				footerSocialBg.left === '0px' && footerSocialBg.right === '0px' &&
				footerSocialBg.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
				getComputedStyle(footerSocial).backgroundColor === 'rgba(0, 0, 0, 0)' &&
				footerLabelRect.left >= footerSocialRect.left && footerLabelRect.right <= footerSocialRect.right + 1);
			const outputLabelId = logOutput && logOutput.getAttribute('aria-labelledby');
			return {
				heading: h ? h.textContent.trim() : '', hasMain: !!main,
				mainLength: (main && main.innerText || '').trim().length,
				loading: !!(main && /Loading view|加载视图/.test(main.innerText)),
				darkMode: root.getAttribute('data-darkmode'), scrollWidth: root.scrollWidth, width: innerWidth,
				overflow: root.scrollWidth > innerWidth + 1,
				activeTabVisible: !activeRect || (activeRect.left >= -1 && activeRect.right <= innerWidth + 1),
				routeTabs: { count: routeTabLinks.length, visibleCount: routeTabRects.filter(Boolean).length },
				themeLoaded: resources.some(src => src.includes('/luci-static/' + media + '/')),
				pluginCssLoaded: resources.some(src => src.includes('nginx-manager/nginx-manager.css')),
				footerCssFresh,
				footerMatchesPm,
				responsiveTableOverflow,
				responsiveTableLayouts,
				responsiveTableStickyHeaders,
				responsiveTableSizingMismatch,
				scrollRegionsAccessible,
				horizontalScrollKeyboard,
				fileHeaderNative: viewId === 'files' ? !!(fileHeader && fileHeader.classList.contains('cbi-section-table-titles')) : null,
				fileHeaderVisible: viewId === 'files' && fileHeader ? getComputedStyle(fileHeader).display !== 'none' : null,
				fileMobileCompact,
				fileMobileRowCount: viewId === 'files' ? fileRows.length : null,
				fileStatusGrouped: viewId === 'files' ? !!(fileStatus && fileTable && fileStatus.closest('.cbi-section') === fileTable.closest('.cbi-section')) : null,
				fileStatusAccessible: viewId === 'files' ? !!(fileStatus && fileTable && fileStatus.getAttribute('role') === 'status' && fileStatus.getAttribute('aria-live') === 'polite' && (fileTable.getAttribute('aria-describedby') || '').split(/\s+/).includes('nm-file-status')) : null,
				fileStatusEmpty: viewId === 'files' && fileStatus ? !fileStatus.textContent.trim() : null,
				overviewRowsAccessible,
				overviewStatsTopGap,
				overviewStatsBottomGap,
				overviewStatsGapDelta,
				overviewStatsVisibleTopGap,
				overviewStatsVisibleBottomGap,
				overviewStatsVisibleGapDelta,
				overviewControlGap,
				logFilterFields: viewId === 'logs' ? logFilterFields : null,
				logControlsGap: viewId === 'logs' ? logControlsGap : null,
				backupControlsGap: viewId === 'backups' ? backupControlsGap : null,
				logOutput: viewId === 'logs' && logOutput ? {
					state: ['is-empty', 'is-error', 'is-loading'].find(name => logOutput.classList.contains(name)) || 'content',
					height: Math.round(logOutput.getBoundingClientRect().height),
					labelled: !!(outputLabelId && document.getElementById(outputLabelId)),
					filterPlaceholder: (main.querySelector('.nm-log-filter-field input') || {}).placeholder || ''
				} : null,
				logSizeStatus: viewId === 'logs' && logSize ? {
					labelled: logSize.getAttribute('role') === 'status' && logSize.getAttribute('aria-live') === 'polite' && /^(Log size|日志大小)$/.test(logSize.getAttribute('aria-label') || ''),
					inOutputSection: !!(logOutput && logSize.closest('.cbi-section') === logOutput.closest('.cbi-section')),
					outsideActionGroup: !!(logActionControls && !logActionControls.contains(logSize)),
					text: (logSize.textContent || '').trim()
				} : null,
				siteEditBackDestructive: viewId === 'site-edit' ? !!(siteEditBack && /cbi-button-(reset|negative)/.test(siteEditBack.className)) : null,
				truncated
			};
		}, { media: theme.media, viewId: route && route.label, width, horizontalScrollKeyboard });
		await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
		if (height < 900) {
			const viewportFile = file.replace(/\.png$/, '-viewport.png');
			await page.screenshot({ path: viewportFile, fullPage: false, animations: 'disabled' });
			var viewportScreenshot = path.basename(viewportFile);
		}
	} catch (error) { navigationError = error.message; }
	finally { page.off('console', onConsole); page.off('pageerror', onPageError); }
	const failures = [];
	if (navigationError) failures.push('navigation-or-render: ' + navigationError);
	if (metrics) {
		if (!metrics.hasMain || metrics.mainLength < 10 || metrics.loading) failures.push('blank-or-loading-view');
		if (!metrics.themeLoaded) failures.push('theme-assets-not-loaded');
		if (!metrics.pluginCssLoaded) failures.push('plugin-css-not-loaded');
		if (!metrics.footerCssFresh || !metrics.footerMatchesPm) failures.push('footer-not-matched-to-performance-manager');
		if (metrics.overflow) failures.push('horizontal-overflow');
		if (width <= 600 && metrics.responsiveTableOverflow) failures.push('mobile-table-overflow');
		if (metrics.responsiveTableSizingMismatch) failures.push('responsive-table-sizing-overrides-native-layout');
		if (metrics.responsiveTableStickyHeaders) failures.push('sticky-header-overlaps-scrollable-table-rows');
		if (!metrics.scrollRegionsAccessible) failures.push('horizontal-scroll-region-is-not-accessible');
		if (!metrics.horizontalScrollKeyboard) failures.push('horizontal-table-scroll-is-not-keyboard-operable');
		if (!metrics.activeTabVisible) failures.push('active-tab-outside-visible-strip');
		if (metrics.routeTabs.count && metrics.routeTabs.visibleCount !== metrics.routeTabs.count) failures.push('route-tab-outside-visible-strip');
		if (route && route.label === 'files' && (!metrics.fileHeaderNative || (width <= 600 && metrics.fileHeaderVisible))) failures.push('mobile-file-table-header-not-native');
		if (route && route.label === 'files' && metrics.fileMobileRowCount < 14) failures.push('14-entry-file-list-fixture-not-loaded');
		if (route && route.label === 'files' && width <= 600 && !metrics.fileMobileCompact) failures.push('mobile-file-list-not-compact-or-actions-overflow');
		if (route && route.label === 'files' && (!metrics.fileStatusGrouped || !metrics.fileStatusAccessible || !metrics.fileStatusEmpty)) failures.push('file-list-status-not-cleared-after-load');
		if (route && route.label === 'logs') {
			if (!metrics.logFilterFields || metrics.logFilterFields.length !== 4 || metrics.logFilterFields.some(field => field.controls !== 1)) failures.push('log-filter-label-control-pairing');
			if (metrics.logControlsGap == null || metrics.logControlsGap < 12) failures.push('log-filter-actions-are-too-close');
			if (!metrics.logOutput || !metrics.logOutput.labelled || metrics.logOutput.filterPlaceholder) failures.push('log-output-labeling-or-redundant-placeholder');
			if (!metrics.logSizeStatus || !metrics.logSizeStatus.labelled || !/Log size:|日志大小：/.test(metrics.logSizeStatus.text)) failures.push('log-size-status-not-labeled');
			if (!metrics.logSizeStatus || !metrics.logSizeStatus.inOutputSection || !metrics.logSizeStatus.outsideActionGroup) failures.push('log-size-status-not-grouped-with-output');
			if (metrics.logOutput && ['is-empty', 'is-error'].includes(metrics.logOutput.state) && metrics.logOutput.height > 192) failures.push('log-empty-error-state-not-compact');
		}
		if (route && route.label === 'backups' && (metrics.backupControlsGap == null || metrics.backupControlsGap < 12)) failures.push('backup-controls-content-are-too-close');
		if (route && route.label === 'overview') {
			if (metrics.overviewRowsAccessible !== true) failures.push('overview-detail-rows-duplicate-or-unlabeled');
			if (metrics.overviewControlGap == null || metrics.overviewControlGap < 16) failures.push('overview-controls-too-close-to-service-information');
		}
		if (route && route.label === 'site-edit' && metrics.siteEditBackDestructive !== false) failures.push('back-navigation-styled-as-destructive');
		if (metrics.truncated.length) failures.push('truncated-non-dropdown-text');
		if (metrics.darkMode !== theme.dark) failures.push('theme-dark-mode-mismatch');
		if (checkTitle && metrics.heading !== route.title[languageIndex]) failures.push('wrong-view-heading: ' + metrics.heading);
	}
	if (errors.length) failures.push('browser-errors');
	const row = {
		theme: theme.id, language,
		route: 'admin/services/nginx-manager' + (route ? '/' + route.path : ''),
		view: label, viewport: `${width}x${height}`, result: failures.length ? 'FAIL' : 'PASS',
		failures, metrics, screenshot: path.basename(file), viewportScreenshot: typeof viewportScreenshot === 'undefined' ? undefined : viewportScreenshot, errors: errors.slice(0, 8)
	};
	report.rows.push(row);
	if (report.rows.length % 100 === 0) console.log('PROGRESS ' + report.rows.length + '/' + expectedRows);
	if (failures.length) report.errors.push({ route: row.route, theme: theme.id, viewport: row.viewport, failures, errors: errors.slice(0, 8) });
	fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
	console.log(`${row.result} ${theme.id} ${row.viewport} ${label}${failures.length ? ' -- ' + failures.join(', ') : ''}`);
}

async function editExistingSiteListenAddrScenario(browser) {
	const scenario = { name: 'edit-existing-site-listen-addr', result: 'FAIL', details: {} };
	const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	async function notifications() {
		return page.evaluate(function() {
			return Array.from(document.querySelectorAll('.alert-message, .notification'))
				.map(function(el) { return (el.innerText || '').trim(); })
				.filter(Boolean).slice(-8);
		}).catch(function() { return []; });
	}
	try {
		await login(page);
		const editUrl = base + '/cgi-bin/luci/admin/services/nginx-manager/sites/edit/ui_gate_site_enabled';
		await page.goto(editUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
		await page.waitForSelector('#opt-listen_addr', { timeout: 15000 });
		await page.waitForFunction(function() {
			var input = document.getElementById('opt-name');
			return input && input.value === 'demo_reverse_proxy';
		}, null, { timeout: 15000 });
		scenario.details.heading = await page.evaluate(function() {
			var heading = document.querySelector('#maincontent h2');
			return heading ? heading.innerText.trim() : '';
		});
		await page.locator('#opt-listen_addr').fill('127.0.0.1');
		const saveButton = page.locator('button.cbi-button-apply').filter({ hasText: /^\s*(Save|保存)\s*$/ }).first();
		if (!(await saveButton.count())) throw new Error('Save button not found');
		await saveButton.click();
		let persisted = '';
		for (let i = 0; i < 30; i++) {
			persisted = shell('uci -q get nginx_manager.ui_gate_site_enabled.listen_addr || true');
			if (persisted === '127.0.0.1') break;
			await page.waitForTimeout(500);
		}
		let generated = '';
		for (let i = 0; i < 20; i++) {
			generated = shell("grep -q 'listen 127.0.0.1:8080;' /etc/nginx/conf.d/luci-manager/sites/ui_gate_site_enabled.conf 2>/dev/null && echo ok || echo missing");
			if (generated === 'ok') break;
			await page.waitForTimeout(500);
		}
		await page.goto(editUrl, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(function() {});
		await page.waitForSelector('#opt-listen_addr', { timeout: 15000 });
		const rendered = await page.locator('#opt-listen_addr').inputValue();
		scenario.details = Object.assign(scenario.details, {
			persistedListenAddr: persisted,
			generatedConfig: generated,
			renderedListenAddr: rendered,
			notifications: await notifications()
		});
		if (persisted !== '127.0.0.1') throw new Error('listen_addr was not persisted: ' + persisted);
		if (generated !== 'ok') throw new Error('generated site config is missing listen 127.0.0.1:8080');
		if (rendered !== '127.0.0.1') throw new Error('reopened edit page did not render saved listen_addr: ' + rendered);
		scenario.result = 'PASS';
	} catch (error) {
		scenario.details.error = error.message;
		scenario.details.notifications = await notifications();
		report.errors.push({ scenario: scenario.name, error: error.message, details: scenario.details });
		console.log('SCENARIO_FAIL ' + JSON.stringify(scenario));
	} finally {
		await context.close();
	}
	report.scenarios.push(scenario);
	if (scenario.result === 'PASS') console.log('SCENARIO_PASS ' + JSON.stringify(scenario));
	return scenario;
}


async function addSiteCreateScenario(browser) {
	const scenario = { name: 'add-site-create-flow', result: 'FAIL', details: {} };
	const siteId = 'ui_gate_added';
	const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	function cleanup() {
		try {
			shell(`uci -q delete nginx_manager.${siteId} || true; uci commit nginx_manager >/dev/null 2>&1 || true; /usr/sbin/nginx-manager-gen apply >/dev/null 2>&1 || true`);
		} catch (e) {}
	}
	async function notifications() {
		return page.evaluate(function() {
			return Array.from(document.querySelectorAll('.alert-message, .notification'))
				.map(function(el) { return (el.innerText || '').trim(); })
				.filter(Boolean).slice(-8);
		}).catch(function() { return []; });
	}
	try {
		cleanup();
		await login(page);
		await page.goto(base + '/cgi-bin/luci/admin/services/nginx-manager/sites', { waitUntil: 'domcontentloaded', timeout: 30000 });
		await page.waitForSelector('#maincontent table', { timeout: 15000 });
		await page.locator('button').filter({ hasText: /Add Site|添加站点/ }).first().click();
		await page.waitForSelector('#new-site-name', { timeout: 10000 });

		// Default type is reverse_proxy: domain + backend visible, others hidden.
		if (!(await page.locator('#new-site-domain').isVisible())) throw new Error('domain input is not visible for reverse_proxy');
		if (!(await page.locator('#new-site-proxy-pass').isVisible())) throw new Error('backend input is not visible for reverse_proxy');
		if (await page.locator('#new-site-root').isVisible()) throw new Error('static root input is visible for reverse_proxy');
		if (await page.locator('#new-site-custom-block').isVisible()) throw new Error('custom block is visible for reverse_proxy');

		await page.locator('#new-site-mode').selectOption('static');
		if (!(await page.locator('#new-site-root').isVisible())) throw new Error('root input is not visible for static');
		if (await page.locator('#new-site-proxy-pass').isVisible()) throw new Error('backend input is visible for static');

		await page.locator('#new-site-mode').selectOption('custom');
		if (!(await page.locator('#new-site-custom-block').isVisible())) throw new Error('custom block is not visible for custom');
		if (await page.locator('#new-site-domain').isVisible()) throw new Error('domain input is visible for custom');

		await page.locator('#new-site-mode').selectOption('redirect');
		if (!(await page.locator('#new-site-redirect-target').isVisible())) throw new Error('redirect target is not visible for redirect');
		if (await page.locator('#new-site-root').isVisible()) throw new Error('root input is visible for redirect');

		await page.locator('#new-site-mode').selectOption('reverse_proxy');
		await page.locator('#new-site-name').fill('ui-gate-added');
		const createButton = page.locator('.modal button, .cbi-modal button, dialog button, button').filter({ hasText: /^\s*(Create|创建)\s*$/ }).first();
		if (!(await createButton.count())) throw new Error('Create button not found');
		await createButton.click();
		let emptyError = '';
		for (let i = 0; i < 15; i++) {
			const list = await notifications();
			emptyError = list.find(t => /Domain is required|域名不能为空|域名格式不正确/.test(t)) || '';
			if (emptyError) break;
			await page.waitForTimeout(200);
		}
		const createdAfterEmpty = shell(`uci -q get nginx_manager.${siteId} || true`);
		if (createdAfterEmpty) throw new Error('empty Create unexpectedly created the section: ' + createdAfterEmpty);
		if (!emptyError) throw new Error('empty domain did not show a validation error');

		await page.locator('#new-site-domain').fill('add-gate.example.com');
		await page.locator('#new-site-proxy-pass').fill('http://127.0.0.1:8080');
		await createButton.click();
		// Create opens the edit modal in place of the create dialog instead of
		// navigating to /sites/edit/<id>, so wait for the edit form to replace it.
		await page.waitForFunction(function() {
			var input = document.getElementById('opt-name');
			return input && input.value === 'ui-gate-added' && !document.getElementById('new-site-name');
		}, null, { timeout: 30000 });
		await page.waitForSelector('#opt-name', { timeout: 15000 });
		await page.waitForFunction(function() {
			var input = document.getElementById('opt-name');
			return input && input.value.trim().length > 0;
		}, null, { timeout: 15000 });
		const values = await page.evaluate(function() {
			var name = document.getElementById('opt-name');
			var domain = document.getElementById('opt-server_name');
			var proxy = document.getElementById('opt-proxy_pass');
			var redirect = document.getElementById('opt-redirect_https');
			var owner = document.getElementById('opt-redirect_owner');
			return {
				url: location.href,
				modal: !!(name && name.closest('#modal_overlay')),
				name: name ? name.value : '',
				domain: domain ? domain.value : '',
				proxy: proxy ? proxy.value : '',
				redirectChecked: redirect ? redirect.checked : false,
				ownerExists: !!owner,
				ownerVisible: owner ? !!(owner.offsetWidth || owner.offsetHeight || owner.getClientRects().length) : false,
				ownerChecked: owner ? owner.checked : false
			};
		});
		let persisted = '';
		for (let i = 0; i < 30; i++) {
			persisted = shell(`uci -q get nginx_manager.${siteId}.server_name || true`);
			if (persisted === 'add-gate.example.com') break;
			await page.waitForTimeout(500);
		}
		let generated = '';
		for (let i = 0; i < 20; i++) {
			generated = shell(`grep -q 'proxy_pass http://127.0.0.1:8080;' /etc/nginx/conf.d/luci-manager/sites/${siteId}.conf 2>/dev/null && echo ok || echo missing`);
			if (generated === 'ok') break;
			await page.waitForTimeout(500);
		}
		if (!values.modal) throw new Error('created site did not open in the edit modal');
		if (values.name !== 'ui-gate-added') throw new Error('edit modal did not load the created site: ' + values.name);
		if (values.domain !== 'add-gate.example.com') throw new Error('edit modal domain mismatch: ' + values.domain);
		if (values.proxy !== 'http://127.0.0.1:8080') throw new Error('edit modal backend mismatch: ' + values.proxy);
		if (!values.redirectChecked) throw new Error('new site did not keep HTTP redirect enabled by default');
		if (!values.ownerExists || !values.ownerVisible) throw new Error('HTTP redirect owner checkbox is missing or hidden');
		if (values.ownerChecked) throw new Error('new site unexpectedly claimed redirect ownership');
		if (persisted !== 'add-gate.example.com') throw new Error('created site was not persisted: ' + persisted);
		if (generated !== 'ok') throw new Error('created site config was not generated with proxy_pass');

		await page.locator('#opt-redirect_https').uncheck();
		const ownerHidden = await page.locator('#opt-redirect_owner').evaluate(function(el) { return !el.offsetParent; });
		if (!ownerHidden) throw new Error('HTTP redirect owner stayed visible after disabling redirects');

		const cancelButton = page.locator('#modal_overlay .nm-site-modal-footer button').filter({ hasText: /^\s*(Cancel|取消)\s*$/ }).first();
		if (await cancelButton.count()) {
			await cancelButton.click();
			await page.waitForFunction(function() {
				return !document.getElementById('opt-name');
			}, null, { timeout: 10000 }).catch(function() {});
		}

		scenario.details = Object.assign({ emptyError, values, persisted, generated, notifications: await notifications() });
		scenario.result = 'PASS';
	} catch (error) {
		scenario.details.error = error.message;
		scenario.details.notifications = await notifications();
		report.errors.push({ scenario: scenario.name, error: error.message, details: scenario.details });
		console.log('SCENARIO_FAIL ' + JSON.stringify(scenario));
	} finally {
		cleanup();
		await context.close();
	}
	report.scenarios.push(scenario);
	if (scenario.result === 'PASS') console.log('SCENARIO_PASS ' + JSON.stringify(scenario));
	return scenario;
}

(async () => {
	const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE || undefined });
	report.browserVersion = browser.version();
	let environmentDrift = false;
	try {
	for (const theme of selectedThemes) {
			shell(`uci set luci.main.mediaurlbase='/luci-static/${theme.media}'; uci set luci.main.theme='${theme.theme}'; uci commit luci; rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache*; /etc/init.d/uhttpd restart >/dev/null 2>&1`);
			await new Promise(resolve => setTimeout(resolve, 900));
			const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: theme.colorScheme });
			if (theme.aurora) await context.addInitScript(mode => localStorage.setItem('aurora.theme', mode), theme.aurora);
			const page = await context.newPage();
			try {
				await login(page);
				const smokeResult = await smoke(page);
				if (smokeResult.drifted) {
					environmentDrift = true;
					break;
				}
				for (const width of selectedWidths) for (const route of selectedRoutes) await capture(page, theme, route, width, 900, route.label);
				for (const viewport of selectedShortViewports) for (const route of selectedRoutes) await capture(page, theme, route, viewport.width, viewport.height, route.label);
				await capture(page, theme, null, 1280, 900, 'root-alias', false);
			} finally { await context.close(); }
			if (environmentDrift) break;
		}
		if (!environmentDrift) await editExistingSiteListenAddrScenario(browser);
		if (!environmentDrift) await addSiteCreateScenario(browser);
	} finally { await browser.close(); }
	if (!environmentDrift) {
		report.matrixStatus = report.rows.length === expectedRows && !report.errors.length ? 'COMPLETE' : 'COMPLETE_WITH_FAILURES';
	}
	fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
	console.log('VISUAL_MATRIX ' + JSON.stringify({ total: report.rows.length, expectedRows, pass: report.rows.filter(r => r.result === 'PASS').length, fail: report.errors.length, matrixStatus: report.matrixStatus, scenarios: report.scenarios.map(s => ({ name: s.name, result: s.result })) }));
	if (environmentDrift || report.rows.length !== expectedRows || report.errors.length) process.exitCode = 1;
})().catch(error => {
	report.errors.push({ fatal: error.stack || error.message });
	if (!report.rows.length) report.matrixStatus = 'NOT VERIFIED';
	fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
	console.error(error);
	process.exitCode = 1;
});
