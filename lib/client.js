/**
 * dsh-snapshot-manager — 浏览器半边（手写 __ModuleLoader__ bundle，无构建步骤）。
 *
 * 只依赖平台冻结的 seed：react / react/jsx-runtime。
 * UI 一律用自带 DOM + 主题变量（--dsw-alias-*），避免依赖 primitives 的导出面。
 *
 * 三个挂载点：
 *   conversation.session.header.actions  会话头部「快照」按钮
 *   conversation.chat.turnTail           每轮尾部「回到本轮开始 / 编辑并重来」
 *   shell.overlay                        快照时间线面板（含预览与回滚）
 */
window.__ModuleLoader__.load({
  id: 'dsh-snapshot-manager',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const react = require('react');
    const jsxRuntime = require('react/jsx-runtime');
    const jsx = jsxRuntime.jsx;
    const jsxs = jsxRuntime.jsxs;
    const Fragment = jsxRuntime.Fragment;

    /** 接口前缀，与 Host 半边 host.js 的 ROUTE_VERSION 保持一致。 */
    const API = '/api/snapshot-manager/v4';

    /** 构建标记（每轮 UI 迭代递增，便于确认浏览器加载的是哪一版）。 */
    const BUILD = '0.5.1';

    /** 本地化命名空间。 */
    const NS = 'snapshot-manager';

    const zh = {
      'header.open': '快照',
      'panel.title': '会话快照 / 回滚',
      'panel.refresh': '刷新',
      'panel.refreshPlan': '刷新预览',
      'panel.capture': '立即打快照',
      'panel.close': '关闭',
      'panel.empty': '这个会话还没有快照。每个轮次开始时会自动采集一次（插件中途挂上时补一条基线）。',
      'panel.loading': '读取中…',
      'panel.error': '出错了',
      'panel.col.time': '时间',
      'panel.col.phase': '阶段',
      'panel.col.turn': '轮次',
      'panel.col.changes': '改动',
      'panel.col.label': '说明',
      'panel.rollback': '回滚…',
      'panel.rollbackHint': '展开回滚选项：可勾选恢复文件 / 回退对话（回退当前会话或生成新会话）',
      'panel.selected': '已选快照',
      'panel.delete': '删除',
      'panel.phase.start': '起点',
      'panel.phase.end': '结果',
      'panel.phase.baseline': '基线',
      'panel.phase.manual': '手动',
      'panel.phase.prerollback': '回滚前',
      'panel.plan.restore': '将恢复',
      'panel.plan.remove': '将删除',
      'panel.plan.dirs': '将清理空目录',
      'panel.plan.unchanged': '保持不变',
      'panel.plan.none': '工作区与这个时点一致，无需改动。',
      'panel.plan.conversation': '对话将回退到该时点',
      'panel.plan.conversation.new': '对话将回退到该时点：生成新会话（原会话保留，可在结果里打开）',
      'panel.plan.conversation.current': '对话将回退到该时点：自动切到回退后的会话，原会话归档（可在归档里找回）',
      'panel.plan.conversation.unavailable': '该快照没有可验证的对话切点；对话回退已禁用，文件回滚不受影响',
      'panel.noSnapshot': '该会话还没有快照',
      'panel.cwdUnavailable': '读不到该会话的工作目录，请先在该会话里发一条消息',
      'panel.objectsUnavailable': '快照对象缺失或损坏，已拒绝回滚；请检查快照存储或换一个快照',
      'panel.recoveryFailed': '生成回滚前恢复点失败，已中止；工作区尚未改动',
      'panel.tokenRetry': '确认令牌已失效或工作区已变化，请重新预览后重试',
      'panel.workspaceBusy': '同一工作区还有其他会话正在运行，暂时不能回滚；等它们结束后面板会自动刷新预览。',
      'panel.plan.cwdMismatch': '目标快照的工作区与会话当前工作区不同；文件和对话可能落在不同目录',
      'panel.plan.windowRiskWarn': '该快照采集窗口内有文件被修改，回滚可能无法撤销这些改动',
      'panel.plan.untrackedWarn': '另有部分路径未纳入快照（排除/符号链接/超大/不可读）；回滚不会处理它们',
      'panel.plan.legacyWarn': '该快照由旧版本采集，缺少未知状态信息；本次按保守策略保留快照后新建的文件',
      'panel.plan.unknownWarn': '有路径未采集或状态未知（被排除/被占用/超大/符号链接/不可读），回滚不会删除或覆盖它们',
      'panel.plan.vcsWarn': '检测到 .git 目录未被快照，提交/分支/索引等 VCS 状态不会回滚',
      'panel.report.filesFailed': '文件恢复有失败，已跳过对话回退；请先处理失败项再重试',
      'panel.plan.crossCwd': '会话工作区已与目标快照不同，已跳过对话回退',
      'panel.opt.files': '恢复文件',
      'panel.opt.files.session': '只恢复本次会话修改的文件',
      'panel.opt.files.session.hint': '只动本次会话自己写入过的文件（write/edit 记录），包括把会话期间被删掉的这些文件重建回来；经终端命令、构建、子代理产生的改动不会被触碰，因此可能残留。不勾选则完整还原到该时点（含 git 合并/切换/构建等外部操作）',
      'panel.opt.files.session.empty': '本次会话没有记录到文件写入，勾选后不会有任何文件被恢复',
      'panel.plan.sessionScope': '当前只针对本次会话记录到的 {n} 个文件统计（工作区其余文件不在范围内，因此三个数字都会比全量小）',
      'panel.opt.conversation': '回退对话',
      'panel.opt.conversation.new': '生成新会话',
      'panel.opt.conversation.current': '回退当前会话',
      'panel.opt.conversation.new.hint': '原会话保持不动；回退后生成一个新会话，可从结果里打开',
      'panel.opt.conversation.current.hint': '回退后自动切到回退后的会话，看起来就是当前对话被回退；原会话归档，可在归档里找回',
      'panel.opt.conversation.current.unavailable': '当前部署没有工作区归档服务，只能生成新会话',
      'panel.edit.hint': '编辑后重来（这段文本预填的是该时点的用户输入）',
      'panel.opt.send': '回滚后自动发送这段输入',
      'panel.send.on': '将执行：回滚 + 把上面的输入发进回退后的会话继续跑',
      'panel.send.off': '将执行：仅回滚（不发送任何输入，你自己在回退后的会话里重新输入）',
      'panel.do': '执行回滚',
      'panel.needTarget': '请至少勾选“恢复文件”或“回退对话”之一',
      'panel.cancel': '取消',
      'panel.busy': '执行中…',
      'panel.confirm.title': '确认执行这次回滚？',
      'panel.confirm.hint': '请再核对一次下面的清单。执行后会修改工作区；文件回滚可用“回滚前自动恢复点”反向恢复。“回退当前会话”会归档原会话（可在归档里找回），“生成新会话”则让原会话保持原样。',
      'panel.confirm.do': '确认执行',
      'panel.confirm.cancel': '再想想',
      'panel.confirm.filesOnly': '只恢复文件，对话不会回退',
      'panel.confirm.conversationOnly': '只回退对话，文件不会变化',
      'panel.confirm.both': '文件与对话一起回退',
      'panel.plan.truncated': '清单过长，仅显示前 {n} 条；执行会处理完整清单。',
      'panel.plan.untracked': '未纳入快照：符号链接 {s}、排除项 {e}、超大 {o}、不可读 {u}；这些不会被回滚。',
      'panel.plan.risk': '该快照采集窗口内有 {n} 个文件被修改，可能包含本轮改动。',
      'panel.plan.list': '完整清单',
      'panel.plan.collapse': '收起清单',
      'panel.undo': '撤销这次回滚…',
      'panel.undoHint': '回到这次回滚之前的状态（只恢复文件；对话不会被反向 fork）',
      'panel.running.title': '当前会话正在运行',
      'panel.running.hint': '回滚已禁用：请先停止当前轮（及子代理）或等待结束（turn/end）；结束后面板会自动刷新预览。',
      'panel.report.partial': '部分失败',
      'panel.report.failures': '失败详情',
      'panel.report.recoveryHint': '如需撤销，可在时间线里选择“回滚前”这一条再恢复。',
      'panel.recovery.title': '检测到上次回滚中断',
      'panel.recovery.hint': '回滚在完成前中断，文件可能处于半完成状态。可以继续还原目标快照，或回到回滚前恢复点。',
      'panel.recovery.resume': '继续还原目标',
      'panel.recovery.revert': '回到回滚前',
      'panel.recovery.confirmResume': '确认继续还原目标？会改写工作区；失败时事务仍可再次恢复。',
      'panel.recovery.confirmRevert': '确认回到回滚前恢复点？会改写工作区。',
      'panel.recovery.done': '恢复完成',
      'panel.recovery.summary': '恢复完成：+{r} / -{x} / 失败 {f}',
      'panel.cleanupSkipped': '清理已跳过：{r}',
      'panel.cleanupNoLogs': '找不到任何会话日志，已拒绝批量删除快照',
      'panel.cleanupUnreadable': '无法读取快照存储，已跳过清理',
      'panel.cleanupCorrupt': '存在无法解析的快照记录，已跳过回收',
      'panel.cleanupMissingSession': '有已知会话的快照目录缺失，已拒绝回收对象',
      'panel.recovery.status.in-progress': '进行中',
      'panel.recovery.status.interrupted': '已中断',
      'panel.recovery.status.partial': '部分失败',
      'panel.recovery.status.failed': '失败',
      'panel.captureError': '自动采集失败',
      'panel.storageError': '快照存储不可用',
      'panel.plan.changed': '工作区已变化，请重新预览',
      'panel.report.plan': '计划：恢复 {r} / 删除 {x} / 目录 {d}',
      'panel.report.transaction': '事务：{id}',
      'panel.report': '回滚完成',
      'panel.report.files': '文件：恢复 {r} 个，删除 {x} 个，失败 {f} 个',
      'panel.report.dirs': '目录：清理空目录 {d} 个',
      'panel.report.new': '回退后的会话：{id}',
      'panel.report.open': '打开回退后的会话',
      'panel.report.sent': '已把编辑后的输入发进回退后的会话',
      'panel.report.archived': '原会话已归档，回退后的会话已接管当前窗口',
      'panel.report.archiveFailed': '原会话归档失败：{e}',
      'panel.recovery': '回滚前恢复点：{id}',
      'panel.warn': '注意',
      'tail.back': '回到本轮开始',
      'tail.edit': '编辑并重来',
      'tail.back.hint': '把这轮的文件与对话退回到本轮输入之前，不发送任何输入（你在回退后的会话里自己重新输入）',
      'tail.edit.hint': '就地编辑当轮原话并回退到本轮之前：可勾选是否发送、是否恢复文件、是否回退对话',
      'panel.cleanup': '清理快照垃圾',
      'panel.cleanupRunning': '正在清理…',
      'panel.cleanupHint': '删除孤立快照（会话日志已不存在）、回收没有任何快照引用的内容对象，并把历史遗留的非规范化工作区索引归并掉。',
      'panel.cleaned': '已清理孤立快照 {s} 个会话、回收对象 {o} 个（{kb} KB）、归并索引 {k} 个',
      'ignore.button': '排除清单',
      'ignore.title': '当前工作区排除清单',
      'ignore.hint': '被排除的路径不参与快照与回滚：路径前缀按相对路径匹配，名称通配按单个路径段匹配（如 .tmp-*）；点击条目可直接编辑',
      'ignore.empty': '还没有排除项',
      'ignore.kind.path': '路径前缀',
      'ignore.kind.pattern': '名称通配',
      'ignore.value': '例如 generated/cache 或 .tmp-*',
      'ignore.add': '添加',
      'ignore.edit': '编辑',
      'ignore.save': '保存',
      'ignore.cancel': '取消',
      'ignore.editing': '正在编辑：',
      'ignore.clickToEdit': '点击编辑这条排除项',
      'ignore.remove': '删除',
      'ignore.file': '清单文件：{f}',
      'ignore.source.auto': '自动',
      'ignore.source.default': '默认',
      'ignore.source.manual': '手动',
      'ignore.error': '排除清单操作失败',
    };

    const en = {
      'header.open': 'Snapshots',
      'panel.title': 'Session snapshots / rollback',
      'panel.refresh': 'Refresh',
      'panel.refreshPlan': 'Refresh preview',
      'panel.capture': 'Snapshot now',
      'panel.close': 'Close',
      'panel.empty': 'No snapshots yet. One is captured automatically at each turn start (plus a baseline when the plugin attaches mid-session).',
      'panel.loading': 'Loading…',
      'panel.error': 'Error',
      'panel.col.time': 'Time',
      'panel.col.phase': 'Phase',
      'panel.col.turn': 'Turn',
      'panel.col.changes': 'Changes',
      'panel.col.label': 'Label',
      'panel.rollback': 'Roll back…',
      'panel.rollbackHint': 'Reveal rollback options: restore files / rewind the conversation (into this session or a new session)',
      'panel.selected': 'Selected snapshot',
      'panel.delete': 'Delete',
      'panel.phase.start': 'start',
      'panel.phase.end': 'result',
      'panel.phase.baseline': 'baseline',
      'panel.phase.manual': 'manual',
      'panel.phase.prerollback': 'pre-rollback',
      'panel.plan.restore': 'to restore',
      'panel.plan.remove': 'to delete',
      'panel.plan.dirs': 'empty dirs to prune',
      'panel.plan.unchanged': 'unchanged',
      'panel.plan.none': 'Workspace already matches this point.',
      'panel.plan.conversation': 'Conversation rewinds after this point',
      'panel.plan.conversation.new': 'Conversation rewinds after this point into a new session (the original stays, openable from the result)',
      'panel.plan.conversation.current': 'Conversation rewinds after this point; the rewind target opens automatically and the original is archived (restorable from the archive)',
      'panel.plan.conversation.unavailable': 'No verifiable conversation cut for this snapshot; conversation rewind is disabled. File rollback is unaffected.',
      'panel.noSnapshot': 'This session has no snapshots yet',
      'panel.cwdUnavailable': 'Cannot read this session working directory; send a message in the session first',
      'panel.objectsUnavailable': 'Snapshot objects are missing or corrupt; rollback was refused. Check the snapshot store or choose another snapshot',
      'panel.recoveryFailed': 'Failed to create the pre-rollback recovery point; aborted before touching the workspace',
      'panel.tokenRetry': 'The confirmation token is stale or the workspace changed; preview again and retry',
      'panel.workspaceBusy': 'Another session in the same workspace is running, so rollback is temporarily unavailable; the preview refreshes automatically after it finishes.',
      'panel.plan.cwdMismatch': 'The snapshot workspace differs from the current session workspace; files and conversation may target different directories',
      'panel.plan.windowRiskWarn': 'Files changed during this snapshot capture window; rollback may not undo those changes',
      'panel.plan.untrackedWarn': 'Some paths were not snapshotted (excluded/symlink/oversized/unreadable); rollback will not touch them',
      'panel.plan.legacyWarn': 'This snapshot was captured by an older version without unknown-state data; newly created files are conservatively kept',
      'panel.plan.unknownWarn': 'Some paths were not snapshotted or have unknown state (excluded/busy/oversized/symlink/unreadable); rollback will not delete or overwrite them',
      'panel.plan.vcsWarn': '.git directories are not snapshotted; commits, branches, and index state are not rolled back',
      'panel.report.filesFailed': 'File restore failed; conversation rewind was skipped. Fix the failures and retry',
      'panel.plan.crossCwd': 'The session workspace changed; conversation rewind was skipped',
      'panel.opt.files': 'Restore files',
      'panel.opt.files.session': 'Only files this conversation changed',
      'panel.opt.files.session.hint': 'Touch only files this conversation wrote (from write/edit records), including recreating any of them that were deleted during the conversation. Changes made via shell commands, builds, or subagents are left alone, so they may remain. Unchecked restores the workspace fully to that point (including external git merges/checkouts/builds).',
      'panel.opt.files.session.empty': 'This conversation has no recorded file writes, so ticking this would restore nothing',
      'panel.plan.sessionScope': 'Counting only the {n} files recorded for this conversation (other workspace files are out of scope, so all three numbers are smaller than the full scope)',
      'panel.opt.conversation': 'Rewind conversation',
      'panel.opt.conversation.new': 'Create a new session',
      'panel.opt.conversation.current': 'Rewind this session',
      'panel.opt.conversation.new.hint': 'The original session stays untouched; the rewind becomes a new session you can open from the result',
      'panel.opt.conversation.current.hint': 'After the rollback this window switches to the rewound session; the original is archived (restorable from the archive)',
      'panel.opt.conversation.current.unavailable': 'This deployment has no workspace archive service, so only a new session is available',
      'panel.edit.hint': 'Edit and retry (prefilled with the user input at that point)',
      'panel.opt.send': 'Send this input to the rewound session after rollback',
      'panel.send.on': 'Will do: roll back + send the input above into the rewound session',
      'panel.send.off': 'Will do: roll back only (nothing is sent; you type in the rewound session)',
      'panel.do': 'Roll back',
      'panel.needTarget': 'Tick at least one of "Restore files" or "Rewind conversation"',
      'panel.cancel': 'Cancel',
      'panel.busy': 'Working…',
      'panel.confirm.title': 'Run this rollback?',
      'panel.confirm.hint': 'Check the list once more. Rollback modifies the workspace; file changes can be reversed from the automatic pre-rollback point. "Rewind this session" archives the original (restorable from the archive), while "Create a new session" leaves the original untouched.',
      'panel.confirm.do': 'Run rollback',
      'panel.confirm.cancel': 'Not yet',
      'panel.confirm.filesOnly': 'Files only: the conversation stays in this session',
      'panel.confirm.conversationOnly': 'Conversation only: files are left as they are',
      'panel.confirm.both': 'Files and conversation together',
      'panel.plan.truncated': 'List is long; showing the first {n} entries. Execution still uses the complete list.',
      'panel.plan.untracked': 'Not snapshotted: {s} symlinks, {e} excluded, {o} oversized, {u} unreadable; rollback will not touch them.',
      'panel.plan.risk': '{n} files changed during this snapshot\'s capture window and may already include this turn\'s edits.',
      'panel.plan.list': 'Full list',
      'panel.plan.collapse': 'Collapse list',
      'panel.undo': 'Undo this rollback…',
      'panel.undoHint': 'Return to the state before this rollback (files only; the conversation is not re-forked)',
      'panel.running.title': 'This session is still running',
      'panel.running.hint': 'Rollback is disabled. Stop the current turn (and subagents) or wait for it to finish; the preview refreshes automatically when the turn ends.',
      'panel.report.partial': 'Partially failed',
      'panel.report.failures': 'Failure details',
      'panel.report.recoveryHint': 'To undo, select the pre-rollback row in the timeline and restore it.',
      'panel.recovery.title': 'Interrupted rollback detected',
      'panel.recovery.hint': 'A rollback stopped before finishing; files may be half-restored. Resume the target snapshot or return to the pre-rollback point.',
      'panel.recovery.resume': 'Resume target',
      'panel.recovery.revert': 'Back to pre-rollback',
      'panel.recovery.confirmResume': 'Resume restoring the target? This rewrites the workspace; the transaction remains recoverable if it fails.',
      'panel.recovery.confirmRevert': 'Return to the pre-rollback recovery point? This rewrites the workspace.',
      'panel.recovery.done': 'Recovery finished',
      'panel.recovery.summary': 'Recovery finished: +{r} / -{x} / failed {f}',
      'panel.cleanupSkipped': 'Cleanup skipped: {r}',
      'panel.cleanupNoLogs': 'No session logs were found; bulk snapshot deletion was refused',
      'panel.cleanupUnreadable': 'Cannot read the snapshot store; cleanup was skipped',
      'panel.cleanupCorrupt': 'Some snapshot records are unreadable; object collection was skipped',
      'panel.cleanupMissingSession': 'A known snapshot session directory is missing; object collection was refused',
      'panel.recovery.status.in-progress': 'in progress',
      'panel.recovery.status.interrupted': 'interrupted',
      'panel.recovery.status.partial': 'partially failed',
      'panel.recovery.status.failed': 'failed',
      'panel.plan.changed': 'The workspace changed; preview again',
      'panel.report.plan': 'Plan: {r} restore / {x} delete / {d} dirs',
      'panel.report.transaction': 'Transaction: {id}',
      'panel.captureError': 'Automatic capture failed',
      'panel.storageError': 'Snapshot storage unavailable',
      'panel.report': 'Rollback finished',
      'panel.report.files': 'Files: {r} restored, {x} deleted, {f} failed',
      'panel.report.dirs': 'Directories: {d} empty dirs pruned',
      'panel.report.new': 'Rewound session: {id}',
      'panel.report.open': 'Open the rewound session',
      'panel.report.sent': 'Edited input was sent to the rewound session',
      'panel.report.archived': 'The original session is archived; the rewound session now owns this window',
      'panel.report.archiveFailed': 'Failed to archive the original session: {e}',
      'panel.recovery': 'Recovery point: {id}',
      'panel.warn': 'Warning',
      'tail.back': 'Back to turn start',
      'tail.edit': 'Edit & retry',
      'tail.back.hint': 'Rewind this turn\'s files and conversation to just before its input, and send nothing (you retype in the rewound session)',
      'tail.edit.hint': 'Edit this turn\'s original input in place and rewind: choose whether to send, restore files, and rewind the conversation',
      'panel.cleanup': 'Clean snapshot store',
      'panel.cleanupRunning': 'Cleaning…',
      'panel.cleanupHint': 'Deletes orphan snapshots (session log no longer exists), reclaims content objects no snapshot references, and merges legacy non-normalized workspace index keys.',
      'panel.cleaned': 'Cleaned {s} orphan sessions, reclaimed {o} objects ({kb} KB), merged {k} index keys',
      'ignore.button': 'Exclusions',
      'ignore.title': 'Workspace exclusions',
      'ignore.hint': 'Excluded paths are left out of snapshots and rollback: path prefixes match relative paths, name patterns match one path segment (e.g. .tmp-*); click an entry to edit it',
      'ignore.empty': 'No exclusions yet',
      'ignore.kind.path': 'Path prefix',
      'ignore.kind.pattern': 'Name pattern',
      'ignore.value': 'e.g. generated/cache or .tmp-*',
      'ignore.add': 'Add',
      'ignore.edit': 'Edit',
      'ignore.save': 'Save',
      'ignore.cancel': 'Cancel',
      'ignore.editing': 'Editing: ',
      'ignore.clickToEdit': 'Click to edit this exclusion',
      'ignore.remove': 'Remove',
      'ignore.file': 'List file: {f}',
      'ignore.source.auto': 'Auto',
      'ignore.source.default': 'Default',
      'ignore.source.manual': 'Manual',
      'ignore.error': 'Exclusion list operation failed',
    };

    /* ------------------------------------------------------------------ *
     * 共享面板状态（header 按钮 / 每轮按钮 / overlay 面板三处共用）
     * ------------------------------------------------------------------ */
    const panelState = {
      open: false,
      sessionId: null,
      focusTurn: null,
      editMode: false,
      listeners: new Set(),
      set(patch) {
        Object.assign(this, patch);
        for (const listener of [...this.listeners]) {
          try {
            listener();
          } catch {
            /* 忽略 */
          }
        }
      },
      subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      },
    };

    /** 订阅面板状态的 hook。 */
    function usePanelState() {
      const [, force] = react.useReducer((n) => n + 1, 0);
      react.useEffect(() => panelState.subscribe(force), []);
      return panelState;
    }

    /* ------------------------------------------------------------------ *
     * 样式（全部走主题变量，自动适配明暗）
     * ------------------------------------------------------------------ */
    const S = {
      btn: {
        font: 'inherit',
        fontSize: '12px',
        lineHeight: '18px',
        padding: '1px 8px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35))',
        // 不要用 bg-layer-2 做按钮底色：深色主题里它是 #2c2c2e（近乎全黑），
        // 按钮会变成一块黑疙瘩；透明底色 + 边框在亮/暗两种主题下都成立。
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary, inherit)',
        cursor: 'pointer',
      },
      btnPrimary: {
        // primary 填充在亮色主题是近黑（#0f1115）、暗色主题是近白（#f9fafb），
        // 必须用配套的 foreground 令牌，硬编码 #fff 会在暗色主题下白底白字。
        border: '1px solid var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #3b82f6))',
        background: 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #3b82f6))',
        color: 'var(--dsw-alias-label-primary-foreground, #fff)',
      },
      /**
       * 次级主操作（时间线每一行的“回滚…”）：只描边 + 品牌色文字。
       *
       * 不填色是有意的：每轮一个按钮，全填成 primary 在深色主题下会是一排近白块，
       * 在亮色主题下会是一排近黑块；描边样式在两种主题下都只是“带颜色的按钮”。
       */
      btnPrimaryOutline: {
        border: '1px solid var(--dsw-alias-brand-primary, #3b82f6)',
        background: 'transparent',
        color: 'var(--dsw-alias-brand-primary, #3b82f6)',
      },
      btnDanger: {
        border: '1px solid var(--dsw-alias-state-error-primary, #c33)',
        background: 'transparent',
        color: 'var(--dsw-alias-state-error-primary, #c33)',
      },
      /** 需要强调的破坏性操作（例如“确认执行”）：实心红，文字用配套前景色。 */
      btnDangerSolid: {
        border: '1px solid var(--dsw-alias-state-error-primary, #c33)',
        background: 'var(--dsw-alias-state-error-primary, #c33)',
        color: 'var(--dsw-alias-label-primary-foreground, #fff)',
      },
      overlay: {
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--dsw-alias-bg-mask-1, rgba(0,0,0,.45))',
        pointerEvents: 'auto',
      },
      card: {
        width: 'min(880px, 92vw)',
        maxHeight: '84vh',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: '12px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.3))',
        background: 'var(--dsw-alias-bg-layer-1, #1b1b1d)',
        color: 'var(--dsw-alias-label-primary, #eee)',
        boxShadow: 'var(--dsw-shadow-lv3, 0 12px 40px rgba(0,0,0,.35))',
        overflow: 'hidden',
        fontSize: '13px',
      },
      head: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '10px 14px',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.2))',
      },
      title: { fontWeight: 600, marginRight: 'auto' },
      body: { overflow: 'auto', padding: '10px 14px' },
      row: {
        display: 'grid',
        gridTemplateColumns: '58px 52px 44px 64px 1fr auto',
        gap: '8px',
        alignItems: 'center',
        padding: '5px 0',
        borderBottom: '1px dashed var(--dsw-alias-border-l1, rgba(128,128,128,.16))',
      },
      chip: {
        fontSize: '11px',
        padding: '0 6px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.3))',
        color: 'var(--dsw-alias-label-secondary, #aaa)',
        textAlign: 'center',
      },
      muted: { color: 'var(--dsw-alias-label-secondary, #9a9a9a)', fontSize: '12px' },
      detail: {
        margin: '6px 0 10px',
        padding: '8px 10px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,.08))',
        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.2))',
      },
      mono: { fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)', fontSize: '12px' },
      input: {
        width: '100%',
        minHeight: '54px',
        resize: 'vertical',
        font: 'inherit',
        padding: '6px 8px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35))',
        background: 'var(--dsw-alias-bg-layer-2, transparent)',
        color: 'inherit',
      },
      error: { color: 'var(--dsw-alias-state-error-primary, #e66)' },
    };

    /** 组合按钮样式。 */
    const btn = (...extra) => Object.assign({}, S.btn, ...extra);

    /**
     * 内联 SVG 图标集。
     *
     * 为什么自己画：DSH 的客户端半边只暴露 ctx / React / host / styles / console，
     * **没有图标组件库**；DSH 自己的界面用的就是内联 SVG（viewBox 0 0 16 16、fill=none、
     * stroke 走 currentColor），所以这里沿用同一套约定，颜色随按钮文字自动适配亮/暗主题。
     * @param {string} name - refresh | camera | close。
     * @param {number} [size] - 边长（px）。
     * @returns {object} React 元素。
     */
    const icon = (name, size = 14) => {
      const shapes = {
        // 环形箭头 + 右上角箭头头
        refresh: [
          jsx('path', { key: 'a', d: 'M13 8A5 5 0 1 1 11.6 4.4' }),
          jsx('path', { key: 'b', d: 'M13.5 1.5V4.7H10.3' }),
        ],
        // 相机：机身矩形（闭合）+ 顶部取景凸起 + 镜头圆
        camera: [
          jsx('path', { key: 'a', d: 'M1.8 4.8h3.3l1.1-1.6h3.6l1.1 1.6h3.3v9H1.8z' }),
          jsx('circle', { key: 'b', cx: '8', cy: '9.2', r: '2.6' }),
        ],
        close: [
          jsx('path', { key: 'a', d: 'M3.5 3.5L12.5 12.5' }),
          jsx('path', { key: 'b', d: 'M12.5 3.5L3.5 12.5' }),
        ],
      }[name];
      if (shapes === undefined) return null;
      return jsxs('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block', flex: '0 0 auto' },
        children: shapes,
      });
    };

    /** 图标按钮专属样式：正方、居中，只放图标。 */
    const iconBtn = (...extra) => Object.assign({}, S.btn, {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '4px',
      lineHeight: '0',
    }, ...extra);

    /** 交互样式是否已注入（HMR 重载会重跑 apply，按 id 去重即可）。 */
    let stylesInjected = false;

    /**
     * 注入面板与按钮的交互样式。
     *
     * 按钮底色/边框都写在 inline style 里，CSS 的 background 改不动它们，所以动效只使用
     * inline 没有设置的属性：transform / box-shadow / filter + 键盘焦点轮廓。这样亮暗主题、
     * 实心与描边按钮都能统一生效，不需要给每个按钮挂变体类。
     * @returns {void}
     */
    function ensureStyles() {
      if (stylesInjected || typeof document === 'undefined') return;
      stylesInjected = true;
      if (document.getElementById('dsh-sm-style') !== null) return;
      const style = document.createElement('style');
      style.id = 'dsh-sm-style';
      style.textContent = [
        '@keyframes dsh-sm-spin { to { transform: rotate(360deg); } }',
        '.dsh-sm-spin { display: inline-flex; animation: dsh-sm-spin .85s linear infinite; }',
        '.dsh-sm-panel button, .dsh-sm-press { transition: transform .12s ease, box-shadow .18s ease, filter .18s ease; }',
        '.dsh-sm-panel button:hover:not(:disabled), .dsh-sm-press:hover:not(:disabled) {'
          + ' transform: translateY(-1px) scale(1.015); box-shadow: 0 2px 10px rgba(0,0,0,.22); filter: brightness(1.06); }',
        '.dsh-sm-panel button:active:not(:disabled), .dsh-sm-press:active:not(:disabled) {'
          + ' transform: translateY(0) scale(.965); box-shadow: none; filter: brightness(.95); transition-duration: .06s; }',
        '.dsh-sm-panel button:focus-visible, .dsh-sm-press:focus-visible {'
          + ' outline: 2px solid var(--dsw-alias-brand-primary, #3b82f6); outline-offset: 2px; }',
        '.dsh-sm-panel button:disabled, .dsh-sm-press:disabled { cursor: not-allowed; opacity: .55; }',
        '@media (prefers-reduced-motion: reduce) {',
        '  .dsh-sm-panel button, .dsh-sm-press { transition: none; }',
        '  .dsh-sm-panel button:hover:not(:disabled), .dsh-sm-press:hover:not(:disabled),',
        '  .dsh-sm-panel button:active:not(:disabled), .dsh-sm-press:active:not(:disabled) { transform: none; }',
        '  .dsh-sm-spin { animation-duration: 2.4s; }',
        '}',
      ].join('\n');
      if (document.head === null) {
        stylesInjected = false;
        return;
      }
      document.head.appendChild(style);
    }

    /**
     * 统一的 JSON 请求。
     * @param {string} path - 相对 API 路径。
     * @param {object} [init] - fetch 选项。
     * @returns {Promise<object>} 解析后的响应体。
     */
    async function call(path, init) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 180000);
      try {
        const response = await fetch(`${API}${path}`, { ...(init ?? {}), signal: init?.signal ?? controller.signal });
        let body = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }
        if (!response.ok || body === null || body.ok !== true) {
          throw new Error(body?.error ?? `HTTP ${response.status}`);
        }
        return body;
      } catch (error) {
        if (error?.name === 'AbortError') throw new Error('请求超时（180 秒），请重试或先关闭面板');
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }

    /**
     * 归一化工作目录，用于客户端判断“同一工作区”。
     * Windows 盘符/UNC 路径大小写不敏感，目录尾斜杠忽略。
     * @param {unknown} value - 原始 cwd。
     * @returns {string} 归一化后的路径（拿不到时为空串）。
     */
    const normalizeWorkspaceKey = (value) => {
      if (typeof value !== 'string') return '';
      let text = value.trim().replace(/\\/g, '/');
      if (/^[A-Za-z]:\//.test(text) || text.startsWith('//')) text = text.toLowerCase();
      while (text.length > 1 && text.endsWith('/')) text = text.slice(0, -1);
      return text;
    };

    /**
     * 取某个会话“有效工作目录”的归一化键。
     *
     * DSH 0.4+ 的工作目录可能被 /cd 一类操作改变，只存于投影里；优先读
     * `snapshot.projectionsBySession[id].values.workingDirectory`，其次
     * `row.projectionValues.workingDirectory`，最后才回退到 `row.cwd`。
     * @param {object|null|undefined} snapshot - sessions.list.getSnapshot()。
     * @param {object|null|undefined} row - byId 里的一行。
     * @param {string|null|undefined} fallbackId - byId 的 key（行里没有 id/sessionId 时兜底）。
     * @returns {string} 归一化后的工作目录键；拿不到时为空串。
     */
    const workspaceKeyOf = (snapshot, row, fallbackId) => {
      if (row === null || row === undefined || typeof row !== 'object') return '';
      const projections = snapshot?.projectionsBySession;
      if (projections !== null && projections !== undefined && typeof projections === 'object') {
        for (const id of [row.id, row.sessionId, fallbackId]) {
          if (id === null || id === undefined) continue;
          const projected = normalizeWorkspaceKey(projections[id]?.values?.workingDirectory);
          if (projected.length > 0) return projected;
        }
      }
      const fromRow = normalizeWorkspaceKey(row.projectionValues?.workingDirectory);
      if (fromRow.length > 0) return fromRow;
      return normalizeWorkspaceKey(row.cwd);
    };

    /**
     * 把 DSH 客户端 `sessions.list` 快照折算成本面板关心的运行状态：
     * `'1:0'` = 本会话（含子代理）在运行、同工作区没有其他会话在运行；
     * `'0:2'` = 本会话空闲、同工作区还有 2 个其他会话在运行。
     *
     * 这是客户端侧的实时状态，只用于自动刷新预览；能否真正执行仍以服务端为准。
     * 当前会话缺行或拿不到有效工作目录时返回 null（未知），不再误报为空闲的 '0:0'。
     * @param {object|null|undefined} snapshot - sessions.list.getSnapshot()。
     * @param {string|null|undefined} sessionId - 当前面板会话。
     * @returns {string|null} 状态键；拿不到会话列表/当前会话/工作目录时为 null。
     */
    const sessionActivityKey = (snapshot, sessionId) => {
      if (snapshot === null || snapshot === undefined || snapshot.byId === null || typeof snapshot.byId !== 'object') return null;
      if (sessionId === null || sessionId === undefined) return null;
      const entries = Object.entries(snapshot.byId).filter(([, row]) => row !== null && row !== undefined);
      const selfEntry = entries.find(([key, row]) => key === sessionId || (row?.id ?? row?.sessionId) === sessionId);
      if (selfEntry === undefined) return null;
      const selfRunning = selfEntry[1]?.running === true
        || entries.some(([, row]) => row?.parentId === sessionId && row?.running === true);
      const cwdKey = workspaceKeyOf(snapshot, selfEntry[1], selfEntry[0]);
      // 有效 cwd 为空时无法判断“同一工作区”，按未知处理，避免自动刷新误把按钮恢复。
      if (cwdKey.length === 0) return null;
      let others = 0;
      for (const [key, row] of entries) {
        const rowId = row?.id ?? row?.sessionId ?? key;
        if (rowId === sessionId || row?.running !== true) continue;
        if (workspaceKeyOf(snapshot, row, key) === cwdKey) others += 1;
      }
      return `${selfRunning ? 1 : 0}:${others}`;
    };

    /** 阶段标签。 */
    const phaseLabel = (phase, t) => {
      if (phase === 'start') return t('panel.phase.start');
      if (phase === 'end') return t('panel.phase.end');
      if (phase === 'baseline') return t('panel.phase.baseline');
      if (phase === 'pre-rollback') return t('panel.phase.prerollback');
      return t('panel.phase.manual');
    };

    /**
     * 服务端诊断文本的中文化/英文化兜底。
     *
     * Host 不感知界面语言，随机错误/警告仍是中文；这里按稳定语义映射常见几类，
     * 无法识别的原始文本原样显示（至少不吞掉细节）。
     * @param {string} message - 服务端文本。
     * @param {Function} t - 翻译函数。
     * @returns {string} 本地化文本。
     */
    const serverMessage = (message, t) => {
      const text = String(message ?? '');
      const rules = [
        [/没有找到任何会话日志|无法确认会话日志/, 'panel.cleanupNoLogs'],
        [/无法读取.*目录|sessions 目录不存在/, 'panel.cleanupUnreadable'],
        [/无法解析|无法读取的快照记录/, 'panel.cleanupCorrupt'],
        [/快照目录不存在|已知会话的快照目录/, 'panel.cleanupMissingSession'],
        [/没有可验证的对话切点/, 'panel.plan.conversation.unavailable'],
        [/仍在运行/, 'panel.running.hint'],
        [/同一工作区/, 'panel.workspaceBusy'],
        [/目标快照的工作区/, 'panel.plan.cwdMismatch'],
        [/采集窗口内/, 'panel.plan.windowRiskWarn'],
        [/未纳入快照/, 'panel.plan.untrackedWarn'],
        [/0\.3\.1|旧版本采集/, 'panel.plan.legacyWarn'],
        [/状态未知/, 'panel.plan.unknownWarn'],
        [/\.git 目录|VCS/, 'panel.plan.vcsWarn'],
        [/文件恢复有失败/, 'panel.report.filesFailed'],
        [/会话工作区已与目标快照不同/, 'panel.plan.crossCwd'],
        [/令牌|planToken|已使用|已过期|重新预览|工作区在预览之后已发生变化/, 'panel.tokenRetry'],
        [/找不到快照|还没有快照/, 'panel.noSnapshot'],
        [/读不到该会话的工作目录/, 'panel.cwdUnavailable'],
        [/对象.*(缺失|损坏|内容损坏)/, 'panel.objectsUnavailable'],
        [/恢复点/, 'panel.recoveryFailed'],
      ];
      for (const [pattern, key] of rules) if (pattern.test(text)) return t(key);
      return text;
    };

    /**
     * 回滚事务状态的本地化标签。
     * @param {string} status - 服务端状态。
     * @param {Function} t - 翻译函数。
     * @returns {string} 标签。
     */
    const recoveryStatusLabel = (status, t) => {
      const key = `panel.recovery.status.${String(status)}`;
      const label = t(key);
      return label === key ? String(status) : label;
    };

    /** 时间格式化。 */
    const clockOf = (at) => {
      const date = new Date(at ?? Date.now());
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    };

    /* ------------------------------------------------------------------ *
     * 会话头部按钮
     * ------------------------------------------------------------------ */
    function SnapshotHeaderAction(props) {
      const t = props.t ?? ((key) => key);
      const sessionId = props.sessionId ?? null;
      const open = () => panelState.set({ open: true, sessionId, focusTurn: null, editMode: false });
      return jsx('button', {
        type: 'button',
        className: 'dsh-sm-press',
        style: btn(),
        title: t('panel.title'),
        onClick: open,
        children: `⏱ ${t('header.open')}`,
      });
    }

    /* ------------------------------------------------------------------ *
     * 每轮尾部动作
     * ------------------------------------------------------------------ */
    function TurnTailActions(props) {
      const t = props.t ?? ((key) => key);
      const sessionId = props.sessionId ?? null;
      const turn = props.turn ?? null;
      return jsx('button', {
        type: 'button',
        className: 'dsh-sm-press',
        style: btn(),
        title: t('tail.edit.hint'),
        onClick: () => panelState.set({ open: true, sessionId, focusTurn: turn, editMode: true }),
        children: `✎ ${t('tail.edit')}`,
      });
    }

    /* ------------------------------------------------------------------ *
     * 快照时间线面板
     * ------------------------------------------------------------------ */
    function SnapshotPanel(props) {
      const t = props.t ?? ((key) => key);
      const openSession = props.openSession ?? (() => {});
      const state = usePanelState();

      const [items, setItems] = react.useState([]);
      const [status, setStatus] = react.useState('idle');
      const [error, setError] = react.useState(null);
      const [plan, setPlan] = react.useState(null);
      const [planFor, setPlanFor] = react.useState(null);
      const [busy, setBusy] = react.useState(false);
      const [report, setReport] = react.useState(null);
      /** 是否正在执行“清理快照垃圾”（两步请求，单独给按钮做旋转提示）。 */
      const [cleanupBusy, setCleanupBusy] = react.useState(false);
      /** 维护类操作的提示文案（例如清理快照垃圾的结果）。 */
      const [notice, setNotice] = react.useState(null);
      /** 是否恢复文件（不勾选则只回退对话）。 */
      const [restoreFiles, setRestoreFiles] = react.useState(true);
      /** 恢复范围：false = 全量（默认），true = 只恢复本次会话修改的文件。仅在 restoreFiles 为真时可选。 */
      const [sessionOnly, setSessionOnly] = react.useState(false);
      const [optConversation, setOptConversation] = react.useState(true);
      /**
       * 对话回退目标：'current'（默认，fork 后归档原会话并切过去）或 'new'（生成新会话）。
       * 面板每次打开都从默认值开始，不做跨会话记忆，避免“上次选了生成新会话”静默改变默认行为。
       */
      const [conversationTarget, setConversationTarget] = react.useState('current');
      const [text, setText] = react.useState('');
      const [editMode, setEditMode] = react.useState(false);
      /** 当前预览签发的一次性确认令牌。 */
      const [planToken, setPlanToken] = react.useState(null);
      /** 是否已进入“再确认一次”的状态。 */
      const [confirming, setConfirming] = react.useState(false);
      /** 是否展开完整预览清单。 */
      const [showAll, setShowAll] = react.useState(false);
      /** 上次回滚中断/部分失败的事务。 */
      const [recoveries, setRecoveries] = react.useState([]);
      /** 待确认的恢复动作 `{id, action}`（恢复入口与主回滚一样需要二次确认）。 */
      const [recoveryConfirm, setRecoveryConfirm] = react.useState(null);
      /** 上次自动采集失败的原因（服务端记录）。 */
      const [captureError, setCaptureError] = react.useState(null);
      /** 快照存储根不可写的原因。 */
      const [storageError, setStorageError] = react.useState(null);
      /** 手动管理当前工作区排除清单。 */
      const [ignoreOpen, setIgnoreOpen] = react.useState(false);
      const [ignoreEntries, setIgnoreEntries] = react.useState([]);
      const [ignoreFile, setIgnoreFile] = react.useState(null);
      const [ignoreKind, setIgnoreKind] = react.useState('path');
      const [ignoreValue, setIgnoreValue] = react.useState('');
      const [ignoreEditing, setIgnoreEditing] = react.useState(null);
      const [ignoreBusy, setIgnoreBusy] = react.useState(false);
      const [ignoreError, setIgnoreError] = react.useState(null);
      /** 客户端会话列表给出的实时运行状态键（`'本会话运行:同工作区其他会话数'`）；null 表示拿不到。 */
      const [liveActivity, setLiveActivity] = react.useState(null);

      const sessionId = state.sessionId;
      /** 当前面板会话/打开状态，用于丢弃切换会话或关闭面板后才到达的响应。 */
      const liveSessionRef = react.useRef(null);
      const panelOpenRef = react.useRef(false);
      const loadSeq = react.useRef(0);
      const previewSeq = react.useRef(0);
      /** 完整 preview（会重置勾选）是否在途；在途时静默刷新让路。 */
      const fullPreviewActive = react.useRef(false);
      /** 静默刷新是否在途，避免状态抖动时并发重复请求。 */
      const syncInFlight = react.useRef(false);
      /** 最近一次选中的快照 id，供窗口重新获得焦点时刷新预览。 */
      const planForRef = react.useRef(null);
      /** 回滚请求是否在途：在途期间自动刷新必须让路，避免与执行并发。 */
      const executingRef = react.useRef(false);
      /** 回滚是否已成功完成：在用户重新手动选择快照前，任何自动刷新都不得重新武装按钮。 */
      const rollbackDoneRef = react.useRef(false);
      /** 上一次看到的运行状态键，用来只在状态真正变化时触发静默刷新。 */
      const lastLiveKeyRef = react.useRef(undefined);
      react.useEffect(() => {
        liveSessionRef.current = sessionId;
        loadSeq.current += 1;
        previewSeq.current += 1;
        fullPreviewActive.current = false;
        syncInFlight.current = false;
        planForRef.current = null;
        executingRef.current = false;
        rollbackDoneRef.current = false;
      }, [sessionId]);
      react.useEffect(() => { panelOpenRef.current = state.open; }, [state.open]);
      react.useEffect(() => { planForRef.current = planFor; }, [planFor]);
      react.useEffect(() => {
        setBusy(false);
        setCleanupBusy(false);
        setConversationTarget('current');
        setIgnoreOpen(false);
        setIgnoreEntries([]);
        setIgnoreFile(null);
        setIgnoreValue('');
        setIgnoreEditing(null);
        setIgnoreError(null);
      }, [sessionId]);

      const isCurrentRequest = (targetSession) =>
        panelOpenRef.current && liveSessionRef.current === targetSession;

      // 订阅 DSH 客户端会话列表：本会话或其他同工作区会话的运行状态一变，
      // liveActivity 就更新，下面的自动刷新 effect 会静默重取预览。
      // 拿不到该服务（例如平台未暴露 sessions）时保持 null，退回服务端预览状态。
      react.useEffect(() => {
        if (!state.open || sessionId === null || sessionId === undefined) {
          setLiveActivity((prev) => (prev === null ? prev : null));
          return undefined;
        }
        let stopped = false;
        const read = () => {
          if (stopped) return;
          let snapshot = null;
          try {
            snapshot = typeof props.getSessionList === 'function' ? props.getSessionList() : null;
          } catch {
            snapshot = null;
          }
          const next = sessionActivityKey(snapshot, sessionId);
          setLiveActivity((prev) => (prev === next ? prev : next));
        };
        read();
        let unsubscribe = null;
        try {
          if (typeof props.subscribeSessionList === 'function') unsubscribe = props.subscribeSessionList(read);
        } catch {
          unsubscribe = null;
        }
        return () => {
          stopped = true;
          try {
            if (typeof unsubscribe === 'function') unsubscribe();
          } catch {
            /* 忽略 */
          }
        };
      }, [state.open, sessionId, props.getSessionList, props.subscribeSessionList]);

      const loadRecoveries = react.useCallback(async () => {
        if (sessionId === null || sessionId === undefined) return;
        const targetSession = sessionId;
        try {
          const body = await call(`/recoveries?sessionId=${encodeURIComponent(targetSession)}`);
          if (!isCurrentRequest(targetSession)) return;
          setRecoveries(body.items ?? []);
        } catch {
          if (isCurrentRequest(targetSession)) setRecoveries([]);
        }
      }, [sessionId]);

      const load = react.useCallback(async () => {
        if (sessionId === null || sessionId === undefined) return [];
        const targetSession = sessionId;
        const seq = ++loadSeq.current;
        if (!panelOpenRef.current) return [];
        setStatus('loading');
        setError(null);
        try {
          const body = await call(`/snapshots?sessionId=${encodeURIComponent(targetSession)}`);
          if (seq !== loadSeq.current || !isCurrentRequest(targetSession)) return [];
          const list = body.items ?? [];
          setItems(list);
          setCaptureError(typeof body.lastError?.message === 'string' ? body.lastError.message : null);
          setStorageError(typeof body.storageError === 'string' ? body.storageError : null);
          setStatus('ready');
          await loadRecoveries();
          return list;
        } catch (caught) {
          if (seq !== loadSeq.current || !isCurrentRequest(targetSession)) return [];
          setError(String(caught?.message ?? caught));
          setStatus('error');
          return [];
        }
      }, [sessionId, loadRecoveries]);

      // 每次打开面板都把“编辑并重来”的本地状态同步到本次打开的来源，
      // 否则上次勾过“发送到回退后的会话”会泄漏到下一次普通回滚。
      react.useEffect(() => {
        if (!state.open) return;
        setEditMode(state.editMode === true);
      }, [state.open, state.editMode]);

      const preview = react.useCallback(async (snapshotId) => {
        const targetSession = sessionId;
        // 用户显式选择快照即重新开始一轮预览：解除“回滚已完成”的自动刷新封锁。
        rollbackDoneRef.current = false;
        const seq = ++previewSeq.current;
        fullPreviewActive.current = true;
        syncInFlight.current = false;
        setError(null);
        setReport(null);
        setBusy(true);
        setConfirming(false);
        setShowAll(false);
        try {
          const body = await call(`/preview?sessionId=${encodeURIComponent(targetSession)}&snapshotId=${encodeURIComponent(snapshotId)}`);
          if (seq !== previewSeq.current || !isCurrentRequest(targetSession)) return;
          setPlan(body.plan);
          setPlanFor(snapshotId);
          setPlanToken(body.plan?.planToken ?? null);
          // 每次打开都回到默认：恢复文件 + 全量范围（收窄必须是显式选择）。
          setRestoreFiles(true);
          setSessionOnly(false);
          // 对话回退只在服务端给出**可验证切点**时默认开启；“回滚前”等没有切点的
          // 记录默认关闭，避免误执行一个没有意义的 fork。
          const conversationAvailable = body.plan?.conversation?.available === true;
          setOptConversation(conversationAvailable);
          if (!conversationAvailable) setEditMode(false);
          // 手动快照的 label 是“手动”，不是用户输入，不能拿来预填“编辑并重来”的文本。
          setText(conversationAvailable && body.plan?.phase !== 'manual' ? (body.plan?.label ?? '') : '');
        } catch (caught) {
          if (seq !== previewSeq.current || !isCurrentRequest(targetSession)) return;
          setError(String(caught?.message ?? caught));
          setPlanToken(null);
        } finally {
          if (seq === previewSeq.current) {
            fullPreviewActive.current = false;
            setBusy(false);
          }
        }
      }, [sessionId]);

      /**
       * 静默刷新当前预览：只更新 plan / planToken（以及运行中被拒的错误提示），
       * 不重置用户已经改过的勾选与“编辑后重来”的文本，也不清空回滚报告。
       *
       * 用途：会话运行结束（或同工作区其他会话结束）后，面板打开着也能自动把
       * “执行回滚”从禁用变为可点，不需要用户自己发现并点击“刷新预览”。
       * @param {string} snapshotId - 当前选中的快照 id。
       * @returns {Promise<boolean>} 是否成功更新了预览。
       */
      const syncPreview = react.useCallback(async (snapshotId) => {
        const targetSession = sessionId;
        if (targetSession === null || targetSession === undefined) return false;
        if (snapshotId === null || snapshotId === undefined) return false;
        if (executingRef.current || rollbackDoneRef.current) return false;
        if (fullPreviewActive.current || syncInFlight.current) return false;
        syncInFlight.current = true;
        const seq = ++previewSeq.current;
        try {
          const body = await call(`/preview?sessionId=${encodeURIComponent(targetSession)}&snapshotId=${encodeURIComponent(snapshotId)}`);
          if (seq !== previewSeq.current || !isCurrentRequest(targetSession)) return false;
          if (body?.plan === null || body?.plan === undefined || typeof body.plan !== 'object') return false;
          setPlan(body.plan);
          setPlanFor(snapshotId);
          setPlanToken(body.plan.planToken ?? null);
          setError((prev) => (typeof prev === 'string'
            && /仍在运行|正在运行|同一工作区|令牌|planToken|重新预览|已使用|已过期|发生变化/.test(prev)
            ? null
            : prev));
          return true;
        } catch {
          // 静默刷新失败时保留原计划和按钮状态，用户仍可手动点“刷新预览”。
          return false;
        } finally {
          if (seq === previewSeq.current) syncInFlight.current = false;
        }
      }, [sessionId]);

      /**
       * 让当前预览彻底失效：丢弃在途的 preview / sync 响应，并清空选中的计划与确认令牌。
       *
       * 用于取消、删除选中快照、回滚成功与事务恢复成功之后——这些情况下旧计划已经不可再执行，
       * 迟到的响应也不能把它重新写回。报告（report）特意保留，供用户查看刚完成的操作。
       * @returns {void}
       */
      const invalidatePreview = () => {
        previewSeq.current += 1;
        fullPreviewActive.current = false;
        syncInFlight.current = false;
        planForRef.current = null;
        setPlan(null);
        setPlanFor(null);
        setPlanToken(null);
        setConfirming(false);
        setShowAll(false);
      };

      /**
       * 读取当前工作区的排除清单（手动管理用）。
       * @returns {Promise<void>} 完成后更新面板状态。
       */
      const loadIgnore = react.useCallback(async () => {
        if (sessionId === null || sessionId === undefined) return;
        const targetSession = sessionId;
        try {
          const body = await call(`/ignore?sessionId=${encodeURIComponent(targetSession)}`);
          if (!isCurrentRequest(targetSession)) return;
          setIgnoreEntries(Array.isArray(body.entries) ? body.entries : []);
          setIgnoreFile(typeof body.file === 'string' ? body.file : null);
          setIgnoreError(null);
        } catch (caught) {
          if (isCurrentRequest(targetSession)) setIgnoreError(String(caught?.message ?? caught));
        }
      }, [sessionId]);

      /**
       * 预览区载入后把它自动滚入可视区。
       *
       * 两个必须守住的点：
       * 1) hook 一律放在"面板未打开就 return null"的早退**之前**——否则开关面板时
       *    hook 数量变化，React 会直接抛 "Rendered more hooks than during the previous render"，
       *    表现就是"面板打不开了"；
       * 2) 不用 `useRef`，改用数据属性 + querySelector，避免依赖我无法确证的 seed API 表面。
       */
      react.useEffect(() => {
        // 只在选中快照变化（planFor 变化）时滚动；静默刷新只换 plan 对象，不能把用户滚回顶部。
        if (planFor === null || planFor === undefined) return;
        if (typeof document === 'undefined') return;
        const node = document.querySelector('[data-snapshot-selected="1"]');
        if (node !== null && typeof node.scrollIntoView === 'function') {
          try {
            node.scrollIntoView({ block: 'nearest' });
          } catch {
            /* 忽略 */
          }
        }
      }, [planFor]);

      // 打开面板时载入列表；带 focusTurn 时自动定位到该轮的起点快照。
      react.useEffect(() => {
        if (!state.open) return undefined;
        let cancelled = false;
        (async () => {
          const list = await load();
          if (cancelled) return;
          const focusTurnRaw = state.focusTurn;
          const focusTurn = turnNumberOf(focusTurnRaw);
          if (focusTurnRaw === null || focusTurnRaw === undefined || !Array.isArray(list)) return;
          const start = list.filter((item) => item.phase === 'start' && item.turn === focusTurn).pop();
          const previousEnd = list.filter((item) => item.phase === 'end' && item.turn === focusTurn - 1).pop();
          // 兜底同紧凑卡片：轮号对不上时退到不晚于该轮的最近起点快照
          const nearest = focusTurn === null
            ? undefined
            : list
                .filter((item) => item.phase === 'start' && typeof item.turn === 'number' && item.turn <= focusTurn)
                .sort((a, b) => b.turn - a.turn)[0];
          const target = start ?? previousEnd ?? nearest ?? null;
          setEditMode(state.editMode === true);
          beacon('panel-focus', {
            focusTurn: typeof focusTurnRaw === 'object' ? JSON.stringify(focusTurnRaw).slice(0, 200) : String(focusTurnRaw),
            normalized: focusTurn,
            matched: target === null ? null : { id: target.id, phase: target.phase, turn: target.turn },
          });
          if (target !== null) await preview(target.id);
        })();
        return () => {
          cancelled = true;
        };
      }, [state.open, state.focusTurn, state.editMode, load, preview]);

      // 运行状态变化时静默刷新预览：面板开着等待本轮/同工作区其他会话结束时，
      // 结束后会自动把“执行回滚”从禁用恢复为可点。
      react.useEffect(() => {
        if (!state.open || planFor === null) {
          lastLiveKeyRef.current = undefined;
          return undefined;
        }
        const previous = lastLiveKeyRef.current;
        lastLiveKeyRef.current = liveActivity;
        if (previous === undefined || previous === liveActivity) return undefined;
        void syncPreview(planFor);
        return undefined;
      }, [state.open, liveActivity, planFor, syncPreview]);

      // 兜底：客户端拿不到会话列表，或客户端已显示空闲而服务端预览仍报告被阻止
      // （例如漏事件把运行标记留住了）时，定期重取预览，直到恢复或面板关闭。
      react.useEffect(() => {
        if (!state.open || plan === null || planFor === null) return undefined;
        const blockedByServer = plan.running === true
          || (Array.isArray(plan.workspaceBusy) && plan.workspaceBusy.length > 0);
        if (!blockedByServer) return undefined;
        const liveKey = liveActivity;
        const liveSaysClear = liveKey !== null && liveKey === '0:0';
        // 客户端仍明确报告本会话或同工作区其他会话在运行：由状态变化触刷新，避免空转扫描工作区。
        if (liveKey !== null && !liveSaysClear) return undefined;
        const timer = setInterval(() => { void syncPreview(planFor); }, 4000);
        return () => clearInterval(timer);
      }, [state.open, plan, planFor, liveActivity, syncPreview]);

      // 切回窗口/标签页时也刷新一次，避免后台期间状态已变化而面板还停在旧预览。
      react.useEffect(() => {
        if (!state.open) return undefined;
        const refresh = () => {
          const id = planForRef.current;
          if (id !== null && id !== undefined) void syncPreview(id);
        };
        const onVisibility = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') refresh();
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('focus', refresh);
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVisibility);
        }
        return () => {
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('focus', refresh);
          }
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVisibility);
          }
        };
      }, [state.open, syncPreview]);

      if (!state.open) return null;

      const snapshotMutate = (method) => async (snapshotId) => {
        const targetSession = sessionId;
        setBusy(true);
        setError(null);
        try {
          if (method === 'DELETE') {
            await call(`/snapshot?sessionId=${encodeURIComponent(targetSession)}&snapshotId=${encodeURIComponent(snapshotId)}`, { method: 'DELETE' });
          }
          if (!isCurrentRequest(targetSession)) return;
          if (planFor === snapshotId) {
            // 删除的是当前选中的快照：作废在途刷新，迟到响应不得复活计划与令牌。
            invalidatePreview();
          }
          await load();
        } catch (caught) {
          if (isCurrentRequest(targetSession)) setError(String(caught?.message ?? caught));
        } finally {
          if (isCurrentRequest(targetSession)) setBusy(false);
        }
      };

      const captureNow = async () => {
        const targetSession = sessionId;
        setBusy(true);
        setError(null);
        try {
          await call('/capture', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: targetSession, label: t('panel.phase.manual') }),
          });
          if (!isCurrentRequest(targetSession)) return;
          await load();
        } catch (caught) {
          if (isCurrentRequest(targetSession)) setError(String(caught?.message ?? caught));
        } finally {
          if (isCurrentRequest(targetSession)) setBusy(false);
        }
      };

      /**
       * 清理快照垃圾：删除孤立快照（会话日志已不存在）+ 回收无引用内容对象 + 归并索引 key。
       * 原本挂在已移除的归档面板上，现在作为快照库的维护入口留在快照面板。
       */
      const cleanupStore = async () => {
        const targetSession = sessionId;
        setBusy(true);
        setCleanupBusy(true);
        setError(null);
        setNotice(null);
        try {
          const pruned = await call('/pruneSnapshots', { method: 'POST' });
          const gc = await call('/gc', { method: 'POST' });
          if (!isCurrentRequest(targetSession)) return;
          const skipReason = pruned.report?.skipped === true
            ? pruned.report.reason
            : (gc.report?.skipped === true ? gc.report.reason : null);
          if (typeof skipReason === 'string' && skipReason.length > 0) {
            setNotice(t('panel.cleanupSkipped').replace('{r}', serverMessage(skipReason, t)));
          } else {
            const sessions = (pruned.report?.removed ?? []).length;
            const merged = (pruned.indexKeys?.merged ?? []).length + (pruned.indexKeys?.renamed ?? []).length;
            setNotice(
              t('panel.cleaned')
                .replace('{s}', String(sessions))
                .replace('{o}', String(gc.report?.removed ?? 0))
                .replace('{kb}', String(Math.round((gc.report?.bytes ?? 0) / 1024)))
                .replace('{k}', String(merged)),
            );
          }
          await load();
        } catch (caught) {
          if (isCurrentRequest(targetSession)) setError(String(caught?.message ?? caught));
        } finally {
          if (isCurrentRequest(targetSession)) {
            setBusy(false);
            setCleanupBusy(false);
          }
        }
      };

      /**
       * 把一条已存在的排除项载入表单，进入编辑态。
       * @param {{kind: string, value: string}} entry - 条目。
       * @returns {void}
       */
      const beginEdit = (entry) => {
        setIgnoreEditing(entry);
        setIgnoreKind(entry.kind);
        setIgnoreValue(entry.value);
        setIgnoreError(null);
      };

      /**
       * 手动添加/保存一条排除项（编辑时先加新条目，再删旧条目）。
       * @returns {Promise<void>} 完成后刷新清单。
       */
      const addIgnoreEntry = async () => {
        const value = ignoreValue.trim();
        if (sessionId === null || sessionId === undefined || value.length === 0) return;
        const targetSession = sessionId;
        const editing = ignoreEditing;
        setIgnoreBusy(true);
        setIgnoreError(null);
        try {
          await call('/ignore', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: targetSession, kind: ignoreKind, value }),
          });
          if (!isCurrentRequest(targetSession)) return;
          // 编辑已有条目：先加新条目再删旧条目，任何一步失败都不会把原条目弄丢。
          if (editing !== null && !(editing.kind === ignoreKind && editing.value === value)) {
            await call('/ignore', {
              method: 'DELETE',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId: targetSession, kind: editing.kind, value: editing.value }),
            });
            if (!isCurrentRequest(targetSession)) return;
          }
          await loadIgnore();
          setIgnoreValue('');
          setIgnoreEditing(null);
        } catch (caught) {
          if (isCurrentRequest(targetSession)) setIgnoreError(String(caught?.message ?? caught));
        } finally {
          if (isCurrentRequest(targetSession)) setIgnoreBusy(false);
        }
      };

      /**
       * 手动删除一条排除项。
       * @param {{kind: string, value: string}} entry - 条目。
       * @returns {Promise<void>} 完成后刷新清单。
       */
      const removeIgnoreEntry = async (entry) => {
        if (sessionId === null || sessionId === undefined) return;
        const targetSession = sessionId;
        setIgnoreBusy(true);
        setIgnoreError(null);
        try {
          const body = await call('/ignore', {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: targetSession, kind: entry.kind, value: entry.value }),
          });
          if (!isCurrentRequest(targetSession)) return;
          setIgnoreEntries(Array.isArray(body.entries) ? body.entries : []);
          setIgnoreFile(typeof body.file === 'string' ? body.file : null);
        } catch (caught) {
          if (isCurrentRequest(targetSession)) setIgnoreError(String(caught?.message ?? caught));
        } finally {
          if (isCurrentRequest(targetSession)) setIgnoreBusy(false);
        }
      };

      const runRollback = async () => {
        if (planFor === null) return;
        const targetSession = sessionId;
        if (plan?.running === true) {
          setError(t('panel.running.hint'));
          setConfirming(false);
          return;
        }
        if (planToken === null) {
          setError(t('panel.plan.changed'));
          setConfirming(false);
          return;
        }
        setBusy(true);
        setError(null);
        setReport(null);
        setConfirming(false);
        executingRef.current = true;
        // “回退当前会话”只有在服务端报告支持归档时才生效；否则退回“生成新会话”。
        const target = optConversation && conversationTarget === 'current' && plan?.conversation?.currentAvailable === true
          ? 'current'
          : 'new';
        try {
          const body = await call('/restore', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              sessionId: targetSession,
              snapshotId: planFor,
              files: restoreFiles,
              scope: sessionOnly ? 'session' : 'all',
              conversation: optConversation,
              conversationTarget: target,
              promptText: editMode && optConversation && text.trim().length > 0 ? text : undefined,
              planToken,
            }),
          });
          if (!isCurrentRequest(targetSession)) return;
          // 回滚成功即视为本次预览已被消费：先作废在途的静默刷新并清空计划/令牌，再保留报告。
          // 之后 focus / visibility / live 变化 / 4s 兜底都不再自动 /preview；
          // 用户下一次手动选择快照（preview）才会解除封锁并重新预览。
          rollbackDoneRef.current = true;
          invalidatePreview();
          executingRef.current = false;
          setReport(body.report);
          const childId = body.report?.conversation?.childSessionId;
          // 归档成功才自动切换：否则留在面板里让用户看到“归档失败”的报告与手动打开入口。
          if (target === 'current' && body.report?.conversation?.archived === true
            && typeof childId === 'string' && childId.length > 0) {
            close();
            openSession(childId);
            return;
          }
          // 不自动跳转/关闭：报告（尤其是文件失败与警告）必须先让用户看到。
          // 回退后的会话由报告里的“打开回退后的会话”按钮显式打开。
          await load();
        } catch (caught) {
          if (!isCurrentRequest(targetSession)) return;
          // 失败分支恢复执行态、不设置 rollbackDone：仍允许按原逻辑静默刷新预览。
          executingRef.current = false;
          const message = String(caught?.message ?? caught);
          setError(message);
          if (/令牌|planToken|重新预览|已使用|已过期|发生变化/.test(message)) setPlanToken(null);
          // 被运行状态拒绝时立即静默重取预览，让按钮/提示直接反映最新状态。
          if (/仍在运行|正在运行|同一工作区/.test(message)) void syncPreview(planFor);
        } finally {
          executingRef.current = false;
          if (isCurrentRequest(targetSession)) setBusy(false);
        }
      };

      /**
       * 继续/回退一条中断的回滚事务。
       * @param {string} id - 事务 id。
       * @param {'resume'|'revert'} action - 动作。
       * @returns {Promise<void>}
       */
      const recoverTransaction = async (id, action) => {
        const targetSession = sessionId;
        setBusy(true);
        setError(null);
        setNotice(null);
        try {
          const body = await call('/recover', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id, action }),
          });
          if (!isCurrentRequest(targetSession)) return;
          // 事务恢复成功会改写工作区：旧预览（含令牌）立即作废，避免用户用旧计划继续操作。
          invalidatePreview();
          const report = body.report ?? {};
          const files = report.files ?? {};
          const conv = report.conversation;
          const warnings = Array.isArray(report.warnings) ? report.warnings : [];
          // “继续还原目标”如果补完了 current 模式的对话回退并归档了原会话，与主回滚一致地切到子会话。
          if (action === 'resume' && conv?.target === 'current' && conv?.archived === true
            && typeof conv.childSessionId === 'string' && conv.childSessionId.length > 0) {
            close();
            openSession(conv.childSessionId);
            return;
          }
          const baseNotice = t('panel.recovery.summary')
            .replace('{r}', String(files.restored ?? 0))
            .replace('{x}', String(files.removed ?? 0))
            .replace('{f}', String(files.failed ?? 0));
          const childNotice = typeof conv?.childSessionId === 'string' && conv.childSessionId.length > 0
            ? `；回退后的会话：${conv.childSessionId}`
            : '';
          const warningNotice = warnings.length > 0 ? `；${warnings.join('；')}` : '';
          setNotice(`${baseNotice}${childNotice}${warningNotice}`);
          await load();
        } catch (caught) {
          if (isCurrentRequest(targetSession)) setError(String(caught?.message ?? caught));
        } finally {
          if (isCurrentRequest(targetSession)) setBusy(false);
        }
      };

      const close = () => {
        panelOpenRef.current = false;
        loadSeq.current += 1;
        invalidatePreview();
        executingRef.current = false;
        rollbackDoneRef.current = false;
        panelState.set({ open: false, focusTurn: null, editMode: false });
        setReport(null);
        setNotice(null);
        setRecoveries([]);
        setRecoveryConfirm(null);
        // 每次打开面板都默认“回退当前会话”，关闭时复位，避免上次改选泄漏到下一次。
        setConversationTarget('current');
        // 关闭后不要把上一会话的时间线/错误留在内存里，避免下次打开或慢响应回写时串会话。
        setItems([]);
        setStatus('idle');
        setError(null);
        setCaptureError(null);
        setStorageError(null);
        setBusy(false);
        setCleanupBusy(false);
      };

      // 快照只按"每轮一条"采集：起点 / 手动 / 回滚前 / 基线，全部直接展示。
      const rows = items.map((item) => {
        const selected = planFor === item.id;
        const undoEntry = item.phase === 'pre-rollback';
        return jsxs('div', {
          key: item.id,
          'data-snapshot-selected': selected ? '1' : undefined,
          children: [
            jsxs('div', {
              style: Object.assign({}, S.row, selected ? { background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12))' } : {}),
              children: [
                jsx('span', { style: S.muted, children: clockOf(item.at) }),
                jsx('span', { style: S.chip, children: phaseLabel(item.phase, t) }),
                jsx('span', { style: S.muted, children: item.turn === null || item.turn === undefined ? '–' : `#${item.turn}` }),
                jsx('span', { style: S.muted, children: item.changeCount ?? 0 }),
                jsx('span', {
                  style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                  title: item.label ?? '',
                  children: [
                    item.windowRisk > 0
                      ? jsx('span', {
                          style: { color: 'var(--dsw-alias-state-warn-primary, #d29922)', marginRight: '4px' },
                          title: t('panel.plan.risk').replace('{n}', String(item.windowRisk)),
                          children: '⚠',
                        })
                      : null,
                    item.label ? item.label.split('\n')[0] : jsx('span', { style: S.muted, children: '—' }),
                  ],
                }),
                jsxs('span', {
                  style: { display: 'inline-flex', gap: '6px' },
                  children: [
                    jsx('button', {
                      type: 'button',
                      style: btn(S.btnPrimaryOutline),
                      disabled: busy,
                      title: undoEntry ? t('panel.undoHint') : t('panel.rollbackHint'),
                      onClick: () => preview(item.id),
                      children: undoEntry ? t('panel.undo') : t('panel.rollback'),
                    }),
                    jsx('button', {
                      type: 'button',
                      style: btn(S.btnDanger),
                      disabled: busy,
                      onClick: () => snapshotMutate('DELETE')(item.id),
                      children: t('panel.delete'),
                    }),
                  ],
                }),
              ],
            }),
            // 预览 / 回滚区：行内展开（在"预览/回滚"那一行下面），并自动滚入可视区
            selected && plan !== null ? renderPlan() : null,
          ],
        });
      });

      function renderPlan() {
        const counts = plan.counts ?? {};
        const sessionScope = plan.sessionScope ?? {};
        const sessionCounts = sessionScope.counts ?? {};
        // 两个范围都可选中：没有差异时仍允许切换，好让用户直观看到各范围的差异量。
        // 「只恢复本次会话修改的文件」是否真有记录，只用于给出差别的提示文案。
        const sessionTracked = (sessionScope.trackedFiles ?? 0) > 0;
        // 当前生效范围：只回退对话时不谈文件范围；否则按 sessionOnly 选择。
        const activeScope = !restoreFiles ? null : (sessionOnly ? 'session' : 'all');
        const shownCounts = activeScope === 'session' ? sessionCounts : counts;
        const restores = activeScope === 'session' ? (sessionScope.restore ?? []) : (plan.restore ?? []);
        const removes = activeScope === 'session' ? (sessionScope.remove ?? []) : (plan.remove ?? []);
        const nRestore = shownCounts.restore ?? 0;
        const nRemove = shownCounts.remove ?? 0;
        const nUnchanged = shownCounts.unchanged ?? 0;
        // 回滚时会被一并收掉的"快照之后新建、删完即空"的目录数。
        const nDirs = shownCounts.dirsRemove ?? 0;
        const warnings = Array.isArray(plan.warnings) ? plan.warnings : [];
        const untracked = plan.untracked ?? null;
        const untrackedTotal = untracked
          ? (untracked.symlinks ?? 0) + (untracked.excluded ?? 0) + (untracked.oversized ?? 0) + (untracked.unreadable ?? 0)
          : 0;
        const undoEntry = plan.phase === 'pre-rollback';
        // 客户端会话列表给出的实时运行状态（拿不到时 liveParts 为 null）。
        const liveParts = typeof liveActivity === 'string' ? liveActivity.split(':') : null;
        const liveRunning = liveParts !== null && liveParts[0] === '1';
        const liveOthers = liveParts !== null ? (Number(liveParts[1]) || 0) : 0;
        const serverRunning = plan.running === true;
        const running = serverRunning || liveRunning;
        // 同一工作区的其他会话在跑时，服务端会拒绝执行；这里直接把按钮禁用，避免白点一次。
        // 客户端会话列表可能比刚取回的预览更新，取两者中更保守的一个；状态解除后静默刷新会收敛。
        const planWorkspaceBusy = Array.isArray(plan.workspaceBusy) ? plan.workspaceBusy.length : 0;
        const workspaceBusy = Math.max(planWorkspaceBusy, liveOthers);
        const needsChoice = !restoreFiles && !optConversation;
        let primaryHint = '';
        if (busy) primaryHint = t('panel.busy');
        else if (running) primaryHint = t('panel.running.hint');
        else if (workspaceBusy > 0) primaryHint = t('panel.workspaceBusy');
        else if (planToken === null) primaryHint = t('panel.tokenRetry');
        else if (needsChoice) primaryHint = t('panel.needTarget');
        const riskCount = Array.isArray(plan.window?.risk) ? plan.window.risk.length : 0;
        const listLimit = showAll ? 500 : 8;
        const visibleRestores = restores.slice(0, listLimit);
        const visibleRemoves = removes.slice(0, listLimit);
        const hiddenCount = Math.max(0, restores.length - visibleRestores.length)
          + Math.max(0, removes.length - visibleRemoves.length);
        const scopeText = !restoreFiles
          ? t('panel.confirm.conversationOnly')
          : (optConversation ? t('panel.confirm.both') : t('panel.confirm.filesOnly'));
        const planSummary = t('panel.report.plan')
          .replace('{r}', String(nRestore))
          .replace('{x}', String(nRemove))
          .replace('{d}', String(nDirs));
        // 对话回退目标：默认“回退当前会话”；服务端没有归档服务时退回“生成新会话”。
        const conversationAvailable = plan.conversation?.available === true;
        const currentTargetAvailable = conversationAvailable && plan.conversation?.currentAvailable === true;
        const effectiveTarget = currentTargetAvailable && conversationTarget === 'current' ? 'current' : 'new';
        return jsxs('div', {
          style: S.detail,
          children: [
            undoEntry
              ? jsx('div', { style: Object.assign({}, S.muted, { marginBottom: '6px' }), children: t('panel.undoHint') })
              : null,
            !conversationAvailable || optConversation
              ? jsx('div', {
                  style: Object.assign({}, S.muted, { marginBottom: '6px' }),
                  children: !conversationAvailable
                    ? t('panel.plan.conversation.unavailable')
                    : t(effectiveTarget === 'current' ? 'panel.plan.conversation.current' : 'panel.plan.conversation.new'),
                })
              : null,
            running
              ? jsxs('div', {
                  style: Object.assign({}, S.error, {
                    marginBottom: '8px',
                    padding: '8px',
                    border: '1px solid var(--dsw-alias-state-error-primary, #e5534b)',
                    borderRadius: '5px',
                    color: 'inherit',
                  }),
                  children: [
                    jsx('div', { style: { fontWeight: 600 }, children: t('panel.running.title') }),
                    jsx('div', { style: { marginTop: '2px' }, children: t('panel.running.hint') }),
                  ],
                })
              : null,
            ...warnings.map((warning, index) => jsx('div', {
              key: `w-${index}`,
              style: S.error,
              children: `${t('panel.warn')}：${serverMessage(warning, t)}`,
            })),
            untrackedTotal > 0
              ? jsx('div', {
                  style: Object.assign({}, S.muted, { marginTop: '2px' }),
                  children: t('panel.plan.untracked')
                    .replace('{s}', String(untracked.symlinks ?? 0))
                    .replace('{e}', String(untracked.excluded ?? 0))
                    .replace('{o}', String(untracked.oversized ?? 0))
                    .replace('{u}', String(untracked.unreadable ?? 0)),
                })
              : null,
            riskCount > 0
              ? jsx('div', {
                  style: Object.assign({}, S.muted, { marginTop: '2px' }),
                  children: t('panel.plan.risk').replace('{n}', String(riskCount)),
                })
              : null,
            jsxs('div', {
              style: { display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '6px' },
              children: [
                // ① 恢复文件（总开关）
                jsxs('label', {
                  style: { display: 'inline-flex', gap: '6px', alignItems: 'center' },
                  children: [
                    jsx('input', {
                      type: 'checkbox',
                      checked: restoreFiles,
                      onChange: (event) => {
                        setRestoreFiles(event.target.checked);
                        setConfirming(false);
                      },
                    }),
                    t('panel.opt.files'),
                  ],
                }),
                // ② 只恢复本次会话修改的文件（勾选①后才出现，二选一语义）
                restoreFiles
                  ? jsxs('label', {
                      style: { display: 'inline-flex', gap: '6px', alignItems: 'center' },
                      title: sessionTracked ? t('panel.opt.files.session.hint') : t('panel.opt.files.session.empty'),
                      children: [
                        jsx('input', {
                          type: 'checkbox',
                          checked: sessionOnly,
                          onChange: (event) => {
                            setSessionOnly(event.target.checked);
                            setConfirming(false);
                          },
                        }),
                        t('panel.opt.files.session'),
                      ],
                    })
                  : null,
                jsxs('label', {
                  style: { display: 'inline-flex', gap: '6px', alignItems: 'center' },
                  children: [
                    jsx('input', {
                      type: 'checkbox',
                      checked: optConversation,
                      disabled: plan.conversation?.available !== true,
                      onChange: (event) => {
                        setOptConversation(event.target.checked);
                        setConfirming(false);
                      },
                    }),
                    t('panel.opt.conversation'),
                  ],
                }),
              ],
            }),
            // ②b 对话回退目标：默认「回退当前会话」（fork 后归档原会话并切过去）。
            optConversation && conversationAvailable
              ? jsxs('div', {
                  style: { display: 'flex', gap: '16px', flexWrap: 'wrap', marginTop: '6px', paddingLeft: '2px' },
                  children: [
                    jsxs('label', {
                      style: { display: 'inline-flex', gap: '6px', alignItems: 'center' },
                      title: t('panel.opt.conversation.new.hint'),
                      children: [
                        jsx('input', {
                          type: 'radio',
                          name: 'snapshot-conversation-target',
                          checked: effectiveTarget === 'new',
                          onChange: () => {
                            setConversationTarget('new');
                            setConfirming(false);
                          },
                        }),
                        t('panel.opt.conversation.new'),
                      ],
                    }),
                    jsxs('label', {
                      style: { display: 'inline-flex', gap: '6px', alignItems: 'center' },
                      title: currentTargetAvailable
                        ? t('panel.opt.conversation.current.hint')
                        : t('panel.opt.conversation.current.unavailable'),
                      children: [
                        jsx('input', {
                          type: 'radio',
                          name: 'snapshot-conversation-target',
                          checked: effectiveTarget === 'current',
                          disabled: !currentTargetAvailable,
                          onChange: () => {
                            setConversationTarget('current');
                            setConfirming(false);
                          },
                        }),
                        t('panel.opt.conversation.current'),
                      ],
                    }),
                  ],
                })
              : null,
            // ③ 差异量随所选范围实时变化；只回退对话时不显示文件数字。
            restoreFiles
              ? jsxs(Fragment, {
                  children: [
                    jsxs('div', {
                      style: { display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '8px' },
                      children: [
                        jsx('span', { children: `${t('panel.plan.restore')} ${nRestore}` }),
                        jsx('span', { children: `${t('panel.plan.remove')} ${nRemove}` }),
                        jsx('span', { style: S.muted, children: `${t('panel.plan.unchanged')} ${nUnchanged}` }),
                        nDirs > 0 ? jsx('span', { style: S.muted, children: `${t('panel.plan.dirs')} ${nDirs}` }) : null,
                      ],
                    }),
                    // 收窄范围后这三个数字的含义也变了（只看本会话记录到的文件），必须说清楚，
                    // 否则「保持不变」变小会被误读成"工作区没东西可保"。
                    activeScope === 'session'
                      ? jsx('div', {
                          style: Object.assign({}, S.muted, { marginTop: '2px' }),
                          children: t('panel.plan.sessionScope').replace('{n}', String(sessionScope.trackedFiles ?? 0)),
                        })
                      : null,
                    activeScope === 'session' && !sessionTracked
                      ? jsx('div', { style: Object.assign({}, S.muted, { marginTop: '4px' }), children: t('panel.opt.files.session.empty') })
                      : null,
                    nRestore + nRemove === 0
                      ? jsx('div', { style: Object.assign({}, S.muted, { marginTop: '4px' }), children: t('panel.plan.none') })
                      : jsxs('div', {
                          style: { marginTop: '4px' },
                          children: [
                            jsxs('div', {
                              style: {
                                maxHeight: showAll ? '260px' : '160px',
                                overflowY: 'auto',
                                padding: '4px 6px',
                                border: '1px solid var(--dsw-alias-border-secondary, rgba(128,128,128,.25))',
                                borderRadius: '4px',
                              },
                              children: [
                                ...visibleRestores.map((item) => jsx('div', {
                                  key: `r-${item.rel}`,
                                  style: S.mono,
                                  children: `+ ${item.rel}  (${item.action})`,
                                })),
                                ...visibleRemoves.map((item) => jsx('div', {
                                  key: `x-${item.rel}`,
                                  style: S.mono,
                                  children: `- ${item.rel}  (${item.action})`,
                                })),
                              ],
                            }),
                            hiddenCount > 0
                              ? jsx('button', {
                                  type: 'button',
                                  style: btn(),
                                  onClick: () => setShowAll(!showAll),
                                  children: showAll
                                    ? t('panel.plan.collapse')
                                    : `${t('panel.plan.list')} (+${hiddenCount})`,
                                })
                              : null,
                            plan.truncated || (activeScope === 'session' && sessionScope.truncated)
                              ? jsx('div', {
                                  style: Object.assign({}, S.muted, { marginTop: '4px' }),
                                  children: t('panel.plan.truncated').replace('{n}', '500'),
                                })
                              : null,
                          ],
                        }),
                  ],
                })
              : null,
            jsxs('div', {
              style: { marginTop: '8px' },
              children: [
                jsx('div', { style: S.muted, children: t('panel.edit.hint') }),
                jsx('textarea', {
                  style: S.input,
                  value: text,
                  onChange: (event) => setText(event.target.value),
                }),
                jsxs('label', {
                  style: { display: 'inline-flex', gap: '6px', alignItems: 'center', marginTop: '6px' },
                  children: [
                    jsx('input', {
                      type: 'checkbox',
                      checked: editMode,
                      disabled: optConversation !== true,
                      onChange: (event) => {
                        setEditMode(event.target.checked);
                        setConfirming(false);
                      },
                    }),
                    t('panel.opt.send'),
                  ],
                }),
              ],
            }),
            jsx('div', {
              style: Object.assign({}, S.muted, { marginTop: '6px' }),
              children: editMode && optConversation && text.trim().length > 0 ? t('panel.send.on') : t('panel.send.off'),
            }),
            confirming
              ? jsxs('div', {
                  style: Object.assign({}, S.error, {
                    marginTop: '10px',
                    padding: '8px',
                    border: '1px solid var(--dsw-alias-state-error-primary, #e5534b)',
                    borderRadius: '5px',
                    color: 'inherit',
                  }),
                  children: [
                    jsx('div', { style: { fontWeight: 600 }, children: t('panel.confirm.title') }),
                    jsx('div', { style: { marginTop: '4px' }, children: t('panel.confirm.hint') }),
                    jsx('div', { style: { marginTop: '4px', fontWeight: 600 }, children: `${scopeText}；${planSummary}` }),
                  ],
                })
              : null,
            liveOthers > planWorkspaceBusy
              ? jsx('div', { style: Object.assign({}, S.error, { marginTop: '6px', color: 'inherit' }), children: t('panel.workspaceBusy') })
              : null,
            jsxs('div', {
              style: { display: 'flex', gap: '8px', marginTop: '10px', alignItems: 'center', flexWrap: 'wrap' },
              children: [
                !confirming
                  ? jsx('button', {
                      type: 'button',
                      style: btn(S.btnPrimary),
                      disabled: busy || running || workspaceBusy > 0 || planToken === null || needsChoice,
                      title: primaryHint.length > 0 ? primaryHint : t('panel.do'),
                      onClick: () => setConfirming(true),
                      children: busy ? t('panel.busy') : t('panel.do'),
                    })
                  : jsx('button', {
                      type: 'button',
                      style: btn(S.btnDangerSolid),
                      disabled: busy || running || workspaceBusy > 0 || planToken === null || needsChoice,
                      title: primaryHint.length > 0 ? primaryHint : t('panel.confirm.do'),
                      onClick: runRollback,
                      children: busy ? t('panel.busy') : t('panel.confirm.do'),
                    }),
                confirming
                  ? jsx('button', {
                      type: 'button',
                      style: btn(),
                      disabled: busy,
                      onClick: () => setConfirming(false),
                      children: t('panel.confirm.cancel'),
                    })
                  : null,
                planToken === null || running || workspaceBusy > 0
                  ? jsx('button', {
                      type: 'button',
                      style: btn(),
                      disabled: busy,
                      onClick: () => preview(planFor),
                      title: t('panel.tokenRetry'),
                      children: t('panel.refreshPlan'),
                    })
                  : null,
                jsx('button', {
                  type: 'button',
                  style: btn(),
                  disabled: busy,
                  onClick: () => {
                    // 取消同样作废在途 sync：迟到的响应不能把计划与令牌写回来。
                    invalidatePreview();
                  },
                  children: t('panel.cancel'),
                }),
                jsx('span', {
                  style: Object.assign({}, S.muted, { marginLeft: 'auto' }),
                  children: `forkSeq=${plan.forkSeq ?? '–'}`,
                }),
              ],
            }),
          ],
        });
      }

      return jsx('div', {
        style: S.overlay,
        onClick: (event) => {
          if (event.target === event.currentTarget) close();
        },
        children: jsxs('div', {
          className: 'dsh-sm-panel',
          style: S.card,
          children: [
            jsxs('div', {
              style: S.head,
              children: [
                jsx('div', { style: S.title, children: `${t('panel.title')}（${items.length}）` }),
                jsx('button', {
                  type: 'button',
                  style: iconBtn(),
                  disabled: busy,
                  onClick: load,
                  title: t('panel.refresh'),
                  'aria-label': t('panel.refresh'),
                  children: icon('refresh'),
                }),
                jsx('button', {
                  type: 'button',
                  style: iconBtn(),
                  disabled: busy,
                  onClick: captureNow,
                  title: t('panel.capture'),
                  'aria-label': t('panel.capture'),
                  children: icon('camera'),
                }),
                jsx('button', {
                  type: 'button',
                  style: btn(),
                  disabled: busy,
                  title: t('ignore.hint'),
                  onClick: () => {
                    const next = !ignoreOpen;
                    setIgnoreOpen(next);
                    if (next) void loadIgnore();
                  },
                  children: t('ignore.button'),
                }),
                jsx('button', {
                  type: 'button',
                  style: btn(),
                  disabled: busy,
                  'aria-busy': cleanupBusy ? 'true' : undefined,
                  title: t('panel.cleanupHint'),
                  onClick: cleanupStore,
                  children: cleanupBusy
                    ? jsxs('span', {
                        style: { display: 'inline-flex', gap: '6px', alignItems: 'center' },
                        children: [
                          jsx('span', { className: 'dsh-sm-spin', children: icon('refresh', 12) }),
                          t('panel.cleanupRunning'),
                        ],
                      })
                    : t('panel.cleanup'),
                }),
                jsx('button', {
                  type: 'button',
                  style: iconBtn(),
                  onClick: close,
                  title: t('panel.close'),
                  'aria-label': t('panel.close'),
                  children: icon('close'),
                }),
              ],
            }),
            jsxs('div', {
              style: S.body,
              children: [
                recoveries.length > 0
                  ? jsxs('div', {
                      style: Object.assign({}, S.detail, {
                        marginBottom: '8px',
                        border: '1px solid var(--dsw-alias-state-warn-primary, #d29922)',
                        borderRadius: '5px',
                        padding: '8px',
                      }),
                      children: [
                        jsx('div', { style: { fontWeight: 600 }, children: t('panel.recovery.title') }),
                        jsx('div', { style: Object.assign({}, S.muted, { marginTop: '2px' }), children: t('panel.recovery.hint') }),
                        ...recoveries.map((item, index) => jsxs('div', {
                          key: `rec-${item.id}-${index}`,
                          style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '6px' },
                          children: [
                            jsx('span', {
                              style: S.mono,
                              children: `${recoveryStatusLabel(item.status, t)} · ${clockOf(item.startedAt)} · ${String(item.snapshotId ?? '')}`,
                            }),
                            jsx('button', {
                              type: 'button',
                              style: btn(),
                              disabled: busy,
                              onClick: () => setRecoveryConfirm({ id: item.id, action: 'resume' }),
                              children: t('panel.recovery.resume'),
                            }),
                            item.preRollbackId
                              ? jsx('button', {
                                  type: 'button',
                                  style: btn(),
                                  disabled: busy,
                                  onClick: () => setRecoveryConfirm({ id: item.id, action: 'revert' }),
                                  children: t('panel.recovery.revert'),
                                })
                              : null,
                            recoveryConfirm !== null && recoveryConfirm.id === item.id
                              ? jsxs('div', {
                                  style: { flexBasis: '100%', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '2px' },
                                  children: [
                                    jsx('span', {
                                      style: S.error,
                                      children: recoveryConfirm.action === 'revert'
                                        ? t('panel.recovery.confirmRevert')
                                        : t('panel.recovery.confirmResume'),
                                    }),
                                    jsx('button', {
                                      type: 'button',
                                      style: btn(S.btnDangerSolid),
                                      disabled: busy,
                                      onClick: () => {
                                        const pending = recoveryConfirm;
                                        setRecoveryConfirm(null);
                                        recoverTransaction(pending.id, pending.action);
                                      },
                                      children: t('panel.confirm.do'),
                                    }),
                                    jsx('button', {
                                      type: 'button',
                                      style: btn(),
                                      disabled: busy,
                                      onClick: () => setRecoveryConfirm(null),
                                      children: t('panel.confirm.cancel'),
                                    }),
                                  ],
                                })
                              : null,
                          ],
                        })),
                      ],
                    })
                  : null,
                error !== null ? jsx('div', { style: Object.assign({}, S.error, { marginBottom: '8px' }), children: `${t('panel.error')}：${serverMessage(error, t)}` }) : null,
                notice !== null ? jsx('div', { style: Object.assign({}, S.muted, { marginBottom: '8px' }), children: notice }) : null,
                captureError !== null
                  ? jsx('div', { style: Object.assign({}, S.error, { marginBottom: '8px' }), children: `${t('panel.captureError')}：${serverMessage(captureError, t)}` })
                  : null,
                storageError !== null
                  ? jsx('div', { style: Object.assign({}, S.error, { marginBottom: '8px' }), children: `${t('panel.storageError')}：${serverMessage(storageError, t)}` })
                  : null,
                ignoreOpen
                  ? jsxs('div', {
                      style: Object.assign({}, S.detail, {
                        marginBottom: '10px',
                        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25))',
                        borderRadius: '6px',
                        padding: '8px',
                      }),
                      children: [
                        jsxs('div', {
                          style: { display: 'flex', gap: '8px', alignItems: 'baseline', flexWrap: 'wrap' },
                          children: [
                            jsx('div', { style: { fontWeight: 600 }, children: `${t('ignore.title')} · v${BUILD.replace(/-.*$/, '')}` }),
                            ignoreFile !== null
                              ? jsx('span', {
                                  style: Object.assign({}, S.muted, { wordBreak: 'break-all' }),
                                  children: t('ignore.file').replace('{f}', ignoreFile),
                                })
                              : null,
                          ],
                        }),
                        jsx('div', { style: Object.assign({}, S.muted, { marginTop: '2px' }), children: t('ignore.hint') }),
                        ignoreEntries.length === 0
                          ? jsx('div', { style: Object.assign({}, S.muted, { marginTop: '6px' }), children: t('ignore.empty') })
                          : ignoreEntries.map((entry, index) => jsxs('div', {
                              key: `ignore-${index}-${entry.kind}-${entry.value}`,
                              style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '6px' },
                              children: [
                                jsx('span', {
                                  style: Object.assign({}, S.mono, { cursor: 'pointer' }),
                                  title: t('ignore.clickToEdit'),
                                  onClick: () => beginEdit(entry),
                                  children: `${entry.kind === 'path' ? t('ignore.kind.path') : t('ignore.kind.pattern')} · ${entry.value}`,
                                }),
                                jsx('span', {
                                  style: S.muted,
                                  children: entry.source === 'auto'
                                    ? t('ignore.source.auto')
                                    : entry.source === 'default' ? t('ignore.source.default') : t('ignore.source.manual'),
                                }),
                                jsx('button', {
                                  type: 'button',
                                  style: btn(),
                                  disabled: ignoreBusy,
                                  onClick: () => beginEdit(entry),
                                  children: t('ignore.edit'),
                                }),
                                jsx('button', {
                                  type: 'button',
                                  style: btn(),
                                  disabled: ignoreBusy,
                                  onClick: () => removeIgnoreEntry(entry),
                                  children: t('ignore.remove'),
                                }),
                              ],
                            })),
                        jsxs('div', {
                          style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '8px' },
                          children: [
                            jsx('select', {
                              value: ignoreKind,
                              disabled: ignoreBusy,
                              onChange: (event) => setIgnoreKind(event.target.value),
                              style: Object.assign({}, S.input, { width: 'auto', minHeight: '28px', resize: 'none' }),
                              children: [
                                jsx('option', { value: 'path', children: t('ignore.kind.path') }),
                                jsx('option', { value: 'pattern', children: t('ignore.kind.pattern') }),
                              ],
                            }),
                            jsx('input', {
                              type: 'text',
                              value: ignoreValue,
                              disabled: ignoreBusy,
                              placeholder: t('ignore.value'),
                              onChange: (event) => setIgnoreValue(event.target.value),
                              onKeyDown: (event) => {
                                if (event.key === 'Enter') void addIgnoreEntry();
                              },
                              style: Object.assign({}, S.input, { flex: '1 1 220px', minWidth: '160px', minHeight: '28px', resize: 'none' }),
                            }),
                            jsx('button', {
                              type: 'button',
                              style: btn(),
                              disabled: ignoreBusy || ignoreValue.trim().length === 0,
                              onClick: addIgnoreEntry,
                              children: ignoreEditing !== null ? t('ignore.save') : t('ignore.add'),
                            }),
                            ignoreEditing !== null
                              ? jsx('button', {
                                  type: 'button',
                                  style: btn(),
                                  disabled: ignoreBusy,
                                  onClick: () => {
                                    setIgnoreEditing(null);
                                    setIgnoreValue('');
                                  },
                                  children: t('ignore.cancel'),
                                })
                              : null,
                            jsx('button', {
                              type: 'button',
                              style: btn(),
                              disabled: ignoreBusy,
                              onClick: loadIgnore,
                              children: t('panel.refresh'),
                            }),
                            ignoreEditing !== null
                              ? jsx('span', {
                                  style: S.muted,
                                  children: `${t('ignore.editing')}${ignoreEditing.value}`,
                                })
                              : null,
                          ],
                        }),
                        ignoreError !== null
                          ? jsx('div', {
                              style: Object.assign({}, S.error, { marginTop: '6px' }),
                              children: `${t('ignore.error')}：${ignoreError}`,
                            })
                          : null,
                      ],
                    })
                  : null,
                status === 'loading' ? jsx('div', { style: S.muted, children: t('panel.loading') }) : null,
                items.length === 0 && status !== 'loading' ? jsx('div', { style: S.muted, children: t('panel.empty') }) : null,
                ...rows,
                report !== null
                  ? jsxs('div', {
                      style: Object.assign({}, S.detail, { marginTop: '10px' }),
                      children: [
                        jsx('div', {
                          style: { fontWeight: 600, color: (report.files?.failed ?? 0) > 0 ? 'var(--dsw-alias-state-error-primary, #e5534b)' : undefined },
                          children: (report.files?.failed ?? 0) > 0 ? t('panel.report.partial') : t('panel.report'),
                        }),
                        report.files !== null && report.files !== undefined
                          ? jsx('div', {
                              children: t('panel.report.files')
                                .replace('{r}', String(report.files.restored ?? 0))
                                .replace('{x}', String(report.files.removed ?? 0))
                                .replace('{f}', String(report.files.failed ?? 0)),
                            })
                          : null,
                        report.files?.dirsRemoved !== undefined
                          ? jsx('div', {
                              style: S.muted,
                              children: t('panel.report.dirs').replace('{d}', String(report.files.dirsRemoved ?? 0)),
                            })
                          : null,
                        report.plan?.counts
                          ? jsx('div', {
                              style: S.muted,
                              children: t('panel.report.plan')
                                .replace('{r}', String(report.plan.counts.restore ?? 0))
                                .replace('{x}', String(report.plan.counts.remove ?? 0))
                                .replace('{d}', String(report.plan.counts.dirsRemove ?? 0)),
                            })
                          : null,
                        report.transactionId
                          ? jsx('div', { style: S.muted, children: t('panel.report.transaction').replace('{id}', String(report.transactionId)) })
                          : null,
                        report.recoveryPoint !== undefined && report.recoveryPoint !== null
                          ? jsx('div', { style: S.muted, children: t('panel.recovery').replace('{id}', String(report.recoveryPoint)) })
                          : null,
                        report.recoveryPoint !== undefined && report.recoveryPoint !== null
                          ? jsx('div', { style: Object.assign({}, S.muted, { marginTop: '2px' }), children: t('panel.report.recoveryHint') })
                          : null,
                        report.conversation?.target === 'current' && report.conversation?.archived === true
                          ? jsx('div', { style: S.muted, children: t('panel.report.archived') })
                          : null,
                        typeof report.conversation?.archiveError === 'string' && report.conversation.archiveError.length > 0
                          ? jsx('div', {
                              style: S.error,
                              children: t('panel.report.archiveFailed').replace('{e}', report.conversation.archiveError),
                            })
                          : null,
                        report.conversation?.childSessionId !== undefined && report.conversation.childSessionId !== null
                          ? jsxs('div', {
                              style: { display: 'flex', gap: '10px', alignItems: 'center', marginTop: '6px' },
                              children: [
                                jsx('span', { style: S.mono, children: t('panel.report.new').replace('{id}', String(report.conversation.childSessionId)) }),
                                jsx('button', {
                                  type: 'button',
                                  style: btn(S.btnPrimary),
                                  onClick: () => {
                                    openSession(report.conversation.childSessionId);
                                    close();
                                  },
                                  children: t('panel.report.open'),
                                }),
                              ],
                            })
                          : null,
                        report.prompt?.accepted === true ? jsx('div', { style: S.muted, children: t('panel.report.sent') }) : null,
                        ...(report.warnings ?? []).map((warning, index) => jsx('div', { key: `w-${index}`, style: S.error, children: `${t('panel.warn')}：${serverMessage(warning, t)}` })),
                        (report.files?.failures ?? []).length > 0
                          ? jsxs('div', {
                              style: { marginTop: '6px' },
                              children: [
                                jsx('div', { style: { fontWeight: 600 }, children: t('panel.report.failures') }),
                                ...(report.files.failures ?? []).map((failure, index) => jsx('div', {
                                  key: `f-${index}`,
                                  style: S.mono,
                                  children: `${failure.rel} (${failure.action}): ${serverMessage(failure.error, t)}`,
                                })),
                              ],
                            })
                          : null,
                      ],
                    })
                  : null,
              ],
            }),
          ],
        }),
      });
    }

    /**
     * 把槽位给的"轮次标识"归一化成数字。
     *
     * 踩过的坑：`conversation.chat.turnTail` 的 ownerProps 里 `turn` 是 **TurnLocation 对象**
     * （形如 `{ turn: 3, steps: [...] }`），不是裸数字；早期按数字比较导致"点了没反应"。
     * 这里对几种可能形状都做兼容，认不出来就返回 null（调用方走兜底）。
     * @param {unknown} value - 轮次标识。
     * @returns {number|null} 轮号，认不出时为 null。
     */
    function turnNumberOf(value) {
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (value !== null && typeof value === 'object') {
        for (const key of ['turn', 'value', 'index', 'number']) {
          const candidate = value[key];
          if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
        }
      }
      return null;
    }


    /**
     * 兜底错误边界：任一组件渲染出错时显示一行红字，而不是让整个面板"点不开"。
     * 对平台暴露的 react 采取防御姿态：拿不到 Component 时退化成直通组件。
     */
    const RenderBoundary = typeof react.Component === 'function'
      ? class RenderBoundary extends react.Component {
          constructor(props) {
            super(props);
            this.state = { error: null };
          }

          static getDerivedStateFromError(error) {
            return { error };
          }

          render() {
            if (this.state.error !== null) {
              return jsx('div', {
                style: { color: 'var(--dsw-alias-state-error-primary, #e5534b)', fontSize: '12px', padding: '4px 0' },
                children: `快照插件渲染出错：${String(this.state.error?.message ?? this.state.error)}`,
              });
            }
            return this.props.children;
          }
        }
      : (props) => props.children;

    /**
     * 给注册到槽位的组件套一层错误边界。
     * 保留原函数名（预检脚本按名字查找），并挂 `__inner` 供预检直接渲染内部组件。
     * @param {Function} Component - 原组件。
     * @returns {Function} 包装后的组件。
     */
    function guarded(Component) {
      const Wrapped = (props) => jsx(RenderBoundary, { children: jsx(Component, props) });
      try {
        Object.defineProperty(Wrapped, 'name', { value: Component.name, configurable: true });
      } catch {
        /* 忽略 */
      }
      Wrapped.__inner = Component;
      return Wrapped;
    }

    /**
     * 上报信标：让 Host 侧（以及没有浏览器窗口的开发者）确认 UI 是否真的挂上了。
     * @param {string} phase - 阶段名。
     * @param {object} [extra] - 附加信息。
     * @returns {void}
     */
    function beacon(phase, extra) {
      try {
        void fetch(`${API}/beacon`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ phase, rev: BUILD, ...(extra ?? {}) }),
        }).catch(() => {});
      } catch {
        /* 忽略 */
      }
    }

    /** 需要的浏览器侧服务。 */
    const inject = ['slots', 'locale'];

    /**
     * 挂载浏览器半边。
     * @param {object} ctx - 浏览器插件上下文。
     */
    function apply(ctx) {
      try {
        ensureStyles();
        /** 已注册的槽位数量（仅用于挂载信标）。 */
        const registeredSlotCount = 3;
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'snapshot-manager: dictionaries');

        // 读取 DSH 客户端会话列表（含每个会话的 running / cwd）。服务拿不到时全部降级为空操作，
        // 面板退回只信服务端预览状态的行为，不影响回滚本身。
        const getSessionList = () => {
          try {
            const sessions = ctx.get('sessions');
            const list = sessions?.list;
            if (list === null || list === undefined || typeof list.getSnapshot !== 'function') return null;
            return list.getSnapshot() ?? null;
          } catch {
            return null;
          }
        };
        const subscribeSessionList = (listener) => {
          try {
            const sessions = ctx.get('sessions');
            const list = sessions?.list;
            if (list === null || list === undefined || typeof list.subscribe !== 'function') return () => {};
            const off = list.subscribe(listener);
            return typeof off === 'function' ? off : () => {};
          } catch {
            return () => {};
          }
        };
        const openSession = (sessionId) => {
          try {
            const workspace = ctx.get('uiWorkspace');
            workspace?.openSession?.(sessionId);
          } catch {
            /* 忽略 */
          }
        };

        // 会话头部按钮（快照时间线）
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'snapshot-manager-header',
          order: 30,
          locale: NS,
          inject: (sessionId) => ({ sessionId }),
        }, guarded(SnapshotHeaderAction)));

        // 每轮尾部动作
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'snapshot-manager-turn-tail',
          order: 40,
          locale: NS,
          inject: (sessionId) => ({ sessionId }),
        }, guarded(TurnTailActions)));

        // 时间线面板
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'snapshot-manager-panel',
          locale: NS,
          inject: () => ({
            openSession,
            getSessionList,
            subscribeSessionList,
          }),
        }, guarded(SnapshotPanel)));

        beacon('mounted', { detail: { slots: registeredSlotCount, build: BUILD } });
      } catch (error) {
        beacon('mount-failed', { error: String(error?.stack ?? error?.message ?? error) });
        throw error;
      }
    }

    exports.apply = apply;
    exports.inject = inject;
    /** 仅给回归测试用的纯函数。 */
    exports.__test = { sessionActivityKey, normalizeWorkspaceKey };
    return module.exports;
  },
});
