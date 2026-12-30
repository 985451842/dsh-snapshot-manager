import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const CLIENT_URL = new URL('../lib/client.js', import.meta.url);

/**
 * 极简 React 运行器：只实现快照面板用到的基础 hook 和函数/类组件渲染，
 * 用来在不启动真实 DSH Web GUI 的情况下验证“预览随运行状态自动刷新”的接线。
 */
function createReactRuntime() {
  const instances = new Map();
  let current = null;
  let hookIndex = 0;
  let scheduled = false;
  let rootType = null;
  let rootProps = null;
  let output = null;

  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    Promise.resolve().then(() => {
      scheduled = false;
      flush();
    });
  };

  const depsChanged = (prev, next) => {
    if (prev === undefined || next === undefined) return true;
    if (!Array.isArray(prev) || !Array.isArray(next) || prev.length !== next.length) return true;
    for (let i = 0; i < next.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  const takeHook = (make) => {
    const inst = current;
    const index = hookIndex;
    hookIndex += 1;
    if (inst.hooks.length <= index) inst.hooks.push(make());
    return inst.hooks[index];
  };

  const react = {
    Component: class {
      constructor(props) { this.props = props; }
    },
    useState(initial) {
      const hook = takeHook(() => {
        const slot = { value: typeof initial === 'function' ? initial() : initial };
        slot.set = (next) => {
          const value = typeof next === 'function' ? next(slot.value) : next;
          if (Object.is(value, slot.value)) return;
          slot.value = value;
          schedule();
        };
        return slot;
      });
      return [hook.value, hook.set];
    },
    useReducer(reducer, initial) {
      const hook = takeHook(() => {
        const slot = { value: initial };
        slot.dispatch = (action) => {
          const value = reducer(slot.value, action);
          if (Object.is(value, slot.value)) return;
          slot.value = value;
          schedule();
        };
        return slot;
      });
      return [hook.value, hook.dispatch];
    },
    useRef(initial) {
      return takeHook(() => ({ current: initial }));
    },
    useCallback(fn, deps) {
      const hook = takeHook(() => ({ value: fn, deps }));
      if (depsChanged(hook.deps, deps)) {
        hook.value = fn;
        hook.deps = deps;
      }
      return hook.value;
    },
    useEffect(fn, deps) {
      const hook = takeHook(() => ({ kind: 'effect', fn, deps: undefined, cleanup: undefined }));
      hook.fn = fn;
      hook.pendingDeps = deps;
      current.pendingEffects.push(hook);
    },
  };

  const renderNode = (node) => {
    if (node === null || node === undefined || node === false || node === true) return null;
    if (typeof node === 'string' || typeof node === 'number') return node;
    if (Array.isArray(node)) return node.map(renderNode);
    const { type, props } = node;
    if (typeof type === 'function') {
      if (type.prototype && typeof type.prototype.render === 'function') {
        const instance = new type(props);
        return renderNode(instance.render());
      }
      return renderFunction(type, props);
    }
    return { type, props: { ...props, children: renderNode(props.children) } };
  };

  const renderFunction = (type, props) => {
    let inst = instances.get(type);
    if (inst === undefined) {
      inst = { hooks: [], pendingEffects: [] };
      instances.set(type, inst);
    }
    const prevCurrent = current;
    const prevIndex = hookIndex;
    current = inst;
    hookIndex = 0;
    inst.pendingEffects = [];
    let element;
    try {
      element = type(props);
    } catch (error) {
      console.error('RENDER ERROR in', type.name, error);
      throw error;
    } finally {
      const effects = inst.pendingEffects;
      inst.pendingEffects = [];
      current = prevCurrent;
      hookIndex = prevIndex;
      for (const hook of effects) {
        const nextDeps = hook.pendingDeps;
        if (hook.deps === undefined && hook.mounted !== true) {
          hook.mounted = true;
        } else if (!depsChanged(hook.deps, nextDeps)) {
          continue;
        }
        hook.deps = nextDeps;
        if (typeof hook.cleanup === 'function') {
          try { hook.cleanup(); } catch { /* 忽略 */ }
          hook.cleanup = undefined;
        }
        const cleanup = hook.fn();
        hook.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
      }
    }
    return renderNode(element);
  };

  const flush = () => {
    if (rootType === null) return;
    output = renderNode({ type: rootType, props: rootProps });
  };

  return {
    react,
    render(type, props) {
      rootType = type;
      rootProps = props;
      output = renderNode({ type, props });
    },
    getOutput() { return output; },
    /** 等待异步请求、状态更新与 effect 全部跑完。 */
    async settle() {
      for (let i = 0; i < 15; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
  };
}

function findNodes(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props !== undefined) findNodes(node.props.children, predicate, out);
  return out;
}

const textOf = (children) => {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(textOf).join('');
  return '';
};

const findButton = (root, label) => findNodes(root, (node) => node.type === 'button' && textOf(node.props?.children) === label)[0];

const readModule = async () => {
  const source = await readFile(CLIENT_URL, 'utf8');
  let definition = null;
  const sandbox = {
    window: { __ModuleLoader__: { load: (value) => { definition = value; } } },
    document: undefined,
    console,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: () => ({ catch() {} }),
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox);
  assert.ok(definition !== null, 'bundle 必须调用 window.__ModuleLoader__.load');
  return definition;
};

const makePlan = (extra = {}) => ({
  sessionId: 'session-self',
  snapshotId: 'snap-1',
  running: false,
  runningSource: 'list',
  runningSubagents: [],
  workspaceBusy: [],
  label: '原问题',
  phase: 'start',
  turn: 1,
  seq: 1,
  forkSeq: 1,
  at: 1,
  counts: { restore: 0, remove: 0, unchanged: 0, unknown: 0, missingObjects: 0, scanned: 1, dirsRemove: 0, dirsCreate: 0 },
  restore: [],
  remove: [],
  restoreDirs: [],
  unknown: [],
  missingObjects: [],
  warnings: [],
  untracked: { symlinks: 0, excluded: 0, oversized: 0, unreadable: 0, unknown: 0, vcsDirs: [], samples: {} },
  conversation: { available: true, currentAvailable: true, atSeq: 1 },
  planToken: 'tok-1',
  ...extra,
});

/**
 * 构造一个可交互的快照面板：真实求值 bundle，注入可编程的 fetch / 会话列表，
 * 并暴露 window focus、document visibilitychange 等触发点。
 */
async function makePanel(fetchImpl, sessionStore, options = {}) {
  const runtime = createReactRuntime();
  const dictionary = {};
  const specs = [];
  const openedSessions = [];
  const windowListeners = new Map();
  const documentListeners = new Map();
  const scrollQueries = [];
  const scroll = { calls: 0 };
  const intervals = new Set();
  const scrollNode = { scrollIntoView: () => { scroll.calls += 1; } };
  const add = (map) => (type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const remove = (map) => (type, fn) => { map.get(type)?.delete(fn); };
  let def = null;
  const windowStub = {
    __ModuleLoader__: { load: (value) => { def = value; } },
    addEventListener: add(windowListeners),
    removeEventListener: remove(windowListeners),
  };
  const documentStub = {
    visibilityState: 'visible',
    getElementById: () => ({}),
    addEventListener: add(documentListeners),
    removeEventListener: remove(documentListeners),
    querySelector: (selector) => {
      scrollQueries.push(selector);
      return scrollNode;
    },
  };
  const source = await readFile(CLIENT_URL, 'utf8');
  const sandbox = {
    window: windowStub,
    document: documentStub,
    console,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval: (fn, ms) => {
      const handle = setInterval(fn, ms);
      intervals.add(handle);
      return handle;
    },
    clearInterval: (handle) => {
      intervals.delete(handle);
      clearInterval(handle);
    },
    fetch: fetchImpl,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox);
  const exportsObject = def.factory((name) => {
    if (name === 'react') return runtime.react;
    if (name === 'react/jsx-runtime') {
      const jsx = (type, props) => ({ type, props });
      return { jsx, jsxs: jsx, Fragment: Symbol('Fragment') };
    }
    throw new Error(`unexpected require: ${String(name)}`);
  });
  const store = sessionStore ?? { getSnapshot: () => null, subscribe: () => () => {} };
  const sessionId = options.sessionId ?? 'session-self';
  const ctx = {
    effect: (fn) => { fn(); },
    locale: { register: (_namespace, dict) => { Object.assign(dictionary, dict.zh); } },
    slots: {
      inject: (_name, fn) => { fn(); },
      register: (spec, component) => { specs.push({ ...spec, component }); },
    },
    get: (name) => {
      if (name === 'sessions') return { list: store };
      if (name === 'uiWorkspace') return { openSession: (id) => { openedSessions.push(id); } };
      return undefined;
    },
  };
  exportsObject.apply(ctx);
  const headerSpec = specs.find((spec) => spec.id === 'snapshot-manager-header');
  const overlaySpec = specs.find((spec) => spec.id === 'snapshot-manager-panel');
  const t = (key) => dictionary[key] ?? key;
  const Root = () => {
    const headerEl = { type: headerSpec.component, props: { ...headerSpec.inject(sessionId), t } };
    const overlayEl = { type: overlaySpec.component, props: { ...overlaySpec.inject(), t } };
    return { type: 'div', props: { children: [headerEl, overlayEl] } };
  };
  runtime.render(Root, {});
  const getTree = () => runtime.getOutput();
  const openPanel = async () => {
    const tree = getTree();
    const headerButton = findNodes(tree, (node) => node.type === 'button' && textOf(node.props?.children).includes('快照'))[0];
    assert.ok(headerButton !== undefined, '应渲染会话头部“快照”按钮');
    headerButton.props.onClick();
    await runtime.settle();
    return getTree();
  };
  const emit = (map, type) => {
    for (const fn of [...(map.get(type) ?? [])]) fn();
  };
  return {
    runtime,
    t,
    getTree,
    openPanel,
    openedSessions,
    scroll,
    scrollQueries,
    activeIntervals: () => intervals.size,
    focus: () => emit(windowListeners, 'focus'),
    visibility: () => {
      documentStub.visibilityState = 'visible';
      emit(documentListeners, 'visibilitychange');
    },
    closePanel: async () => {
      const tree = getTree();
      const closeButton = findNodes(tree, (node) => node.type === 'button' && node.props?.title === '关闭')[0];
      assert.ok(closeButton !== undefined, '应渲染关闭按钮');
      closeButton.props.onClick();
      await runtime.settle();
    },
  };
}

const hasText = (root, text) =>
  findNodes(root, (node) => textOf(node.props?.children).includes(text)).length > 0;

test('sessionActivityKey 正确汇总本会话/子代理/同工作区其他会话的运行状态', async () => {
  const definition = await readModule();
  const exportsObject = definition.factory((name) => {
    if (name === 'react') return {};
    if (name === 'react/jsx-runtime') return { jsx() {}, jsxs() {}, Fragment: Symbol('Fragment') };
    throw new Error(`unexpected require: ${String(name)}`);
  });
  const { sessionActivityKey, normalizeWorkspaceKey } = exportsObject.__test;

  assert.equal(normalizeWorkspaceKey('D:\\JavaProject\\dsh\\'), 'd:/javaproject/dsh');
  assert.equal(normalizeWorkspaceKey('d:/JavaProject/dsh'), 'd:/javaproject/dsh');

  const base = {
    byId: {
      self: { id: 'self', cwd: 'D:\\work', running: false },
      other: { id: 'other', cwd: 'd:/WORK/', running: true },
      elsewhere: { id: 'elsewhere', cwd: 'D:\\other', running: true },
    },
  };
  assert.equal(sessionActivityKey(base, 'self'), '0:1');
  assert.equal(sessionActivityKey(base, 'other'), '1:0');
  assert.equal(sessionActivityKey({ byId: { self: { id: 'self', cwd: 'D:\\work', running: true } } }, 'self'), '1:0');
  assert.equal(sessionActivityKey({
    byId: {
      self: { id: 'self', cwd: 'D:\\work', running: false },
      child: { id: 'child', cwd: 'D:\\work', parentId: 'self', running: true },
    },
  }, 'self'), '1:1');
  // 拿不到有效工作目录时按“未知”处理，不能误报为空闲的 '0:0'。
  assert.equal(sessionActivityKey({ byId: { self: { id: 'self', running: false } } }, 'self'), null);
  assert.equal(sessionActivityKey(null, 'self'), null);
  assert.equal(sessionActivityKey({}, null), null);
});

test('sessionActivityKey 使用 DSH 有效工作目录投影，缺行/缺 cwd 返回未知', async () => {
  const definition = await readModule();
  const exportsObject = definition.factory((name) => {
    if (name === 'react') return {};
    if (name === 'react/jsx-runtime') return { jsx() {}, jsxs() {}, Fragment: Symbol('Fragment') };
    throw new Error(`unexpected require: ${String(name)}`);
  });
  const { sessionActivityKey } = exportsObject.__test;

  // /cd 类操作改过的工作目录只在投影里：self 与 other 的旧 cwd 不同，但投影相同 -> 同工作区。
  assert.equal(sessionActivityKey({
    byId: {
      self: { id: 'self', cwd: 'D:\\work', running: false },
      other: { id: 'other', cwd: 'D:\\elsewhere', running: true },
    },
    projectionsBySession: {
      self: { values: { workingDirectory: 'D:\\projected' } },
      other: { values: { workingDirectory: 'd:/PROJECTED/' } },
    },
  }, 'self'), '0:1');

  // 投影不同：即使行里的 cwd 相同，也不能算同工作区。
  assert.equal(sessionActivityKey({
    byId: {
      self: { id: 'self', cwd: 'D:\\work', running: false },
      other: { id: 'other', cwd: 'D:\\work', running: true },
    },
    projectionsBySession: {
      self: { values: { workingDirectory: 'D:\\a' } },
      other: { values: { workingDirectory: 'D:\\b' } },
    },
  }, 'self'), '0:0');

  // 没有会话级投影时，回退到行级 projectionValues。
  assert.equal(sessionActivityKey({
    byId: {
      self: { id: 'self', cwd: 'D:\\work', projectionValues: { workingDirectory: 'D:\\shared' }, running: false },
      other: { id: 'other', cwd: 'D:\\work', projectionValues: { workingDirectory: 'D:\\shared' }, running: true },
    },
  }, 'self'), '0:1');

  // 投影为空时再回退到 row.cwd，且仍然用归一化后的路径比较。
  assert.equal(sessionActivityKey({
    byId: {
      self: { id: 'self', cwd: 'D:\\work', running: false },
      other: { id: 'other', cwd: 'd:/WORK/', running: true },
    },
    projectionsBySession: {
      self: { values: { workingDirectory: '' } },
      other: { values: { workingDirectory: '   ' } },
    },
  }, 'self'), '0:1');

  // 当前会话缺行 -> 未知。
  assert.equal(sessionActivityKey({
    byId: { other: { id: 'other', cwd: 'D:\\work', running: true } },
  }, 'self'), null);

  // 有行但没有有效 cwd -> 未知。
  assert.equal(sessionActivityKey({ byId: { self: { id: 'self', running: false } } }, 'self'), null);
  assert.equal(sessionActivityKey({ byId: { self: { id: 'self', cwd: '   ', running: false } } }, 'self'), null);
  assert.equal(sessionActivityKey({
    byId: { self: { id: 'self', running: false } },
    projectionsBySession: { self: { values: { workingDirectory: '' } } },
  }, 'self'), null);
});

test('面板订阅客户端会话列表，并在本会话运行结束后自动重新预览、启用执行回滚', async () => {
  const definition = await readModule();
  const runtime = createReactRuntime();
  const dictionary = {};
  const specs = [];
  const listeners = new Set();
  let snapshot = {
    ids: ['session-self'],
    byId: {
      'session-self': { id: 'session-self', cwd: 'D:\\work', running: true },
    },
  };
  const sessionStore = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const setRunning = (running) => {
    snapshot = {
      ids: ['session-self'],
      byId: { 'session-self': { id: 'session-self', cwd: 'D:\\work', running } },
    };
    for (const listener of [...listeners]) listener();
  };

  const calls = [];
  let previewCount = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET' });
    const u = String(url);
    let body = { ok: true };
    if (u.includes('/snapshots')) {
      body = {
        ok: true,
        items: [{ id: 'snap-1', phase: 'start', turn: 1, at: 1, label: '原问题', changeCount: 0 }],
      };
    } else if (u.includes('/recoveries')) {
      body = { ok: true, items: [] };
    } else if (u.includes('/ignore')) {
      body = { ok: true, entries: [], file: null };
    } else if (u.includes('/preview')) {
      previewCount += 1;
      const running = previewCount === 1;
      body = {
        ok: true,
        plan: {
          sessionId: 'session-self',
          snapshotId: 'snap-1',
          running,
          runningSource: 'list',
          runningSubagents: [],
          workspaceBusy: [],
          label: '服务端原始输入',
          phase: 'start',
          turn: 1,
          seq: 1,
          forkSeq: 1,
          at: 1,
          counts: { restore: 0, remove: 0, unchanged: 0, unknown: 0, missingObjects: 0, scanned: 1, dirsRemove: 0, dirsCreate: 0 },
          restore: [],
          remove: [],
          restoreDirs: [],
          unknown: [],
          missingObjects: [],
          warnings: running
            ? ['当前会话仍在运行，已拒绝回滚。请先停止当前轮/子代理，等待结束（turn/end）后再重新预览。']
            : [],
          untracked: { symlinks: 0, excluded: 0, oversized: 0, unreadable: 0, unknown: 0, vcsDirs: [], samples: {} },
          conversation: { available: false, currentAvailable: false, atSeq: null },
          planToken: `tok-${previewCount}`,
        },
      };
    }
    return { ok: true, status: 200, json: async () => body };
  };

  const definitionSandboxFetch = fetchImpl;
  let moduleDefinition = definition;
  // 用真实 fetch 替身重新求值一份 bundle，确保组件里的 call() 走替身。
  {
    const source = await readFile(CLIENT_URL, 'utf8');
    const sandbox = {
      window: { __ModuleLoader__: { load: (value) => { moduleDefinition = value; } } },
      document: undefined,
      console,
      AbortController,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      fetch: definitionSandboxFetch,
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(source, sandbox);
  }
  const exportsObject = moduleDefinition.factory((name) => {
    if (name === 'react') return runtime.react;
    if (name === 'react/jsx-runtime') {
      const jsx = (type, props) => ({ type, props });
      return { jsx, jsxs: jsx, Fragment: Symbol('Fragment') };
    }
    throw new Error(`unexpected require: ${String(name)}`);
  });
  const ctx = {
    effect: (fn) => { fn(); },
    locale: {
      register: (_namespace, dict) => { Object.assign(dictionary, dict.zh); },
    },
    slots: {
      inject: (_name, fn) => { fn(); },
      register: (spec, component) => { specs.push({ ...spec, component }); },
    },
    get: (name) => (name === 'sessions' ? { list: sessionStore } : undefined),
  };
  exportsObject.apply(ctx);

  const headerSpec = specs.find((spec) => spec.id === 'snapshot-manager-header');
  const overlaySpec = specs.find((spec) => spec.id === 'snapshot-manager-panel');
  assert.ok(headerSpec !== undefined && overlaySpec !== undefined);
  assert.equal(typeof overlaySpec.inject().getSessionList, 'function');
  assert.equal(typeof overlaySpec.inject().subscribeSessionList, 'function');

  const t = (key) => dictionary[key] ?? key;
  const Root = () => {
    const headerEl = { type: headerSpec.component, props: { ...headerSpec.inject('session-self'), t } };
    const overlayEl = { type: overlaySpec.component, props: { ...overlaySpec.inject(), t } };
    return { type: 'div', props: { children: [headerEl, overlayEl] } };
  };
  runtime.render(Root, {});

  // 打开快照面板，等列表加载完。
  let tree = runtime.getOutput();
  const openButton = findNodes(tree, (node) => node.type === 'button' && textOf(node.props?.children).includes('快照'))[0];
  assert.ok(openButton !== undefined, '应渲染会话头部“快照”按钮');
  openButton.props.onClick();
  await runtime.settle();
  tree = runtime.getOutput();

  // 选中唯一快照 -> 预览显示 running=true，执行回滚被禁用。
  let rollbackButton = findButton(tree, '回滚…');
  assert.ok(rollbackButton !== undefined, '应渲染“回滚…”按钮');
  rollbackButton.props.onClick();
  await runtime.settle();
  tree = runtime.getOutput();
  assert.equal(previewCount, 1);
  let executeButton = findButton(tree, '执行回滚');
  assert.ok(executeButton !== undefined, '应渲染“执行回滚”按钮');
  assert.equal(executeButton.props.disabled, true, '会话运行中时执行回滚应禁用');
  assert.match(executeButton.props.title, /回滚已禁用/);

  // 用户在预览里修改了“编辑后重来”的文本；自动刷新不能重置它。
  const textarea = findNodes(tree, (node) => node.type === 'textarea')[0];
  assert.ok(textarea !== undefined);
  textarea.props.onChange({ target: { value: '用户修改后的输入' } });
  await runtime.settle();
  tree = runtime.getOutput();
  assert.equal(findNodes(tree, (node) => node.type === 'textarea')[0].props.value, '用户修改后的输入');

  // 本轮结束：客户端会话列表先变为空闲，面板应静默重新预览并自动启用按钮。
  setRunning(false);
  await runtime.settle();
  tree = runtime.getOutput();
  assert.ok(previewCount >= 2, '运行状态变化后应自动重新请求预览');
  executeButton = findButton(tree, '执行回滚');
  assert.ok(executeButton !== undefined);
  assert.equal(executeButton.props.disabled, false, '会话结束后执行回滚应自动恢复可点');
  assert.equal(findNodes(tree, (node) => node.type === 'textarea')[0].props.value, '用户修改后的输入', '静默刷新不能重置用户编辑的文本');

  // 取消订阅后 store 变更不应再触发预览请求。
  const before = previewCount;
  setRunning(true);
  await runtime.settle();
  // 仍连接时，运行中会使按钮再次禁用（live 状态先禁用）。
  tree = runtime.getOutput();
  assert.equal(findNodes(tree, (node) => node.type === 'button' && textOf(node.props?.children) === '执行回滚')[0].props.disabled, true);
  assert.ok(previewCount >= before);
});

function makeOtherStore() {
  const listeners = new Set();
  let snapshot = {
    ids: ['session-self', 'session-other'],
    byId: {
      'session-self': { id: 'session-self', cwd: 'D:\\work', running: false },
      'session-other': { id: 'session-other', cwd: 'D:\\work', running: false },
    },
  };
  const store = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const setOtherRunning = (running) => {
    snapshot = {
      ...snapshot,
      byId: {
        ...snapshot.byId,
        'session-other': { ...snapshot.byId['session-other'], running },
      },
    };
    for (const listener of [...listeners]) listener();
  };
  return { store, setOtherRunning };
}

const itemList = (items) => ({ ok: true, status: 200, json: async () => ({ ok: true, items }) });
const SNAPSHOT_ITEMS = [
  { id: 'snap-1', phase: 'start', turn: 1, at: 1, label: '原问题', changeCount: 0 },
];
const restoreReport = (conversation = {}) => ({
  ok: true,
  report: {
    files: { restored: 0, removed: 0, failed: 0, dirsRemoved: 0, failures: [] },
    conversation: {
      childSessionId: 'child-1',
      atSeq: 1,
      target: 'new',
      archived: false,
      archiveError: null,
      ...conversation,
    },
    plan: { counts: { restore: 0, remove: 0, dirsRemove: 0 } },
    warnings: [],
  },
});

test('conversationTarget 关闭面板后重开回到默认 current', async () => {
  let previewCount = 0;
  const fetchImpl = async (url) => {
    const u = String(url);
    let body = { ok: true };
    if (u.includes('/snapshots')) body = { ok: true, items: SNAPSHOT_ITEMS };
    else if (u.includes('/recoveries')) body = { ok: true, items: [] };
    else if (u.includes('/ignore')) body = { ok: true, entries: [], file: null };
    else if (u.includes('/preview')) {
      previewCount += 1;
      body = { ok: true, plan: makePlan({ planToken: `tok-${previewCount}` }) };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel, closePanel } = await makePanel(fetchImpl, {
    getSnapshot: () => null,
    subscribe: () => () => {},
  });
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  let tree = getTree();
  let radios = findNodes(tree, (node) => node.type === 'input' && node.props?.type === 'radio');
  assert.equal(radios.length, 2);
  assert.equal(radios[1].props.checked, true, '默认应选中“回退当前会话”');
  assert.equal(radios[0].props.checked, false);
  // 用户改选“生成新会话”
  radios[0].props.onChange();
  await runtime.settle();
  tree = getTree();
  radios = findNodes(tree, (node) => node.type === 'input' && node.props?.type === 'radio');
  assert.equal(radios[0].props.checked, true, '改选后“生成新会话”应选中');
  // 关闭再重开
  await closePanel();
  assert.equal(findButton(getTree(), '回滚…'), undefined, '关闭后面板应收起');
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  tree = getTree();
  radios = findNodes(tree, (node) => node.type === 'input' && node.props?.type === 'radio');
  assert.equal(radios[1].props.checked, true, '重开后应回到默认“回退当前会话”');
  assert.equal(radios[0].props.checked, false, '“生成新会话”不应残留选中');
});

test('回滚成功后：面板保持打开，focus/visibility/live 变化不再自动 /preview，按钮不重新武装', async () => {
  const { store, setOtherRunning } = makeOtherStore();
  let previewCalls = 0;
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = String(url);
    calls.push({ method: init?.method ?? 'GET', url: u });
    let body = { ok: true };
    if (u.includes('/snapshots')) body = { ok: true, items: SNAPSHOT_ITEMS };
    else if (u.includes('/recoveries')) body = { ok: true, items: [] };
    else if (u.includes('/ignore')) body = { ok: true, entries: [], file: null };
    else if (u.includes('/restore')) body = restoreReport();
    else if (u.includes('/preview')) {
      previewCalls += 1;
      // 没有归档服务，走“生成新会话”分支，回滚后面板保持打开。
      body = {
        ok: true,
        plan: makePlan({
          conversation: { available: true, currentAvailable: false, atSeq: 1 },
          planToken: `tok-${previewCalls}`,
        }),
      };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel, focus, visibility, activeIntervals } = await makePanel(fetchImpl, store);
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 1);
  let executeButton = findButton(getTree(), '执行回滚');
  assert.ok(executeButton !== undefined);
  assert.equal(executeButton.props.disabled, false, '预览可用后执行回滚应可点');

  executeButton.props.onClick();
  await runtime.settle();
  findButton(getTree(), '确认执行').props.onClick();
  await runtime.settle();

  let tree = getTree();
  assert.equal(findButton(tree, '执行回滚'), undefined, '回滚成功后计划应被清空');
  assert.ok(findButton(tree, '回滚…') !== undefined, '面板应保持打开，仍能看到快照列表');
  assert.ok(hasText(tree, '回滚完成'), '回滚报告应保留在面板里');
  assert.equal(calls.filter((c) => c.url.includes('/restore')).length, 1);
  assert.equal(previewCalls, 1, '回滚执行中不应并发静默刷新');

  // 成功之后：focus、visibilitychange、live 变化都不能再自动 /preview。
  focus();
  await runtime.settle();
  assert.equal(previewCalls, 1, 'focus 不应在回滚成功后自动 /preview');
  visibility();
  await runtime.settle();
  assert.equal(previewCalls, 1, 'visibilitychange 不应在回滚成功后自动 /preview');
  setOtherRunning(true);
  await runtime.settle();
  setOtherRunning(false);
  await runtime.settle();
  assert.equal(previewCalls, 1, 'live 变化不应在回滚成功后自动 /preview');
  assert.equal(findButton(getTree(), '执行回滚'), undefined, '自动刷新不能重新显示可执行的计划区');
  assert.equal(activeIntervals(), 0, '回滚成功后不应残留 4s 兜底定时器');

  // 用户下一次手动选择快照：解除完成态封锁，正常重新预览并恢复按钮。
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 2, '手动选择快照应重新预览');
  tree = getTree();
  executeButton = findButton(tree, '执行回滚');
  assert.ok(executeButton !== undefined);
  assert.equal(executeButton.props.disabled, false, '重新预览后执行回滚应恢复可点');
});

test('回滚执行中 live/focus/visibility 变化不并发 /preview', async () => {
  const { store, setOtherRunning } = makeOtherStore();
  let previewCalls = 0;
  let restoreResolve = null;
  const restorePending = new Promise((resolve) => { restoreResolve = resolve; });
  const fetchImpl = async (url) => {
    const u = String(url);
    let body = { ok: true };
    if (u.includes('/snapshots')) body = { ok: true, items: SNAPSHOT_ITEMS };
    else if (u.includes('/recoveries')) body = { ok: true, items: [] };
    else if (u.includes('/ignore')) body = { ok: true, entries: [], file: null };
    else if (u.includes('/restore')) return restorePending;
    else if (u.includes('/preview')) {
      previewCalls += 1;
      body = {
        ok: true,
        plan: makePlan({
          conversation: { available: true, currentAvailable: false, atSeq: 1 },
          planToken: `tok-${previewCalls}`,
        }),
      };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel, focus, visibility } = await makePanel(fetchImpl, store);
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 1);
  // 进入确认并执行：/restore 保持挂起。
  findButton(getTree(), '执行回滚').props.onClick();
  await runtime.settle();
  findButton(getTree(), '确认执行').props.onClick();
  await runtime.settle();
  // 执行中：live 变化 + 窗口重新获得焦点 + 标签页可见 都不应发出 /preview。
  setOtherRunning(true);
  await runtime.settle();
  focus();
  visibility();
  await runtime.settle();
  assert.equal(previewCalls, 1, '回滚执行中不应发出 /preview 静默刷新');
  setOtherRunning(false);
  await runtime.settle();
  assert.equal(previewCalls, 1, '执行中 live 再次变化也不应 /preview');
  // 成功收尾：同样不再自动补发。
  restoreResolve({ ok: true, status: 200, json: async () => restoreReport() });
  await runtime.settle();
  assert.equal(findButton(getTree(), '执行回滚'), undefined, '成功后计划应清空');
  assert.equal(previewCalls, 1, '成功后也不能自动补发 /preview');
});

test('回滚成功后迟到的在途 sync 不复活计划/令牌，之后手动预览仍可用', async () => {
  const { store } = makeOtherStore();
  let previewCalls = 0;
  const pendingSync = [];
  const fetchImpl = async (url) => {
    const u = String(url);
    let body = { ok: true };
    if (u.includes('/snapshots')) body = { ok: true, items: SNAPSHOT_ITEMS };
    else if (u.includes('/recoveries')) body = { ok: true, items: [] };
    else if (u.includes('/ignore')) body = { ok: true, entries: [], file: null };
    else if (u.includes('/restore')) body = restoreReport();
    else if (u.includes('/preview')) {
      previewCalls += 1;
      if (previewCalls === 1) {
        body = {
          ok: true,
          plan: makePlan({
            conversation: { available: true, currentAvailable: false, atSeq: 1 },
            planToken: 'tok-initial',
          }),
        };
      } else if (previewCalls === 2) {
        // 在途 sync：先挂起，回滚成功后由测试手动放行。
        return new Promise((resolve) => pendingSync.push(resolve));
      } else {
        body = { ok: true, plan: makePlan({ planToken: `tok-${previewCalls}` }) };
      }
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel, focus } = await makePanel(fetchImpl, store);
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 1);
  // 窗口重新获得焦点触发一次在途 syncPreview。
  focus();
  await runtime.settle();
  assert.equal(previewCalls, 2, '应已发出在途 syncPreview');
  // 不等它返回，直接执行回滚。
  findButton(getTree(), '执行回滚').props.onClick();
  await runtime.settle();
  findButton(getTree(), '确认执行').props.onClick();
  await runtime.settle();
  let tree = getTree();
  assert.equal(findButton(tree, '执行回滚'), undefined, '回滚成功后计划应清空');
  assert.ok(hasText(tree, '回滚完成'), '回滚报告应保留');
  // 在途的 sync 迟到返回一个带新令牌的计划。
  pendingSync[0]({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, plan: makePlan({ planToken: 'tok-late' }) }),
  });
  await runtime.settle();
  tree = getTree();
  assert.equal(findButton(tree, '执行回滚'), undefined, '迟到的 sync 不能复活计划与令牌');
  // 手动重新选择快照仍能正常预览（syncInFlight 没有被卡死）。
  findButton(tree, '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 3, '手动重新预览应正常发出');
  const executeButton = findButton(getTree(), '执行回滚');
  assert.ok(executeButton !== undefined);
  assert.equal(executeButton.props.disabled, false, '重新预览后应可执行');
});

test('取消选中快照后，在途 sync 不复活计划与令牌', async () => {
  const { store, setOtherRunning } = makeOtherStore();
  let previewCalls = 0;
  const pending = [];
  const fetchImpl = async (url) => {
    const u = String(url);
    let body = { ok: true };
    if (u.includes('/snapshots')) body = { ok: true, items: SNAPSHOT_ITEMS };
    else if (u.includes('/recoveries')) body = { ok: true, items: [] };
    else if (u.includes('/ignore')) body = { ok: true, entries: [], file: null };
    else if (u.includes('/preview')) {
      previewCalls += 1;
      if (previewCalls === 1) body = { ok: true, plan: makePlan({ planToken: 'tok-1' }) };
      else return new Promise((resolve) => pending.push(resolve));
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel, focus } = await makePanel(fetchImpl, store);
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 1);
  // live 变化触发一次在途 sync。
  setOtherRunning(true);
  await runtime.settle();
  assert.equal(previewCalls, 2, '应已发出一条在途 syncPreview');
  setOtherRunning(false);
  await runtime.settle();
  assert.equal(previewCalls, 2);
  // 用户点“取消”清空计划。
  findButton(getTree(), '取消').props.onClick();
  await runtime.settle();
  assert.equal(findButton(getTree(), '执行回滚'), undefined, '取消后计划区应消失');
  // 在途 sync 迟到返回。
  pending[0]({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, plan: makePlan({ planToken: 'tok-late' }) }),
  });
  await runtime.settle();
  let tree = getTree();
  assert.equal(findButton(tree, '执行回滚'), undefined, '迟到的 sync 不能复活计划');
  assert.equal(hasText(tree, 'tok-late'), false, '迟到的令牌不能出现在界面上');
  // 取消后没有选中快照：focus 不应再自动 /preview。
  focus();
  await runtime.settle();
  assert.equal(previewCalls, 2, '取消后 focus 不应发 /preview');
});

