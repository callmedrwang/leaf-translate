'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS:', name);
  } catch (err) {
    failed++;
    console.error('FAIL:', name);
    console.error(err);
  }
}

function makeSandbox(extra = {}) {
  const storageLocal = {
    data: {},
    setAccessLevel: async () => {},
    get: async keys => {
      if (keys == null) return { ...storageLocal.data };
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.map(k => [k, storageLocal.data[k]]));
    },
    set: async obj => Object.assign(storageLocal.data, obj),
    remove: async keys => {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete storageLocal.data[k];
    }
  };
  const chrome = {
    storage: { local: storageLocal, session: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
    runtime: { sendMessage: async () => ({ ok: true, data: null }), onMessage: { addListener: () => {} } }
  };
  return vm.createContext({
    console, URL, TextDecoder, TextEncoder, AbortController, AbortSignal,
    setTimeout, clearTimeout, setInterval, clearInterval,
    chrome, fetch: async () => { throw Error('unexpected fetch'); },
    ...extra
  });
}

function makeSSEStream(chunks) {
  const enc = new TextEncoder();
  let i = 0;
  return {
    getReader() {
      return {
        async read() {
          if (i >= chunks.length) return { value: undefined, done: true };
          return { value: enc.encode(chunks[i++]), done: false };
        },
        releaseLock() {}
      };
    }
  };
}

