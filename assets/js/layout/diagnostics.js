// Layout diagnostics: how a solver reports a condition without raising a
// warning itself, so it can be called for a "what if" layout (a drag
// projection, an export of another page) with no side effects.
//
// Every solver that checks a condition takes an optional collector `diag`, a
// plain array, as its last argument. Callers that don't care pass nothing.
// Each check pushes { code, severity, message, active } (engine/diagnostics.js
// report()):
//   - severity is "info" | "warning" | "error", as for addWarning();
//   - message is the rendered t("warnings.…") text, the toast's identity;
//   - active is false for a condition that was checked and doesn't hold. It is
//     still reported, because a cleared condition must take its message away.
//     A condition no solver checked in a pass is left as it is.
// renderLayout() hands its collector to syncLayoutDiagnostics() (ui/warnings.js),
// the one place layout conditions become toasts.

// The last report per code wins. Some messages are checked more than once a
// pass (each slicer row checks the shared width messages), and the last check
// always decided before, when each check wrote straight to state.warnings.
export function settleDiagnostics(diag) {
  const byCode = new Map();
  (diag || []).forEach(d => byCode.set(d.code, d));
  return [...byCode.values()];
}