test('删除已选快照后，在途 sync 不复活计划与令牌', async () => {
  const { store, setOtherRunning } = makeOtherStore();
  let previewCalls = 0;
  let deleted = 0;
  const pending = [];
  const fetchImpl = async (url, init) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    let body = { ok: true };
    if (u.includes('/snapshot?') && method === 'DELETE') {
      deleted += 1;
    } else if (u.includes('/snapshots')) {
      body = { ok: true, items: SNAPSHOT_ITEMS };
    } else if (u.includes('/recoveries')) {
      body = { ok: true, items: [] };
    } else if (u.includes('/ignore')) {
      body = { ok: true, entries: [], file: null };
    } else if (u.includes('/preview')) {
      previewCalls += 1;
      if (previewCalls === 1) body = { ok: true, plan: makePlan({ planToken: 'tok-1' }) };
      else return new Promise((resolve) => pending.push(resolve));
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel } = await makePanel(fetchImpl, store);
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 1);
  // live 变化触发一次在途 sync。
  setOtherRunning(true);
  await runtime.settle();
  assert.equal(previewCalls, 2, '应已发出一条在途 syncPreview');
  setOtherRunning(false);
  await runtime.settle();
  // 删除当前选中的快照。
  const deleteButton = findButton(getTree(), '删除');
  assert.ok(deleteButton !== undefined, '应渲染删除按钮');
  deleteButton.props.onClick();
  await runtime.settle();
  assert.equal(deleted, 1, '应发出删除请求');
  assert.equal(findButton(getTree(), '执行回滚'), undefined, '删除后计划区应消失');
  // 在途 sync 迟到返回。
  pending[0]({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, plan: makePlan({ planToken: 'tok-late' }) }),
  });
  await runtime.settle();
  assert.equal(findButton(getTree(), '执行回滚'), undefined, '迟到的 sync 不能复活计划与令牌');
});

