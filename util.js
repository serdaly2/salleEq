// SMALL HELPERS shared by app.js (this project has its own copy: projects are independent).

// h('div', {class:'card'}, 'text', childNode)  -> builds a DOM element.
// SECURITY: text children go through el.append(string) which creates a TEXT NODE,
// so "<script>" typed by a user is shown as text and never executed.
// That is why this project never uses innerHTML with data.
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);   // onclick -> 'click'
    else if (k === 'class') el.className = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) el.append(kid instanceof Node ? kid : String(kid ?? ''));
  return el;
}

// Replace the content of a container by new nodes.
export const mount = (el, ...kids) => el.replaceChildren(...kids.flat());

// Escape text if you ever must build an HTML string (prefer h() above).
export const esc = s => String(s).replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const fcfa = n => new Intl.NumberFormat('fr-FR').format(n) + ' FCFA';

// Local date as YYYY-MM-DD (not UTC, so "today" is right in Brazzaville).
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Register the service worker and offer a reload when a new version is installed.
export function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller &&
            confirm('Nouvelle version disponible. Recharger ?')) location.reload();
      });
    });
  });
}

// Download text/JSON as a file (used by export features).
export function download(filename, content, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
