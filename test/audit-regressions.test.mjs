import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  DEFAULT_MANAGED_IGNORES,
  managedIgnoreFile,
  readManagedIgnore,
  safeSegment,
  SnapshotService,
} from '../lib/host.js';

const logger = { info() {}, warn() {}, error() {} };
const noServices = { get: () => undefined };

async function fixture(prefix) {
  const base = await mkdtemp(join(tmpdir(), prefix));
  const cwd = join(base, 'workspace');
  const root = join(base, 'store');
  await mkdir(cwd, { recursive: true });
  await mkdir(root, { recursive: true });
  return { base, cwd, root };
}

/** 独立临时 root + 独立的 dshHome，绝不触碰真实 ~/.dsh。 */
function makeService(base, root, options = {}, ctx = noServices) {
  return new SnapshotService(ctx, {
    root,
    dshHome: join(base, 'dsh-home'),
    excludeGitignoredDirs: false,
    ...options,
  }, logger);
}

async function recordOf(service, sessionId, snapshotId) {
  const records = await service.store.listSnapshots(sessionId);
  return records.find((item) => item.id === snapshotId);
}

async function captureManual(service, session, info = {}) {
  const result = await service.capture(session, 'manual', info);
  const record = await recordOf(service, session.id, result.record.id);
  assert.ok(record, '快照记录应已落盘');
  return { result, record };
}