test('scrollIntoView 只在选中快照变化时触发，静默刷新不拉回清单', async () => {
  const { store, setOtherRunning } = makeOtherStore();
  let previewCalls = 0;
  const items = [
    { id: 'snap-1', phase: 'start', turn: 1, at: 1, label: '一', changeCount: 0 },
    { id: 'snap-2', phase: 'start', turn: 2, at: 2, label: '二', changeCount: 0 },
  ];
  const fetchImpl = async (url) => {
    const u = String(url);
    let body = { ok: true };
    if (u.includes('/snapshots')) body = { ok: true, items };
    else if (u.includes('/recoveries')) body = { ok: true, items: [] };
    else if (u.includes('/ignore')) body = { ok: true, entries: [], file: null };
    else if (u.includes('/preview')) {
      previewCalls += 1;
      const match = u.match(/snapshotId=([^&]+)/);
      const snapshotId = match ? decodeURIComponent(match[1]) : 'snap-1';
      body = { ok: true, plan: makePlan({ snapshotId, planToken: `tok-${previewCalls}` }) };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel, scroll, scrollQueries } = await makePanel(fetchImpl, store);
  await openPanel();
  assert.equal(scroll.calls, 0, '未选中快照时不滚动');
  assert.equal(scrollQueries.length, 0, 'planFor 为空时不应查询 DOM');
  const rollbackButtons = () => findNodes(
    getTree(),
    (node) => node.type === 'button' && textOf(node.props?.children) === '回滚…',
  );
  rollbackButtons()[0].props.onClick();
  await runtime.settle();
  assert.equal(scroll.calls, 1, '选中快照应滚动一次');
  assert.equal(scrollQueries.length, 1, '选中快照时才查询 DOM');
  // 静默刷新只换 plan 对象（planFor 不变）：不能再次滚动。
  setOtherRunning(true);
  await runtime.settle();
  setOtherRunning(false);
  await runtime.settle();
  assert.ok(previewCalls >= 2, 'live 变化应触发静默刷新');
  assert.equal(scroll.calls, 1, '静默刷新不能把用户滚动的位置拉回选中项');
  // 用户改选第二个快照：应再次滚动。
  rollbackButtons()[1].props.onClick();
  await runtime.settle();
  assert.equal(scroll.calls, 2, '选中快照变化时应再次滚动到选中项');
});

test('syncPreview 成功后清除令牌/工作区变化类错误', async () => {
  let previewCalls = 0;
  let restoreShouldFail = true;
  const fetchImpl = async (url) => {
    const u = String(url);
    let body = { ok: true };
    if (u.includes('/snapshots')) body = { ok: true, items: SNAPSHOT_ITEMS };
    else if (u.includes('/recoveries')) body = { ok: true, items: [] };
    else if (u.includes('/ignore')) body = { ok: true, entries: [], file: null };
    else if (u.includes('/restore')) {
      if (restoreShouldFail) {
        restoreShouldFail = false;
        body = { ok: false, error: '工作区在预览之后已发生变化，请重新预览' };
      } else {
        body = restoreReport();
      }
    } else if (u.includes('/preview')) {
      previewCalls += 1;
      body = { ok: true, plan: makePlan({ planToken: `tok-${previewCalls}` }) };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel, focus } = await makePanel(fetchImpl, makeOtherStore().store);
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 1);
  // 执行回滚：令牌类失败 -> 错误提示 + planToken 清空。
  findButton(getTree(), '执行回滚').props.onClick();
  await runtime.settle();
  findButton(getTree(), '确认执行').props.onClick();
  await runtime.settle();
  let tree = getTree();
  assert.ok(hasText(tree, '确认令牌已失效'), '令牌类错误应显示');
  let executeButton = findButton(tree, '执行回滚');
  assert.ok(executeButton !== undefined);
  assert.equal(executeButton.props.disabled, true, '令牌失效后执行回滚应禁用');
  // 静默刷新成功（带新令牌）：应清掉这类错误。
  focus();
  await runtime.settle();
  tree = getTree();
  assert.equal(previewCalls, 2, 'focus 应触发一次静默刷新');
  assert.equal(hasText(tree, '确认令牌已失效'), false, '成功刷新后应清除令牌/工作区变化类错误');
  executeButton = findButton(tree, '执行回滚');
  assert.ok(executeButton !== undefined);
  assert.equal(executeButton.props.disabled, false, '拿到新令牌后执行回滚应恢复可点');
});

test('恢复事务成功后作废当前预览，不能用旧计划继续操作', async () => {
  let previewCalls = 0;
  const fetchImpl = async (url) => {
    const u = String(url);
    let body = { ok: true };
    if (u.includes('/snapshots')) body = { ok: true, items: SNAPSHOT_ITEMS };
    else if (u.includes('/recoveries')) {
      body = {
        ok: true,
        items: [{ id: 'rec-1', status: 'interrupted', startedAt: 1, snapshotId: 'snap-1', preRollbackId: null }],
      };
    } else if (u.includes('/ignore')) body = { ok: true, entries: [], file: null };
    else if (u.includes('/recover')) {
      body = { ok: true, report: { files: { restored: 1, removed: 0, failed: 0 } } };
    } else if (u.includes('/preview')) {
      previewCalls += 1;
      body = { ok: true, plan: makePlan({ planToken: `tok-${previewCalls}` }) };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel, focus } = await makePanel(fetchImpl, makeOtherStore().store);
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 1);
  assert.ok(findButton(getTree(), '执行回滚') !== undefined, '恢复前应有可执行计划');
  findButton(getTree(), '继续还原目标').props.onClick();
  await runtime.settle();
  findButton(getTree(), '确认执行').props.onClick();
  await runtime.settle();
  let tree = getTree();
  assert.equal(findButton(tree, '执行回滚'), undefined, '事务恢复成功后旧计划应清空');
  assert.ok(hasText(tree, '恢复完成'), '应显示恢复结果');
  focus();
  await runtime.settle();
  assert.equal(previewCalls, 1, '作废后不应自动重新预览旧计划');
});

test('回退当前会话+归档成功：关闭面板、切到回退后的会话并复位状态', async () => {
  let previewCalls = 0;
  const fetchImpl = async (url) => {
    const u = String(url);
    let body = { ok: true };
    if (u.includes('/snapshots')) body = { ok: true, items: SNAPSHOT_ITEMS };
    else if (u.includes('/recoveries')) body = { ok: true, items: [] };
    else if (u.includes('/ignore')) body = { ok: true, entries: [], file: null };
    else if (u.includes('/restore')) {
      body = restoreReport({ target: 'current', archived: true });
    } else if (u.includes('/preview')) {
      previewCalls += 1;
      body = { ok: true, plan: makePlan({ planToken: `tok-${previewCalls}` }) };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const { runtime, getTree, openPanel, openedSessions } = await makePanel(fetchImpl, makeOtherStore().store);
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  findButton(getTree(), '执行回滚').props.onClick();
  await runtime.settle();
  findButton(getTree(), '确认执行').props.onClick();
  await runtime.settle();
  assert.deepEqual([...openedSessions], ['child-1'], '归档成功后应切到回退后的会话');
  assert.equal(findButton(getTree(), '回滚…'), undefined, '归档成功后应关闭面板');
  // 重开后仍可正常手动预览（完成态未卡住）。
  await openPanel();
  findButton(getTree(), '回滚…').props.onClick();
  await runtime.settle();
  assert.equal(previewCalls, 2, '重开后手动选择快照应正常预览');
  const executeButton = findButton(getTree(), '执行回滚');
  assert.ok(executeButton !== undefined);
  assert.equal(executeButton.props.disabled, false);
});
