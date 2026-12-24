#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'www/luci-static/resources/nginx-manager/onboarding.js'), 'utf8');
const views = {
  overview: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/overview.js'), 'utf8'),
  sites: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/sites.js'), 'utf8'),
  certificates: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/certificates.js'), 'utf8'),
  core: fs.readFileSync(path.join(root, 'www/luci-static/resources/view/nginx-manager/core-config.js'), 'utf8')
};

class Node {
  constructor(tag, attrs, children) {
    this.tag = tag; this.attrs = attrs || {}; this.children = [];
    this.textContent = ''; this.disabled = false; this.listeners = {};
    for (const child of Array.isArray(children) ? children : children == null ? [] : [children])
      this.appendChild(child);
  }
  appendChild(child) {
    if (Array.isArray(child)) { for (const item of child) this.appendChild(item); return child; }
    if (typeof child === 'string' || typeof child === 'number') { this.textContent += String(child); return child; }
    this.children.push(child);
    return child;
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
}
const E = (tag, attrs, children) => new Node(tag, attrs, children);

function makeOnboarding(options = {}) {
  const store = Object.assign({ seen: options.seen || '', replay: options.replay || '0' });
  let hasSection = options.hasSection !== false;
  const calls = { add: [], set: [], unset: [], save: 0, apply: [], confirm: 0 };
  const notifications = [];
  const reloads = [];
  const uci = {
    load: () => Promise.resolve(),
    get: (config, section, option) => {
      if (option === undefined) return section === 'onboarding' && hasSection ? {} : undefined;
      return store[option];
    },
    add: (config, type, name) => { calls.add.push([ config, type, name ]); hasSection = true; return name; },
    set: (config, section, option, value) => { calls.set.push([ config, section, option, value ]); store[option] = value; },
    unset: (config, section, option) => { calls.unset.push([ config, section, option ]); delete store[option]; },
    save: () => { calls.save++; return Promise.resolve(); }
  };
  const rpc = {
    declare: def => {
      if (def.method === 'apply') return (timeout, rollback) => { calls.apply.push([ timeout, rollback ]); return Promise.resolve(0); };
      if (def.method === 'confirm') return () => { calls.confirm++; return Promise.resolve(0); };
      throw new Error('unexpected rpc ' + def.method);
    }
  };
  const ui = { addNotification: (type, node, level) => notifications.push({ type, node, level }) };
  const onboarding = new Function('uci', 'rpc', 'ui', 'baseclass', 'E', '_', 'window', 'L', source)(
    uci, rpc, ui, { extend: value => value }, E, value => value,
    { location: { reload: () => reloads.push(true) } }, { hasViewPermission: () => true });
  return { onboarding, store, calls, notifications, reloads };
}

(async () => {
  {
    const h = makeOnboarding({ seen: 'future,page:certificates', replay: '1' });
    const button = h.onboarding.createDismissButton([ 'future', 'page:certificates' ], {
      guideId: h.onboarding.SITES_GUIDE_ID, preserveReplay: true, replay: true
    });
    button.listeners.click[0]();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(h.store.seen, 'future,page:certificates,page:sites');
    assert.equal(h.store.replay, '1', 'page-local dismissal must keep replay active');
    assert.equal(h.reloads.length, 1);
    assert.equal(h.onboarding.hasDismissedGuide([ 'page:sites' ]), true);
    assert.equal(h.onboarding.hasDismissedGuide([ 'future' ]), false);
  }
  {
    const h = makeOnboarding({ seen: 'page:sites,page:certificates', replay: '1' });
    const button = h.onboarding.createDismissButton([ 'page:sites', 'page:certificates' ]);
    button.listeners.click[0]();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(h.store.seen, 'page:sites,page:certificates,basic');
    assert.equal(h.store.replay, undefined, 'overview dismissal is global and clears replay');
  }
  {
    const h = makeOnboarding({ seen: 'basic,feature-x,page:sites,page:certificates' });
    await h.onboarding.resetSeen('basic', [ 'basic', 'feature-x', 'page:sites', 'page:certificates' ]);
    assert.equal(h.store.seen, 'feature-x');
    assert.equal(h.store.replay, '1');
  }

  assert.match(views.overview, /onboarding\.createDismissButton\(seenGuides\)/);
  assert.match(views.sites, /onboarding\.SITES_GUIDE_ID/);
  assert.match(views.sites, /preserveReplay: true/);
  assert.match(views.sites, /sites\.length === 0 \? _\('Start with one site'\) : _\('Your sites'\)/);
  assert.match(views.sites, /if \(sites\.length === 0\)\n\s+sitesGuideChildren\.push\(E\('p', \{ 'class': 'nm-guide-intro' \}/);
  assert.match(views.certificates, /onboarding\.CERTIFICATES_GUIDE_ID/);
  assert.match(views.certificates, /preserveReplay: true/);
  assert.match(views.core, /onboarding\.hasDismissedGuide\(seenGuides\)/);

  console.log('PASS Nginx onboarding page-local dismissal and global overview dismissal');
})().catch(error => { console.error(error); process.exit(1); });
