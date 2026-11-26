// assets/js/ui/templatePanel.js
//
// The Template card's controls used to fold down to a spec sheet of their
// values. The left panel is a morphing card now (ui/leftPanel.js): it closes
// as a whole, so the fold and its summary are gone.
//
// syncTemplateSummary stays as a no-op only because ui/themePicker.js still
// calls it; it goes away with that call.

export function syncTemplateSummary() {}
