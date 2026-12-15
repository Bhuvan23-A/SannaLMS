(function() {
  var EDULATERAL_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0284c7"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/><g fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="32,16 48,24 32,32 16,24"/><polyline points="16,32 32,40 48,32"/><polyline points="16,40 32,48 48,40"/></g></svg>';
  var EDULATERAL_FAVICON = 'data:image/svg+xml;utf8,' + encodeURIComponent(EDULATERAL_ICON_SVG);

  function applyBrandFaviconAndLogo() {
    if (document.head) {
      var links = document.querySelectorAll('link[rel*="icon"]');
      if (links.length > 0) {
        links.forEach(function (lnk) {
          lnk.type = 'image/svg+xml';
          lnk.href = EDULATERAL_FAVICON;
        });
      } else {
        var icon = document.createElement('link');
        icon.rel = 'icon';
        icon.type = 'image/svg+xml';
        icon.href = EDULATERAL_FAVICON;
        document.head.appendChild(icon);
      }
    }
    var logoContainer = document.querySelector('.kc-logo-text');
    if (logoContainer && !logoContainer.dataset.logoAdded) {
      logoContainer.dataset.logoAdded = 'true';
      logoContainer.style.display = 'inline-flex';
      logoContainer.style.alignItems = 'center';
      logoContainer.style.justifyContent = 'center';
      logoContainer.style.gap = '10px';
      var img = document.createElement('img');
      img.src = EDULATERAL_FAVICON;
      img.alt = 'Edulateral LMS';
      img.style.width = '34px';
      img.style.height = '34px';
      img.style.borderRadius = '8px';
      logoContainer.insertBefore(img, logoContainer.firstChild);
    }
  }

  function applyDynamicTheme() {
    try {
      var url = (window.location.href || '').toLowerCase();
      var ref = (document.referrer || '').toLowerCase();
      var cookies = (document.cookie || '').toLowerCase();
      
      var isEdulateral = url.indexOf('edulateral') !== -1 || 
                          url.indexOf('edulms') !== -1 || 
                          ref.indexOf('edulateral') !== -1 || 
                          ref.indexOf('edulms') !== -1 ||
                          cookies.indexOf('preferred_brand=edulateral') !== -1 ||
                          cookies.indexOf('preferred_tenant=edulateral') !== -1;

      if (isEdulateral && document.body) {
        if (document.body.className.indexOf('edulateral-theme') === -1) {
          document.body.className = (document.body.className || '') + ' edulateral-theme';
        }
        document.title = 'Edulateral LMS';
        applyBrandFaviconAndLogo();
      }
    } catch (e) {
      console.warn('Brand customization error:', e);
    }
  }
  
  applyDynamicTheme();
  document.addEventListener('DOMContentLoaded', applyDynamicTheme);
  setTimeout(applyDynamicTheme, 10);
  setTimeout(applyDynamicTheme, 50);
  setTimeout(applyDynamicTheme, 150);
  setTimeout(applyDynamicTheme, 400);
  setTimeout(applyDynamicTheme, 1000);
})();

document.addEventListener('DOMContentLoaded', function () {
  function initPasswordToggles() {
    var passwordInputs = document.querySelectorAll('input[type="password"], input[data-has-toggle="true"]');
    
    passwordInputs.forEach(function (input) {
      if (input.dataset.toggleInitialized) return;
      input.dataset.toggleInitialized = 'true';

      // Create a wrapper if parent is not already relative
      var parent = input.parentElement;
      if (!parent.classList.contains('password-input-wrapper')) {
        var wrapper = document.createElement('div');
        wrapper.className = 'password-input-wrapper';
        wrapper.style.position = 'relative';
        wrapper.style.display = 'block';
        wrapper.style.width = '100%';
        parent.insertBefore(wrapper, input);
        wrapper.appendChild(input);
        parent = wrapper;
      }

      // Create toggle button
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'password-toggle-btn';
      btn.setAttribute('aria-label', 'Toggle password visibility');
      btn.style.position = 'absolute';
      btn.style.right = '12px';
      btn.style.top = '50%';
      btn.style.transform = 'translateY(-50%)';
      btn.style.background = 'transparent';
      btn.style.border = 'none';
      btn.style.cursor = 'pointer';
      btn.style.padding = '4px';
      btn.style.display = 'flex';
      btn.style.alignItems = 'center';
      btn.style.justifyContent = 'center';
      btn.style.color = '#94a3b8';
      btn.style.zIndex = '10';

      var eyeSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
      var eyeOffSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>';

      btn.innerHTML = eyeSvg;

      input.style.paddingRight = '42px';

      btn.addEventListener('click', function (e) {
        e.preventDefault();
        if (input.type === 'password') {
          input.type = 'text';
          btn.innerHTML = eyeOffSvg;
          btn.style.color = '#6366f1';
        } else {
          input.type = 'password';
          btn.innerHTML = eyeSvg;
          btn.style.color = '#94a3b8';
        }
      });

      parent.appendChild(btn);
    });
  }

  function attachPasteTrim(input, isUsername) {
    if (!input || input.dataset.pasteTrimmed) return;
    input.dataset.pasteTrimmed = 'true';

    input.addEventListener('paste', function (e) {
      var cd = e.clipboardData || window.clipboardData;
      if (!cd) return;
      var raw = cd.getData('text');
      if (typeof raw !== 'string') return;
      var trimmed = raw.trim();
      if (raw === trimmed) return;

      e.preventDefault();
      var val = input.value || '';
      var start = typeof input.selectionStart === 'number' ? input.selectionStart : val.length;
      var end = typeof input.selectionEnd === 'number' ? input.selectionEnd : val.length;
      var nextVal = val.slice(0, start) + trimmed + val.slice(end);
      if (start === 0 && end === val.length) {
        nextVal = nextVal.trim();
      }
      input.value = nextVal;
      var caret = Math.min(start + trimmed.length, nextVal.length);
      if (typeof input.setSelectionRange === 'function') {
        input.setSelectionRange(caret, caret);
      }
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    if (isUsername) {
      input.addEventListener('blur', function () {
        var trimmed = (input.value || '').trim();
        if (input.value !== trimmed) {
          input.value = trimmed;
        }
      });
    }
  }

  function initPasteTrim() {
    document.querySelectorAll('input[type="password"], input[data-has-toggle="true"]').forEach(function (el) {
      attachPasteTrim(el, false);
    });
    document.querySelectorAll('input#username, input[name="username"], input[type="email"]').forEach(function (el) {
      attachPasteTrim(el, true);
    });
    document.querySelectorAll('form').forEach(function (form) {
      if (form.dataset.submitTrimmed) return;
      form.dataset.submitTrimmed = 'true';
      form.addEventListener('submit', function () {
        form.querySelectorAll('input#username, input[name="username"], input[type="email"]').forEach(function (u) {
          if (u.value) u.value = u.value.trim();
        });
      });
    });
  }

  initPasswordToggles();
  initPasteTrim();
  setTimeout(initPasswordToggles, 500);
  setTimeout(initPasteTrim, 500);
});