(async () => {
  // 1. API tests
  const apiCtx = makeSandbox();
  vm.runInContext(read('background/api.js'), apiCtx);

  await test('manifest and worker referenced files all exist without stale root duplicates', async () => {
    const manifest = JSON.parse(read('manifest.json'));
    const required = [
      ...Object.values(manifest.icons || {}),
      manifest.action?.default_popup,
      manifest.side_panel?.default_path,
      manifest.options_page,
      manifest.background?.service_worker,
      ...(manifest.content_scripts || []).flatMap(cs => cs.js || [])
    ].filter(Boolean);
    for (const rel of required) {
      assert.equal(fs.existsSync(path.join(root, rel)), true, `Missing manifest file: ${rel}`);
    }
    const workerSrc = read('worker.js');
    const imported = [...workerSrc.matchAll(/["']([^"']+\.js)["']/g)].map(m => m[1]);
    assert.ok(imported.length >= 4);
    for (const rel of imported) {
      assert.equal(fs.existsSync(path.join(root, rel)), true, `Missing worker import: ${rel}`);
    }
    for (const stale of ['api.js', 'background.js', 'content.js', 'popup.html', 'options.html']) {
      assert.equal(fs.existsSync(path.join(root, stale)), false, `Stale root file should not exist: ${stale}`);
    }
  });

  await test('endpoint accepts https, local http, and Azure api-version while rejecting unsafe urls', async () => {
    assert.equal(apiCtx.endpoint({ url: 'https://api.deepseek.com', key: 'sk-test123', model: 'deepseek-chat' }), 'https://api.deepseek.com/chat/completions');
    assert.equal(apiCtx.endpoint({ url: 'https://api.openai.com', key: 'sk-test123', model: 'gpt-4o-mini' }), 'https://api.openai.com/v1/chat/completions');
    assert.equal(
      apiCtx.endpoint({ url: 'https://demo.openai.azure.com/openai/deployments/gpt4o?api-version=2024-10-21', key: 'az-key', model: 'gpt-4o' }),
      'https://demo.openai.azure.com/openai/deployments/gpt4o/chat/completions?api-version=2024-10-21'
    );
    assert.equal(apiCtx.endpoint({ url: 'http://127.0.0.1:11434/v1/', key: '', model: 'qwen' }), 'http://127.0.0.1:11434/v1/chat/completions');
    assert.throws(() => apiCtx.endpoint({ url: 'http://example.com/v1', key: 'sk-test', model: 'm' }));
    assert.throws(() => apiCtx.endpoint({ url: 'https://api.openai.com/v1?foo=bar', key: 'sk-test', model: 'm' }));
    assert.throws(() => apiCtx.endpoint({ url: 'https://api.openai.com/v1', key: '"sk-test"', model: 'm' }));
  });

  await test('Leaf Suite v1 config export and cross-extension import work cleanly', async () => {
    const exportedNoKey = apiCtx.buildLeafSuiteExport(
      { url: 'https://api.deepseek.com', key: 'sk-secret', model: 'deepseek-chat', vision: 'gpt-4o-mini', lang: '简体中文', mode: 'read' },
      false
    );
    assert.equal(exportedNoKey.schema, 'leaf-suite/v1');
    assert.equal(exportedNoKey.api.apiKey, '');
    assert.equal(exportedNoKey.api.visionModel, 'gpt-4o-mini');
    assert.equal(exportedNoKey.translate.mode, 'read');

    const exportedWithKey = apiCtx.buildLeafSuiteExport({ url: 'https://api.openai.com/v1', key: 'sk-keep123', model: 'gpt-4o-mini' }, true);
    assert.equal(exportedWithKey.api.apiKey, 'sk-keep123');

    const fromQuiz = apiCtx.parseLeafSuiteImport(JSON.stringify({
      schema: 'leaf-suite/v1',
      source: 'leaf-quiz',
      api: { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-q1', model: 'deepseek-chat', visionModel: 'qwen-vl-max', streamMode: false }
    }));
    assert.equal(fromQuiz.url, 'https://api.deepseek.com/v1');
    assert.equal(fromQuiz.key, 'sk-q1');
    assert.equal(fromQuiz.vision, 'qwen-vl-max');
    assert.equal(fromQuiz.stream, false);

    const fromReadRaw = apiCtx.parseLeafSuiteImport({ apiBase: 'https://api.deepseek.com', apiKey: 'sk-r1', model: 'deepseek-chat' });
    assert.equal(fromReadRaw.url, 'https://api.deepseek.com');
    assert.equal(fromReadRaw.key, 'sk-r1');

    assert.throws(() => apiCtx.parseLeafSuiteImport({ schema: 'leaf-suite/v1', api: { baseUrl: 'http://example.com/v1' } }));
  });

  await test('parseTranslatedBatch handles brackets inside strings, code fences, and object fallback', async () => {
    const out1 = apiCtx.parseTranslatedBatch('```json\n["译文 [1]", "译文 [2]"]\n```\nNote: ref [3]', 2);
    assert.deepEqual([...out1], ['译文 [1]', '译文 [2]']);
    const out2 = apiCtx.parseTranslatedBatch('{"0": "第一段", "1": "第二段"}', 2);
    assert.deepEqual([...out2], ['第一段', '第二段']);
  });

  await test('responseError redacts secrets and marks canSplit for 413', async () => {
    const fakeRes = {
      status: 413,
      json: async () => ({ error: { code: 'context_length', message: 'too long with secret sk-mysecretkey999 and Bearer tok123' } })
    };
    const err = await apiCtx.responseError(fakeRes, { key: 'my-raw-key' });
    assert.equal(err.canSplit, true);
    assert.equal(err.message.includes('sk-mysecretkey999'), false);
    assert.equal(err.message.includes('tok123'), false);
    assert.equal(err.message.includes('[已隐藏]'), true);
  });

  await test('readSSE parses split chunks and stops at [DONE]', async () => {
    const partials = [];
    const res = {
      body: makeSSEStream([
        'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
        'data: invalid-json\n',
        'data: {"choices":[{"delta":{"content":"好"}}]}\n',
        'data: {"choices":[{"delta":{"content":"世界"}}]}\n\ndata: [DONE]\n',
        'data: {"choices":[{"delta":{"content":"IGNORED"}}]}\n'
      ])
    };
    const out = await apiCtx.readSSE(res, full => partials.push(full));
    assert.equal(out, '你好世界');
    assert.deepEqual(partials, ['你', '你好', '你好世界']);
  });

  await test('complete handles SSE streaming and non-SSE JSON fallback', async () => {
    const streamCtx = makeSandbox({
      fetch: async () => ({
        ok: true,
        headers: { get: () => 'text/event-stream; charset=utf-8' },
        body: makeSSEStream([
          'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":" world"}}]}\n\ndata: [DONE]\n'
        ])
      })
    });
    vm.runInContext(read('background/api.js'), streamCtx);
    const seen = [];
    const cfg = { url: 'https://api.openai.com/v1', key: 'sk-ok', model: 'gpt-4o-mini', stream: true, lang: '简体中文', style: '' };
    const r1 = await streamCtx.complete(cfg, 'sys', 'user', false, undefined, full => seen.push(full));
    assert.equal(r1, 'Hello world');
    assert.deepEqual(seen, ['Hello', 'Hello world']);

    const jsonCtx = makeSandbox({
      fetch: async () => ({
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({ choices: [{ message: { content: 'JSON 回退译文' } }] })
      })
    });
    vm.runInContext(read('background/api.js'), jsonCtx);
    const fallbackSeen = [];
    const r2 = await jsonCtx.complete(cfg, 'sys', 'user', false, undefined, full => fallbackSeen.push(full));
    assert.equal(r2, 'JSON 回退译文');
    assert.deepEqual(fallbackSeen, ['JSON 回退译文']);
  });

  await test('translate throws canSplit on invalid batch JSON array', async () => {
    const badBatchCtx = makeSandbox({
      fetch: async () => ({
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({ choices: [{ message: { content: 'not a json array' } }] })
      })
    });
    vm.runInContext(read('background/api.js'), badBatchCtx);
    const cfg = { url: 'https://api.openai.com/v1', key: 'sk-ok', model: 'm', lang: '简体中文', style: '' };
    await assert.rejects(
      () => badBatchCtx.translate(cfg, ['One', 'Two']),
      err => err.canSplit === true
    );
  });

  // 2. Site rules & sensitive protection tests
  const sitesCtx = makeSandbox();
  sitesCtx.locked = Promise.resolve();
  vm.runInContext(read('background/sites.js'), sitesCtx);

  await test('normalizeHost parses domains and rejects wildcards', async () => {
    assert.equal(sitesCtx.normalizeHost('https://Sub.Example.COM/path?a=1'), 'sub.example.com');
    assert.equal(sitesCtx.normalizeHost('example.com'), 'example.com');
    assert.equal(sitesCtx.normalizeHost('*.example.com'), '');
    assert.equal(sitesCtx.normalizeHost('not a host'), '');
  });

  await test('isSensitiveHost and evaluateSite enforce protection and manual override', async () => {
    assert.equal(sitesCtx.isSensitiveHost('vault.bitwarden.com'), true);
    assert.equal(sitesCtx.isSensitiveHost('www.icbc.com.cn'), true);
    assert.equal(sitesCtx.isSensitiveHost('github.com'), false);

    assert.deepEqual(
      { allowed: sitesCtx.evaluateSite('vault.bitwarden.com', {}, true).allowed, reason: sitesCtx.evaluateSite('vault.bitwarden.com', {}, true).reason },
      { allowed: false, reason: 'sensitive' }
    );
    assert.equal(sitesCtx.evaluateSite('vault.bitwarden.com', { 'vault.bitwarden.com': true }, true).allowed, true);
    assert.equal(sitesCtx.evaluateSite('vault.bitwarden.com', {}, false).allowed, true);
    assert.equal(sitesCtx.evaluateSite('example.com', { 'example.com': false }, true).allowed, false);
  });

  // 3. Cache eviction test (in-memory IndexedDB stub)
  await test('pruneCache removes expired entries and evicts oldest over maxEntries', async () => {
    const storeMap = new Map([
      ['expired', { value: 'old', created: 1000, accessed: 1000 }],
      ['oldest', { value: 'a', created: Date.now() - 5000, accessed: Date.now() - 5000 }],
      ['middle', { value: 'b', created: Date.now() - 3000, accessed: Date.now() - 3000 }],
      ['newest', { value: 'c', created: Date.now() - 1000, accessed: Date.now() - 1000 }]
    ]);
    const fakeStore = {
      openCursor() {
        const req = {};
        const entries = [...storeMap.entries()];
        let idx = 0;
        const step = () => {
          if (idx >= entries.length) {
            req.result = null;
            req.onsuccess?.();
            return;
          }
          const [key, value] = entries[idx++];
          req.result = { key, value, continue: () => queueMicrotask(step) };
          req.onsuccess?.();
        };
        queueMicrotask(step);
        return req;
      },
      delete(key) {
        storeMap.delete(key);
        return { result: undefined };
      }
    };
    const fakeDB = {
      onversionchange: null,
      transaction() {
        const tx = {
          objectStore: () => fakeStore,
          oncomplete: null,
          onabort: null
        };
        setTimeout(() => tx.oncomplete?.(), 5);
        return tx;
      }
    };
    const cacheCtx = makeSandbox({
      indexedDB: {
        open() {
          const req = {};
          queueMicrotask(() => { req.result = fakeDB; req.onsuccess?.(); });
          return req;
        }
      },
      locked: Promise.resolve(),
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} }
    });
    vm.runInContext(read('background/cache.js'), cacheCtx);
    await cacheCtx.pruneCache(2, 60 * 60 * 1000);
    assert.deepEqual([...storeMap.keys()].sort(), ['middle', 'newest']);
  });

  // 4. Content script attribute collection & restore test
  await test('content.js collects visible attributes and restores originals', async () => {
    const attrs = { placeholder: 'Search docs' };
    const fakeInput = {
      isConnected: true,
      tagName: 'INPUT',
      matches: () => false,
      closest: () => null,
      getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30 }),
      getAttribute: k => attrs[k] || null,
      setAttribute: (k, v) => { attrs[k] = v; }
    };
    const fakeOffscreen = {
      isConnected: true,
      tagName: 'IMG',
      matches: () => false,
      closest: () => null,
      getBoundingClientRect: () => ({ left: 10, top: 1500, right: 110, bottom: 1600, width: 100, height: 100 }),
      getAttribute: k => (k === 'alt' ? 'Offscreen image' : null),
      setAttribute: () => {}
    };
    const fakeBody = {
      matches: () => false,
      isContentEditable: false,
      firstChild: null,
      shadowRoot: null
    };
    const win = { top: null };
    win.top = win;
    const contentCtx = makeSandbox({
      window: Object.assign(win, { addEventListener: () => {} }),
      innerWidth: 1000,
      innerHeight: 800,
      document: {
        body: fakeBody,
        documentElement: fakeBody,
        hidden: false,
        createRange: () => ({ setStart() {}, setEnd() {}, getClientRects() { return []; } }),
        querySelectorAll: () => [fakeInput, fakeOffscreen]
      },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
      request: async () => ({ select: false, s: null }),
      closeBox: () => {},
      panels: new Map(),
      enableFlag: false
    });
    vm.runInContext(read('content/content.js'), contentCtx);

    const a = { mode: 'dual', visibleOnly: true, added: new Map(), changed: new Map(), changedAttributes: new Map(), count: 0 };
    const found = contentCtx.collect(a);
    assert.equal(found.length, 1);
    assert.equal(found[0].attr, 'placeholder');
    assert.equal(found[0].text, 'Search docs');

    contentCtx.insert(a, found[0], '搜索文档');
    assert.equal(attrs.placeholder, '搜索文档');
    assert.equal(contentCtx.collect(a).length, 0);

    contentCtx.restore(a);
    assert.equal(attrs.placeholder, 'Search docs');
  });

  await test('content.js only-mode merges inline formatting nodes while isolating links and restoring losslessly', async () => {
    const t1 = { nodeType: 3, data: 'Read ', length: 5, isConnected: true, nextSibling: null };
    const t2 = { nodeType: 3, data: 'carefully', length: 9, isConnected: true, nextSibling: null };
    const t3 = { nodeType: 3, data: 'official guide', length: 14, isConnected: true, nextSibling: null };
    const boldEl = {
      nodeType: 1, localName: 'b', isContentEditable: false, shadowRoot: null,
      firstChild: t2, nextSibling: null,
      matches: () => false
    };
    const linkEl = {
      nodeType: 1, localName: 'a', isContentEditable: false, shadowRoot: null,
      firstChild: t3, nextSibling: null,
      matches: sel => sel.includes('a[href]')
    };
    t1.nextSibling = boldEl;
    boldEl.nextSibling = linkEl;
    const pEl = {
      nodeType: 1, localName: 'p', isContentEditable: false, shadowRoot: null,
      firstChild: t1, nextSibling: null,
      matches: () => false
    };
    const bodyEl = {
      nodeType: 1, localName: 'body', isContentEditable: false, shadowRoot: null,
      firstChild: pEl, nextSibling: null,
      matches: () => false
    };
    const win = { top: null };
    win.top = win;
    const ctx = makeSandbox({
      window: Object.assign(win, { addEventListener: () => {} }),
      innerWidth: 1000,
      innerHeight: 800,
      document: {
        body: bodyEl,
        documentElement: bodyEl,
        hidden: false,
        createRange: () => ({
          setStart() {},
          setEnd() {},
          getClientRects: () => [{ left: 10, top: 10, right: 200, bottom: 30, width: 190, height: 20 }]
        }),
        querySelectorAll: () => []
      },
      getComputedStyle: el => ({
        display: (el === boldEl || el === linkEl) ? 'inline' : 'block',
        visibility: 'visible',
        opacity: '1'
      }),
      request: async () => ({ select: false, s: null }),
      closeBox: () => {},
      panels: new Map(),
      enableFlag: false
    });
    vm.runInContext(read('content/content.js'), ctx);

    const a = { mode: 'only', visibleOnly: false, added: new Map(), changed: new Map(), changedAttributes: new Map(), count: 0 };
    const groups = ctx.collect(a);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].text, 'Read carefully');
    assert.equal(groups[1].text, 'official guide');

    ctx.insert(a, groups[0], '仔细阅读');
    ctx.insert(a, groups[1], '官方指南');
    assert.equal(t1.data, '仔细阅读');
    assert.equal(t2.data, '');
    assert.equal(t3.data, '官方指南');
    assert.equal(ctx.collect(a).length, 0);

    ctx.restore(a);
    assert.equal(t1.data, 'Read ');
    assert.equal(t2.data, 'carefully');
    assert.equal(t3.data, 'official guide');
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
