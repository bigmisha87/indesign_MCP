// One Ctrl+Z per tool call.
//
// The registry runs every modifying tool inside withUndo(name, ...). Every script the tool sends
// while it runs is wrapped (lib/script-runtime.js buildWrapper) in
//   app.doScript(fn, ScriptLanguage.JAVASCRIPT, undefined, UndoModes.ENTIRE_SCRIPT, "Claude: <tool>")
// so InDesign records the whole call as one named step in Edit > Undo.
// AsyncLocalStorage carries the name to the executor without changing any tool's code.

import { AsyncLocalStorage } from 'async_hooks';

const store = new AsyncLocalStorage();

export const UNDO_PREFIX = 'Claude: ';

export function withUndo(toolName, fn) {
  if (process.env.INDESIGN_UNDO_GROUPS === '0') return fn();
  return store.run({ undoName: `${UNDO_PREFIX}${toolName}` }, fn);
}

// Run without any undo group and without touching document units (the undo tool: InDesign
// cannot undo from inside a grouped script)
export function withoutUndoGroup(fn) {
  return store.run({ undoName: false }, fn);
}

// Run as part of the step just before (UndoModes.AUTO_UNDO): a hook that finishes a tool's change
// right after it (the automatic text direction, tools/hebrew-tools.js) is undone with that tool's
// own step, so one Ctrl+Z still takes back the whole action. Also inside batch, whose own name
// would otherwise wrap the hook.
export function withPreviousStep(fn) {
  return store.run({ undoName: null }, fn);
}

// string = group under that name, null = folded into the previous step (reads, and the hooks of
// withPreviousStep), false = raw
export function currentUndoName() {
  const v = store.getStore()?.undoName;
  return v === false ? false : v || null;
}
