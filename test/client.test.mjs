import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

/**
 * 客户端 bundle 冒烟测试：不渲染 React，只验证 bundle 能求值、factory 可调用、
 * apply 会注册三个槽位并装载两份词典。用来挡住手写 bundle 的语法/拼写级回归
 * （完整交互仍需要在真实 DSH Web GUI 里验证）。
 */
test('客户端 bundle 能加载并注册三个槽位与词典', async () => {
  const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
  let definition = null;
  const registered = [];
  const dictionaries = [];
  const reactStub = {
    Component: class {},
    useReducer: () => [0, () => undefined],
    useState: (value) => [value, () => undefined],
    useEffect: () => undefined,
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value }),
  };
  const jsxRuntimeStub = {
    jsx: () => null,
    jsxs: () => null,
    Fragment: Symbol('Fragment'),
  };
  const sandbox = {
    window: { __ModuleLoader__: { load: (value) => { definition = value; } } },
    document: undefined,
    console,
    setTimeout,
    fetch: () => ({ catch() {} }),
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox);

  assert.ok(definition !== null, 'bundle 必须调用 window.__ModuleLoader__.load');
  assert.equal(definition.id, 'dsh-snapshot-manager');
  const exportsObject = definition.factory((name) => {
    if (name === 'react') return reactStub;
    if (name === 'react/jsx-runtime') return jsxRuntimeStub;
    throw new Error(`unexpected require: ${String(name)}`);
  });
  assert.equal(typeof exportsObject.apply, 'function');
  assert.deepEqual([...exportsObject.inject], ['slots', 'locale']);

  const ctx = {
    effect: (fn) => { fn(); },
    locale: {
      register: (namespace, dictionary) => { dictionaries.push({ namespace, dictionary }); },
    },
    slots: {
      inject: (_name, fn) => { fn(); },
      register: (spec) => { registered.push(spec.id); },
    },
    get: () => undefined,
  };
  exportsObject.apply(ctx);

  assert.deepEqual([...registered], [
    'snapshot-manager-header',
    'snapshot-manager-turn-tail',
    'snapshot-manager-panel',
  ]);
  assert.equal(dictionaries.length, 1);
  const dictionary = dictionaries[0].dictionary;
  for (const key of [
    'panel.opt.conversation.new',
    'panel.opt.conversation.current',
    'panel.opt.conversation.current.unavailable',
    'panel.plan.conversation.current',
    'panel.report.archived',
    'panel.report.archiveFailed',
    'panel.cleanupRunning',
    'panel.refreshPlan',
    'panel.needTarget',
    'panel.workspaceBusy',
    'panel.running.hint',
  ]) {
    assert.equal(typeof dictionary.zh[key], 'string', `zh 缺少 ${key}`);
    assert.equal(typeof dictionary.en[key], 'string', `en 缺少 ${key}`);
  }
});
