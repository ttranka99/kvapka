// assets/js/export/download.js
//
// Hands a file to the browser's download. Shared by the Power BI zip, theme
// files and project files.

// Some browsers start the download after click() returns, so the URL must
// outlive it. A few seconds is plenty and frees the blob soon after.
const REVOKE_DELAY_MS = 10000;

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