async function exists(path) {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

async function waitForJournalText(file, needle) {
  for (let i = 0; i < 100; i += 1) {
    const text = await readFile(file, 'utf8').catch(() => '');
    if (text.includes(needle)) return text;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`journal 在 2.5 秒内没有写入 ${needle}：${file}`);
}

function hasGit() {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

const gitAvailable = hasGit();

function initRepo(cwd) {
  execFileSync('git', ['init', '-q'], { cwd, stdio: 'ignore', windowsHide: true });
}

function fakeController(calls, extra = {}) {
  return {
    async list() { return { items: [] }; },
    async fork() { calls.fork += 1; return { sessionId: `child-${calls.fork}` }; },
    async prompt() { calls.prompt += 1; return { accepted: true }; },
    ...extra,
  };
}

function fakeRegistry(calls) {
  return {
    archivedSessionIds: [],
    async archiveSession(id) {
      calls.archive.push(id);
      this.archivedSessionIds.push(id);
    },
  };
}

/** 在目录树里找包含指定文本的文件（跳过 skip 路径），用于损坏清单备份的宽松断言。 */
async function findText(dir, needle, skip, depth = 0) {
  if (depth > 3) return false;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (skip !== undefined && path === skip) continue;
    if (entry.isDirectory()) {
      if (await findText(path, needle, skip, depth + 1)) return true;
      continue;
    }
    const text = await readFile(path, 'utf8').catch(() => null);
    if (text !== null && text.includes(needle)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// A. 工作区根目录不可读：capture 拒绝；旧记录 unknownDirs:[''] 时预览/回滚不删文件
// ---------------------------------------------------------------------------

test('A 工作区根目录被改名或替换成文件时 capture 拒绝且不写快照', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-a-root-');
  const offline = `${cwd}-offline`;
  try {
    await writeFile(join(cwd, 'a.txt'), 'alpha', 'utf8');
    await mkdir(join(cwd, 'src'), { recursive: true });
    await writeFile(join(cwd, 'src', 'main.js'), 'code', 'utf8');
    const service = makeService(base, root);
    const session = { id: 's-audit-a', header: { cwd } };
    const { record: good } = await captureManual(service, session);
    assert.equal((await service.store.listSnapshots(session.id)).length, 1);

    // 场景 1：根目录被改名（路径不存在）。
    await rename(cwd, offline);
    await assert.rejects(
      service.capture(session, 'manual', {}),
      undefined,
      '工作区根目录不可读时 capture 必须抛错，不能写出空树快照',
    );
    assert.equal(
      (await service.store.listSnapshots(session.id)).length,
      1,
      '根目录不可读的失败采集不得写新记录',
    );

    // 场景 2：根目录路径被替换成一个文件（ENOTDIR）。
    await writeFile(cwd, 'this is a file, not a directory', 'utf8');
    await assert.rejects(
      service.capture(session, 'manual', {}),
      undefined,
      '工作区根目录变成文件时 capture 必须抛错',
    );
    const records = await service.store.listSnapshots(session.id);
    assert.equal(records.length, 1, '根目录变成文件的失败采集不得写新记录');
    for (const record of records) {
      assert.notDeepEqual(record.unknownDirs, [''], `不得留下 unknownDirs:[''] 的坏记录：${record.id}`);
      assert.notEqual(
        record.full === true && Object.keys(record.changes ?? {}).length === 0,
        true,
        `不得留下空树 full 记录：${record.id}`,
      );
    }

    // 工作区恢复后可读，原快照仍能正常预览。
    await rm(cwd, { force: true });
    await rename(offline, cwd);
    const preview = await service.preview(session.id, good.id);
    assert.equal(preview.remove.some((item) => item.rel === 'a.txt'), false);
    assert.equal(preview.remove.some((item) => item.rel === 'src/main.js'), false);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("A 旧记录 unknownDirs:[''] 时 preview 把当前文件全部当 unknown，restore 不删除", async () => {
  const { base, cwd, root } = await fixture('dsh-audit-a-legacy-');
  try {
    await writeFile(join(cwd, 'a.txt'), 'alpha', 'utf8');
    await writeFile(join(cwd, 'b.txt'), 'beta', 'utf8');
    const service = makeService(base, root);
    const session = { id: 's-audit-a-legacy', header: { cwd } };
    const { record } = await captureManual(service, session);
    // 模拟历史坏记录：根目录当时不可读，unknownDirs 里是空串。
    await service.store.putSnapshot({ ...record, unknownDirs: [''] });

    const preview = await service.preview(session.id, record.id);
    assert.equal(preview.remove.length, 0, 'unknownDirs:[""] 意味着整根目录未知，不得给出任何 remove');
    const unknownRels = preview.unknown.map((item) => item.rel);
    assert.ok(unknownRels.includes('a.txt'), `a.txt 应作为 unknown 跳过：${JSON.stringify(preview.unknown)}`);
    assert.ok(unknownRels.includes('b.txt'), `b.txt 应作为 unknown 跳过：${JSON.stringify(preview.unknown)}`);

    const report = await service.restore({
      sessionId: session.id,
      snapshotId: record.id,
      files: true,
      conversation: false,
      planToken: preview.planToken,
    });
    assert.equal(report.files.removed, 0);
    assert.equal(await readFile(join(cwd, 'a.txt'), 'utf8'), 'alpha');
    assert.equal(await readFile(join(cwd, 'b.txt'), 'utf8'), 'beta');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// B. 排除规则变化不误伤：旧快照必须按采集当时的排除规则解释
// ---------------------------------------------------------------------------

test('B 删除默认 *.log 清单条目后，回滚旧快照不删除 debug.log', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-b-log-');
  try {
    await writeFile(join(cwd, 'debug.log'), 'important pre-existing log', 'utf8');
    await writeFile(join(cwd, 'keep.js'), 'code', 'utf8');
    const service = makeService(base, root);
    const session = { id: 's-audit-b-log', header: { cwd } };
    const { record } = await captureManual(service, session);
    assert.equal(
      Object.prototype.hasOwnProperty.call(record.changes, 'debug.log'),
      false,
      '默认清单 *.log 生效时 debug.log 不应被纳入快照',
    );

    await service.removeManagedIgnore(session.id, { kind: 'pattern', value: '*.log' });
    const preview = await service.preview(session.id, record.id);
    assert.equal(
      preview.remove.some((item) => item.rel === 'debug.log'),
      false,
      '删除 *.log 清单条目后，旧快照回滚不得把 debug.log 当快照后新建删除',
    );
    assert.ok(
      preview.unknown.some((item) => item.rel === 'debug.log'),
      `debug.log 应作为未知路径跳过：${JSON.stringify(preview.unknown)}`,
    );

    const report = await service.restore({
      sessionId: session.id,
      snapshotId: record.id,
      files: true,
      conversation: false,
      planToken: preview.planToken,
    });
    assert.equal(report.files.failed, 0);
    assert.equal(await readFile(join(cwd, 'debug.log'), 'utf8'), 'important pre-existing log');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('B 放宽 config.excludes 后，回滚旧快照不删除 generated/build.js', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-b-excl-relax-');
  try {
    await mkdir(join(cwd, 'generated'), { recursive: true });
    await writeFile(join(cwd, 'generated', 'build.js'), 'generated asset', 'utf8');
    await writeFile(join(cwd, 'keep.js'), 'code', 'utf8');
    const strict = makeService(base, root, { excludes: ['generated'] });
    const session = { id: 's-audit-b-excl-relax', header: { cwd } };
    const { record } = await captureManual(strict, session);
    assert.equal(
      Object.prototype.hasOwnProperty.call(record.changes, 'generated/build.js'),
      false,
      '采集时 excludes 含 generated，build.js 不应被纳入',
    );

    // 部署/重启后 excludes 被放宽（不再排除 generated），用新实例预览旧快照。
    const relaxed = makeService(base, root, { excludes: [] });
    const preview = await relaxed.preview(session.id, record.id);
    assert.equal(
      preview.remove.some((item) => item.rel === 'generated/build.js'),
      false,
      '旧快照采集时 generated 被排除，回滚放宽后不得把 build.js 当新建删除',
    );
    assert.ok(
      preview.unknown.some((item) => item.rel === 'generated/build.js'),
      `generated/build.js 应作为未知路径跳过：${JSON.stringify(preview.unknown)}`,
    );

    const report = await relaxed.restore({
      sessionId: session.id,
      snapshotId: record.id,
      files: true,
      conversation: false,
      planToken: preview.planToken,
    });
    assert.equal(report.files.failed, 0);
    assert.equal(await readFile(join(cwd, 'generated', 'build.js'), 'utf8'), 'generated asset');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('B 收紧 config.excludes 并刷新索引后，回滚旧快照不覆盖 cache/gen.js', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-b-excl-tight-');
  try {
    await writeFile(join(cwd, 'keep.js'), 'code', 'utf8');
    await mkdir(join(cwd, 'cache'), { recursive: true });
    await writeFile(join(cwd, 'cache', 'gen.js'), 'v1', 'utf8');
    const open = makeService(base, root, { excludes: [] });
    const session = { id: 's-audit-b-excl-tight', header: { cwd } };
    const { record } = await captureManual(open, session);
    assert.equal(record.changes['cache/gen.js'] !== undefined, true, '采集时 cache/gen.js 应在快照内');

    // 快照之后内容变为 v2；随后排除规则收紧，并用同 root 的新实例采集一次刷新全局索引。
    await writeFile(join(cwd, 'cache', 'gen.js'), 'v2', 'utf8');
    const closed = makeService(base, root, { excludes: ['cache'] });
    await closed.capture({ id: session.id, header: { cwd } }, 'manual', {});

    const preview = await closed.preview(session.id, record.id);
    assert.equal(
      preview.restore.some((item) => item.rel === 'cache/gen.js'),
      false,
      '当前 excludes 已排除 cache，旧快照不得写回/覆盖 cache/gen.js',
    );
    assert.ok(
      preview.unknown.some((item) => item.rel === 'cache/gen.js'),
      `cache/gen.js 应作为未知路径跳过：${JSON.stringify(preview.unknown)}`,
    );

    const report = await closed.restore({
      sessionId: session.id,
      snapshotId: record.id,
      files: true,
      conversation: false,
      planToken: preview.planToken,
    });
    assert.equal(report.files.failed, 0);
    assert.equal(await readFile(join(cwd, 'cache', 'gen.js'), 'utf8'), 'v2');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// C. journal 按 cwd 隔离
// ---------------------------------------------------------------------------

test('C /cd 到 B 后写的同名文件不进入 A 旧快照的 session 范围，且 B 的写入仍可回滚', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-c-journal-');
  const A = cwd;
  const B = join(base, 'other');
  try {
    await mkdir(B, { recursive: true });
    const service = makeService(base, root);
    const session = { id: 's-audit-c', header: { cwd: A } };
    await writeFile(join(A, 'base.txt'), 'base', 'utf8');
    const { record: snapA } = await captureManual(service, session, { seq: 1, forkSeq: 1, turn: 1 });

    // /cd 到 B，然后本会话在 B 写 newtmp.txt（journal 应绑定 cwd=B）。
    service.onSessionEvent(session, { seq: 10, type: 'working-directory/change', data: { cwd: B } });
    assert.equal(service.meta.get(session.id)?.cwd, B, 'working-directory/change 应更新会话 cwd');
    await writeFile(join(B, 'newtmp.txt'), 'from session in B', 'utf8');
    service.onSessionEvent(session, {
      seq: 11,
      type: 'tool/call',
      data: { name: 'write', arguments: JSON.stringify({ file_path: 'newtmp.txt', content: 'from session in B' }) },
    });
    await waitForJournalText(service.journalPath(session.id), 'newtmp.txt');

    // 另一个进程在 A 创建同名 newtmp.txt，会话从未写过 A 的这份。
    await writeFile(join(A, 'newtmp.txt'), 'created in A by someone else', 'utf8');
    const previewA = await service.preview(session.id, snapA.id);
    assert.equal(
      previewA.sessionScope.remove.some((item) => item.rel === 'newtmp.txt'),
      false,
      'B 的 journal 记录不得让 A 快照的 session 范围把 A/newtmp.txt 当本会话新建删除',
    );
    await service.restore({
      sessionId: session.id,
      snapshotId: snapA.id,
      files: true,
      scope: 'session',
      conversation: false,
      planToken: previewA.planToken,
    });
    assert.equal(await readFile(join(A, 'newtmp.txt'), 'utf8'), 'created in A by someone else');

    // B 的写入仍应被 journal 记录，并能作用于 B 的旧快照。
    service.onSessionEvent(session, { seq: 20, type: 'working-directory/change', data: { cwd: B } });
    const { record: snapB } = await captureManual(service, session, { seq: 21, forkSeq: 21, turn: 1 });
    assert.equal(Object.prototype.hasOwnProperty.call(snapB.changes, 'newtmp.txt'), true, 'B 快照应纳入 newtmp.txt');
    await writeFile(join(B, 'newtmp.txt'), 'v2 in B', 'utf8');
    const previewB = await service.preview(session.id, snapB.id);
    assert.ok(
      previewB.sessionScope.restore.some((item) => item.rel === 'newtmp.txt'),
      `B 的旧快照应能对 newtmp.txt 使用 session 范围：${JSON.stringify(previewB.sessionScope)}`,
    );
    await service.restore({
      sessionId: session.id,
      snapshotId: snapB.id,
      files: true,
      scope: 'session',
      conversation: false,
      planToken: previewB.planToken,
    });
    assert.equal(await readFile(join(B, 'newtmp.txt'), 'utf8'), 'from session in B');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// D. current 模式 prompt 失败不归档原会话
// ---------------------------------------------------------------------------

async function promptFailureCase(prefix, promptImpl) {
  const { base, cwd, root } = await fixture(prefix);
  try {
    const calls = { fork: 0, prompt: 0, archive: [] };
    const registry = fakeRegistry(calls);
    const controller = fakeController(calls, {
      prompt: async () => {
        calls.prompt += 1;
        return promptImpl();
      },
    });
    const ctx = {
      get: (name) => (name === 'sessionController' ? controller : name === 'workspaceRegistry' ? registry : undefined),
    };
    const service = makeService(base, root, {}, ctx);
    const session = { id: `s-${prefix}`, header: { cwd } };
    await writeFile(join(cwd, 'a.txt'), 'one', 'utf8');
    const { record } = await captureManual(service, session, { seq: 7, forkSeq: 7, turn: 1 });
    const preview = await service.preview(session.id, record.id);
    assert.equal(preview.conversation.currentAvailable, true, '前置条件：current 模式对话回退应可用');
    const report = await service.restore({
      sessionId: session.id,
      snapshotId: record.id,
      files: false,
      conversation: true,
      conversationTarget: 'current',
      promptText: '继续',
      planToken: preview.planToken,
    });
    return { report, calls, registry, sessionId: session.id };
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

test('D current 模式 prompt 抛错时不归档原会话并给出失败原因', async () => {
  const { report, calls, registry, sessionId } = await promptFailureCase(
    'dsh-audit-d-throw-',
    async () => { throw new Error('inbox rejected'); },
  );
  assert.equal(calls.prompt, 1, '应确实尝试过把消息发进子会话');
  assert.equal(report.conversation?.archived, false, 'prompt 失败时原会话不得被标记为已归档');
  assert.equal(calls.archive.length, 0, 'prompt 失败时不得调用 archiveSession');
  assert.equal(registry.archivedSessionIds.includes(sessionId), false, '原会话不得出现在已归档列表');
  assert.notEqual(report.prompt?.accepted, true, 'report.prompt.accepted 不得为 true');
  assert.ok(
    report.warnings.some((text) => String(text).includes('inbox rejected')),
    `warnings 应包含 prompt 失败原因：${JSON.stringify(report.warnings)}`,
  );
});

test('D current 模式 prompt accepted:false 时不归档原会话并给出失败原因', async () => {
  const { report, calls, registry, sessionId } = await promptFailureCase(
    'dsh-audit-d-rejected-',
    async () => ({ accepted: false }),
  );
  assert.equal(calls.prompt, 1);
  assert.equal(report.conversation?.archived, false, 'prompt 未被接受时原会话不得被归档');
  assert.equal(calls.archive.length, 0, 'prompt 未被接受时不得调用 archiveSession');
  assert.equal(registry.archivedSessionIds.includes(sessionId), false);
  assert.notEqual(report.prompt?.accepted, true);
  assert.ok(
    report.warnings.some((text) => /消息|接受|accept|入队|失败/i.test(String(text))),
    `warnings 应说明消息未被接受：${JSON.stringify(report.warnings)}`,
  );
});

// ---------------------------------------------------------------------------
// E. 跨 cwd 对话回退保护
// ---------------------------------------------------------------------------

async function crossCwdSetup(prefix) {
  const { base, cwd, root } = await fixture(prefix);
  const A = cwd;
  const B = join(base, 'other');
  await mkdir(B, { recursive: true });
  const calls = { fork: 0, prompt: 0, archive: [] };
  const registry = fakeRegistry(calls);
  const controller = fakeController(calls);
  const ctx = {
    get: (name) => (name === 'sessionController' ? controller : name === 'workspaceRegistry' ? registry : undefined),
  };
  const service = makeService(base, root, {}, ctx);
  const session = { id: `s-${prefix}`, header: { cwd: A } };
  await writeFile(join(A, 'a.txt'), 'one', 'utf8');
  const { record } = await captureManual(service, session, { seq: 3, forkSeq: 3, turn: 1 });
  await writeFile(join(A, 'a.txt'), 'two', 'utf8');
  service.onSessionEvent(session, { seq: 10, type: 'workspace-root/change', data: { cwd: B } });
  return { base, A, B, root, service, session, record, calls, registry };
}

test('E 跨 cwd 回滚旧快照时跳过对话回退，且恢复点不把会话 cwd 改回 A', async () => {
  const { base, A, B, service, session, record, calls } = await crossCwdSetup('dsh-audit-e-files-');
  try {
    assert.equal(service.meta.get(session.id)?.cwd, B, 'workspace-root/change 应把会话 cwd 更新到 B');
    const preview = await service.preview(session.id, record.id);
    const report = await service.restore({
      sessionId: session.id,
      snapshotId: record.id,
      files: true,
      conversation: true,
      conversationTarget: 'current',
      planToken: preview.planToken,
    });
    const explicitlySkipped = Array.isArray(report.warnings)
      && report.warnings.some((text) => /跳过对话/.test(String(text)));
    assert.ok(
      calls.fork === 0 || explicitlySkipped,
      '会话当前在 B 而目标快照在 A：不得直接 fork 对话，或报告必须明确指出跳过对话',
    );
    assert.equal(calls.archive.length, 0, '跨 cwd 时不得归档原会话');
    assert.notEqual(report.conversation?.archived, true, '原会话不得被标记为已归档');
    assert.equal(
      service.meta.get(session.id)?.cwd,
      B,
      '回滚前恢复点采集（cwd=A）不得把会话当前 cwd 改回 A',
    );
    assert.equal(await readFile(join(A, 'a.txt'), 'utf8'), 'one', '文件回滚本身仍应完成');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('E 跨 cwd 仅回退对话（files:false）时也跳过 fork 且不归档', async () => {
  const { base, B, service, session, record, calls } = await crossCwdSetup('dsh-audit-e-conv-');
  try {
    assert.equal(service.meta.get(session.id)?.cwd, B, 'workspace-root/change 应把会话 cwd 更新到 B');
    const preview = await service.preview(session.id, record.id);
    let report = null;
    let thrown = null;
    try {
      report = await service.restore({
        sessionId: session.id,
        snapshotId: record.id,
        files: false,
        conversation: true,
        conversationTarget: 'current',
        planToken: preview.planToken,
      });
    } catch (error) {
      thrown = error;
    }
    assert.equal(calls.fork, 0, '仅回退对话时跨 cwd 也不得 fork');
    assert.equal(calls.archive.length, 0);
    assert.notEqual(report?.conversation?.archived, true);
    assert.equal(service.meta.get(session.id)?.cwd, B);
    if (thrown !== null) {
      // 当前实现选择拒绝「只回退对话」而不是静默跳过；只要不 fork、不归档且说明原因，
      // 比回退到错误目录安全。契约要求是“不得 fork”，拒绝同样满足保护目标。
      assert.match(String(thrown.message), /工作区|对话/, `拒绝回退应说明工作区不一致：${String(thrown.message)}`);
    } else {
      assert.ok(
        report.warnings.some((text) => /跳过对话/.test(String(text))),
        `report.warnings 应明确指出跳过对话：${JSON.stringify(report.warnings)}`,
      );
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// F. 损坏记录 fail-closed
// ---------------------------------------------------------------------------

test('F full:true 但缺少 changes 的损坏记录被拒绝，恢复原记录后回滚正常', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-f-corrupt-');
  try {
    await writeFile(join(cwd, 'a.txt'), 'alpha', 'utf8');
    await writeFile(join(cwd, 'b.txt'), 'beta', 'utf8');
    const service = makeService(base, root);
    const session = { id: 's-audit-f', header: { cwd } };
    const { record } = await captureManual(service, session, { seq: 1, forkSeq: 1, turn: 1 });
    const file = join(root, 'sessions', safeSegment(session.id), `${safeSegment(record.id)}.json`);
    const originalText = await readFile(file, 'utf8');
    const corrupt = { ...record, full: true, parent: null };
    delete corrupt.changes;
    await writeFile(file, JSON.stringify(corrupt), 'utf8');

    await assert.rejects(
      service.preview(session.id, record.id),
      undefined,
      '损坏记录不得被解析成空树后给出“删除全部文件”的计划',
    );
    await assert.rejects(
      service.restore({ sessionId: session.id, snapshotId: record.id, files: true, conversation: false }),
      undefined,
      '损坏记录必须拒绝回滚',
    );
    assert.equal(await readFile(join(cwd, 'a.txt'), 'utf8'), 'alpha', '拒绝回滚后 a.txt 必须仍在');
    assert.equal(await readFile(join(cwd, 'b.txt'), 'utf8'), 'beta', '拒绝回滚后 b.txt 必须仍在');
    assert.equal(await exists(join(cwd, 'a.txt')), true);
    assert.equal(await exists(join(cwd, 'b.txt')), true);

    // 恢复原记录后，预览与回滚恢复正常。
    await writeFile(file, originalText, 'utf8');
    await writeFile(join(cwd, 'a.txt'), 'changed', 'utf8');
    const preview = await service.preview(session.id, record.id);
    assert.equal(preview.remove.some((item) => item.rel === 'a.txt' || item.rel === 'b.txt'), false);
    const report = await service.restore({
      sessionId: session.id,
      snapshotId: record.id,
      files: true,
      conversation: false,
      planToken: preview.planToken,
    });
    assert.equal(report.files.failed, 0);
    assert.equal(await readFile(join(cwd, 'a.txt'), 'utf8'), 'alpha');
    assert.equal(await readFile(join(cwd, 'b.txt'), 'utf8'), 'beta');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// G. ignoredDirs 超过 1000 个不静默截断
// ---------------------------------------------------------------------------

test('G 1001 个 gitignore 目录完整写入 ignoredDirs，取消忽略后回滚不删除它们', { skip: !gitAvailable }, async () => {
  const { base, cwd, root } = await fixture('dsh-audit-g-gitignore-');
  try {
    initRepo(cwd);
    const names = [];
    for (let i = 0; i < 1001; i += 1) {
      const dir = `gen${String(i).padStart(4, '0')}`;
      names.push(dir);
      await mkdir(join(cwd, dir), { recursive: true });
      await writeFile(join(cwd, dir, 'data.lock'), `payload-${i}`, 'utf8');
    }
    await writeFile(join(cwd, '.gitignore'), `${names.map((name) => `${name}/`).join('\n')}\n`, 'utf8');
    await writeFile(join(cwd, 'keep.js'), 'code', 'utf8');

    const service = makeService(base, root, { excludeGitignoredDirs: true });
    const session = { id: 's-audit-g', header: { cwd } };
    const { record } = await captureManual(service, session, { seq: 1, forkSeq: 1, turn: 1 });
    assert.equal(
      record.ignoredDirs?.length,
      1001,
      `ignoredDirs 不得被截断到 1000 个（实际 ${record.ignoredDirs?.length}）`,
    );
    assert.ok(record.ignoredDirs.includes('gen1000'), '最后加入的 gen1000 也必须在 ignoredDirs 中');

    // 清空 .gitignore：gen 目录现在读得到，但旧快照当时整棵跳过，回滚不能把它们当新建删除。
    await writeFile(join(cwd, '.gitignore'), '', 'utf8');
    const preview = await service.preview(session.id, record.id);
    assert.equal(
      preview.remove.some((item) => item.rel === 'gen1000/data.lock'),
      false,
      '旧快照采集时 gen1000 被 gitignore 整棵跳过，取消忽略后不得把它当 created-after 删除',
    );
    assert.ok(
      preview.unknown.some((item) => item.rel === 'gen1000/data.lock'),
      `gen1000/data.lock 应作为未知路径跳过：${JSON.stringify(preview.unknown.slice(0, 5))}`,
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// H. autoIgnore 不得静默排除含 .svg 等文本/资产的目录
// ---------------------------------------------------------------------------

test('H 超限时不得把含 120 个 .svg 的 icons 目录自动写入忽略清单', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-h-autoignore-');
  try {
    await mkdir(join(cwd, 'icons'), { recursive: true });
    for (let i = 0; i < 120; i += 1) {
      await writeFile(join(cwd, 'icons', `icon-${String(i).padStart(3, '0')}.svg`), '<svg/>', 'utf8');
    }
    await mkdir(join(cwd, 'src'), { recursive: true });
    await writeFile(join(cwd, 'src', 'main.js'), 'code', 'utf8');
    const service = makeService(base, root, { maxFilesPerSnapshot: 2 });
    const session = { id: 's-audit-h', header: { cwd } };

    let error = null;
    let captured = null;
    try {
      captured = await service.capture(session, 'manual', {});
    } catch (caught) {
      error = caught;
    }

    const managed = await readManagedIgnore(service.config, cwd);
    assert.equal(
      managed.entries.some((entry) => entry.value === 'icons'),
      false,
      `含 .svg 文本资产的 icons 不得被自动加入忽略清单：${JSON.stringify(managed.entries)}`,
    );
    if (error !== null) {
      assert.match(
        String(error.message),
        /maxFilesPerSnapshot/,
        `超限应抛出明确的 maxFilesPerSnapshot 错误，实际：${String(error.message)}`,
      );
    } else {
      const record = await recordOf(service, session.id, captured.record.id);
      const tracked = Object.keys(record.changes ?? {});
      assert.ok(
        tracked.some((rel) => rel.startsWith('icons/')),
        `若采集成功，icons/ 必须在快照范围内（不得静默排除）：${JSON.stringify(tracked.slice(0, 10))}`,
      );
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// I. 损坏的插件忽略清单：不得展示为空并被下一次添加覆盖
// ---------------------------------------------------------------------------

test('I 损坏的忽略清单 JSON 会备份原文件并恢复默认条目，再添加新项', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-i-corrupt-ignore-');
  try {
    const service = makeService(base, root);
    const sessionId = 's-audit-i';
    service.metaFor({ id: sessionId }).cwd = cwd;
    const file = managedIgnoreFile(service.config, cwd);
    await mkdir(dirname(file), { recursive: true });
    const marker = 'AUDIT-CORRUPT-IGNORE-7f3a';
    await writeFile(file, `{ this is not json ${marker}`, 'utf8');

    const listed = await service.listManagedIgnore(sessionId);
    assert.ok(
      listed.entries.length >= DEFAULT_MANAGED_IGNORES.length,
      `损坏清单不应展示为空（实际 ${listed.entries.length} 条）`,
    );
    assert.ok(
      listed.entries.some((entry) => entry.kind === 'pattern' && entry.value === '*.log'),
      '损坏后应回退到默认条目（含 *.log）',
    );

    const added = await service.addManagedIgnore(sessionId, { kind: 'path', value: 'junk' });
    assert.ok(
      DEFAULT_MANAGED_IGNORES.every((value) => added.entries.some((entry) => entry.kind === 'pattern' && entry.value === value)),
      `添加新项后默认条目必须仍在：${JSON.stringify(added.entries)}`,
    );
    assert.ok(
      added.entries.some((entry) => entry.kind === 'path' && entry.value === 'junk' && entry.source === 'manual'),
      '新添加的 junk 应在清单中',
    );

    const inIgnoreDir = await findText(dirname(file), marker, file);
    const inRoot = inIgnoreDir ? true : await findText(root, marker, file);
    assert.ok(inRoot, '原损坏内容应保留在备份文件中（文件名含 .corrupt/.bak 等）');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// J. /cd 兼容 DSH 0.4.0 的 workspace-root/change 与 live workingDirectory
// ---------------------------------------------------------------------------

test('J 冷会话事件日志含 workspace-root/change 时解析到最后的工作目录 B', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-j-cold-');
  const A = cwd;
  const B = join(base, 'other');
  try {
    await mkdir(B, { recursive: true });
    await writeFile(join(B, 'b.txt'), 'in B', 'utf8');
    const controller = {
      async list() { return { items: [{ sessionId: 's-audit-j-cold', cwd: A, running: false }] }; },
    };
    const service = makeService(base, root, {}, {
      get: (name) => (name === 'sessionController' ? controller : undefined),
    });
    // 冷会话：没有 live session、meta 为空；事件日志里只有 header 初始 cwd=A 和一次 workspace-root/change。
    service.readEvents = async () => [
      { seq: 0, type: 'workspace-root/change', data: { cwd: B } },
    ];
    const sessionId = 's-audit-j-cold';
    assert.equal(service.meta.get(sessionId), undefined, '前置条件：meta 应为空');

    const resolved = await service.resolveSessionCwd(sessionId);
    assert.equal(resolved, B, 'resolveSessionCwd 必须采用最后一条 workspace-root/change 的 B');

    const result = await service.captureSynthetic({ sessionId });
    assert.equal(result.record.cwd, B, 'captureSynthetic 必须采集 B 而不是 header 的 A');
    const record = await recordOf(service, sessionId, result.record.id);
    assert.equal(record.cwd, B);
    assert.deepEqual(
      Object.keys(record.changes ?? {}),
      ['b.txt'],
      '应只采集 B 下的 b.txt，而不是 header 的 A（A 初始目录里没有 b.txt）',
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('J 其他会话 list.cwd 是 header A 但 live workingDirectory 在 B 时，B 上回滚判忙', async () => {
  const { base, cwd, root } = await fixture('dsh-audit-j-busy-');
  const A = cwd;
  const B = join(base, 'other');
  try {
    await mkdir(B, { recursive: true });
    await writeFile(join(B, 'a.txt'), 'in B', 'utf8');
    const otherLive = { id: 'other-session', header: { cwd: A }, append() {} };
    const selfLive = { id: 'self-session', header: { cwd: B }, append() {} };
    const controller = {
      async list() {
        return {
          items: [
            { sessionId: 'self-session', cwd: B, running: false },
            // 0.4.0 的 list.cwd 仍是 header 的 A；真实 /cd 后的目录要从 live projection 取。
            { sessionId: 'other-session', cwd: A, running: true },
          ],
        };
      },
    };
    const workingDirectory = {
      get: (session) => (session?.id === 'other-session' || session?.id === 'self-session' ? B : undefined),
    };
    const sessions = {
      get: (id) => (id === 'other-session' ? otherLive : id === 'self-session' ? selfLive : undefined),
    };
    const ctx = {
      get: (name) => {
        if (name === 'sessionController') return controller;
        if (name === 'workingDirectory') return workingDirectory;
        if (name === 'sessions') return sessions;
        return undefined;
      },
    };
    const service = makeService(base, root, {}, ctx);
    const session = { id: 'self-session', header: { cwd: B } };
    const { record } = await captureManual(service, session, { seq: 1, forkSeq: 1, turn: 1 });

    // 另一个会话本轮中途才被插件看到（没见到 turn/start），但 cwd 已在 B。
    const otherMeta = service.metaFor({ id: 'other-session' });
    otherMeta.cwd = B;
    otherMeta.running = null;

    const busy = await service.detectWorkspaceBusy(B, 'self-session');
    assert.ok(
      busy.some((item) => item.sessionId === 'other-session'),
      `list 报 running:true 的其他会话经 live workingDirectory 解析到 B 后应判忙：${JSON.stringify(busy)}`,
    );
    await assert.rejects(
      service.restore({
        sessionId: session.id,
        snapshotId: record.id,
        files: true,
        conversation: false,
      }),
      /同一工作区/,
      '在 B 上回滚必须被同工作区运行中的会话挡住',
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
