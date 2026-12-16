/* Light / dark mode. Loaded in <head> so the saved choice applies before first paint (no flash). */
(function () {
  var KEY = 'bm_theme', root = document.documentElement;
  function saved() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function apply(t) {
    if (t === 'dark') root.setAttribute('data-theme', 'dark'); else root.removeAttribute('data-theme');
    document.querySelectorAll('.theme-toggle').forEach(label);
    var m = document.querySelector('meta[name=theme-color]');
    if (m) m.setAttribute('content', t === 'dark' ? '#0e1411' : '#ffffff');
  }
  function current() { return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }
  function set(t) { try { localStorage.setItem(KEY, t); } catch (e) {} apply(t); }
  function toggle() { set(current() === 'dark' ? 'light' : 'dark'); }
  function label(b) {
    var dark = current() === 'dark';
    b.innerHTML = '<i class="fa-solid ' + (dark ? 'fa-sun' : 'fa-moon') + '"></i>';
    b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    b.title = dark ? 'Light mode' : 'Dark mode';
    b.setAttribute('aria-pressed', dark ? 'true' : 'false');
  }
  apply(saved());
  window.BMTheme = { set: set, toggle: toggle, current: current };

  function build() {
    if (document.body.hasAttribute('data-no-theme-toggle')) return;   // pages with their own appearance settings
    var bar = document.querySelector('.main > .topbar, .topbar, .top');
    var foot = document.querySelector('.sb-foot');
    if (foot) {                                     // dashboard + admin: switch in the menu, icon in the top bar
      var row = document.createElement('div');
      row.className = 'theme-row'; row.setAttribute('role', 'switch'); row.tabIndex = 0;
      row.innerHTML = '<span><i class="fa-solid fa-moon" style="margin-right:8px"></i>Dark mode</span><span class="sw"></span>';
      function sync() { row.setAttribute('aria-checked', current() === 'dark' ? 'true' : 'false'); }
      row.addEventListener('click', function () { toggle(); sync(); });
      row.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); sync(); } });
      foot.insertBefore(row, foot.firstChild); sync();
    }
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'theme-toggle' + (bar ? '' : ' floating');
    b.addEventListener('click', toggle); label(b);
    if (bar && bar.children.length === 2 && (bar.classList.contains('top') || bar.lastElementChild.tagName === 'BUTTON')) {   // admin header: keep Refresh + toggle together
      var grp = document.createElement('div'); grp.style.cssText = 'display:flex;align-items:center;gap:10px';
      bar.insertBefore(grp, bar.lastElementChild); grp.appendChild(bar.lastElementChild); grp.appendChild(b);
    } else if (bar) bar.appendChild(b); else document.body.appendChild(b);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  window.addEventListener('storage', function (e) { if (e.key === KEY) apply(e.newValue); });
})();
