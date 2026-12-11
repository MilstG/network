// Marca propia de la comunidad para páginas públicas (/sumate, /si, /ok).
// Aplica color de acento (--acc) y encabezado de marca sin romper el flujo si no hay marca configurada.
(function () {
  fetch('/api/public/brand', { credentials: 'omit' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (b) {
      if (!b || typeof b !== 'object') return;
      if (/^#[0-9a-fA-F]{6}$/.test(b.accent || '')) document.documentElement.style.setProperty('--acc', b.accent);
      if (b.name && b.name !== 'Red') {
        var main = document.querySelector('main');
        if (main && !document.getElementById('red-brand-bar')) {
          var bar = document.createElement('div');
          bar.id = 'red-brand-bar';
          bar.style.cssText = 'display:flex;align-items:center;gap:10px;margin-bottom:14px;font-size:13px;font-weight:600;color:var(--mut)';
          if (b.logoUrl) {
            var img = document.createElement('img');
            img.src = b.logoUrl;
            img.alt = '';
            img.style.cssText = 'height:24px;width:auto;border-radius:4px';
            bar.appendChild(img);
          }
          var span = document.createElement('span');
          span.textContent = b.tagline ? b.name + ' · ' + b.tagline : b.name;
          bar.appendChild(span);
          main.insertBefore(bar, main.firstChild);
        }
      }
    })
    .catch(function () {});
})();
