/* ==========================================================================
   Nebula Labs — comportamiento interactivo del documento objetivo.
   Debe funcionar igual en un navegador convencional y bajo el motor Aurora:
   solo usa APIs DOM estándar implementadas por el motor.
   ========================================================================== */
(function () {
  'use strict';

  var doc = document;
  var root = doc.documentElement;

  /* Congelado para comparaciones visuales: ?static=1 */
  var params = location.search || '';
  var STATIC = params.indexOf('static=1') !== -1;
  if (STATIC) {
    doc.body.className = 'static';
  }

  function $(sel, scope) { return (scope || doc).querySelector(sel); }
  function $all(sel, scope) { return (scope || doc).querySelectorAll(sel); }

  /* ------------------------------------------------------------------
     1. Menú desplegable de navegación
  ------------------------------------------------------------------ */
  var dropdownWrap = $('#productsDropdown');
  var dropdownTrigger = $('#dropdownTrigger');
  if (dropdownTrigger && dropdownWrap) {
    dropdownTrigger.addEventListener('click', function (ev) {
      ev.stopPropagation();
      dropdownWrap.classList.toggle('open');
    });
    doc.addEventListener('click', function (ev) {
      if (!dropdownWrap.contains(ev.target)) {
        dropdownWrap.classList.remove('open');
      }
    });
  }

  /* ------------------------------------------------------------------
     2. Menú móvil (hamburguesa)
  ------------------------------------------------------------------ */
  var burger = $('#navBurger');
  var nav = $('#mainNav');
  if (burger && nav) {
    burger.addEventListener('click', function () {
      nav.classList.toggle('mobile-open');
    });
    // El botón «Soluciones» abre su submenú; solo los enlaces navegan y cierran.
    var navLinks = $all('a.nav-link, a.dropdown-item', nav);
    for (var i = 0; i < navLinks.length; i++) {
      navLinks[i].addEventListener('click', function () {
        nav.classList.remove('mobile-open');
        if (dropdownWrap) dropdownWrap.classList.remove('open');
      });
    }
  }

  /* ------------------------------------------------------------------
     3. Tema claro / oscuro (modifica variables CSS vía clase)
  ------------------------------------------------------------------ */
  var themeToggle = $('#themeToggle');
  var themeLabel = $('#themeLabel');
  if (themeToggle) {
    themeToggle.addEventListener('click', function () {
      var dark = root.classList.toggle('theme-dark');
      if (themeLabel) {
        themeLabel.textContent = dark ? 'Oscuro' : 'Claro';
      }
    });
  }

  /* ------------------------------------------------------------------
     4. Modal (fixed) — abrir/cerrar con botones, backdrop y tecla Esc
  ------------------------------------------------------------------ */
  var overlay = $('#modalOverlay');
  var openBtn = $('#openModal');
  function openModal() {
    if (!overlay) return;
    overlay.hidden = false;
    // doble rAF para que la transición se aplique tras el render
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        overlay.classList.add('visible');
      });
    });
  }
  function closeModal() {
    if (!overlay) return;
    overlay.classList.remove('visible');
    setTimeout(function () { overlay.hidden = true; }, 260);
  }
  if (openBtn) openBtn.addEventListener('click', openModal);
  if (overlay) {
    var closeBtn = $('#modalClose');
    var cancelBtn = $('#modalCancel');
    var confirmBtn = $('#modalConfirm');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeModal);
    if (confirmBtn) confirmBtn.addEventListener('click', function () {
      closeModal();
    });
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) closeModal();
    });
  }

  /* ------------------------------------------------------------------
     5. Eventos de teclado globales: Esc cierra el modal, "/" enfoca búsqueda
  ------------------------------------------------------------------ */
  doc.addEventListener('keydown', function (ev) {
    var key = ev.key || '';
    if (key === 'Escape' && overlay && !overlay.hidden) {
      closeModal();
    }
    if (key === '/' ) {
      var search = $('#headerSearch');
      if (search && document.activeElement !== search) {
        ev.preventDefault();
        search.focus();
      }
    }
  });

  /* ------------------------------------------------------------------
     6. Pestañas
  ------------------------------------------------------------------ */
  var tabsComponent = $('#tabsComponent');
  if (tabsComponent) {
    var tabButtons = $all('.tab-btn', tabsComponent);
    var tabPanels = $all('.tab-panel', tabsComponent);
    for (var t = 0; t < tabButtons.length; t++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          var target = btn.getAttribute('data-tab');
          for (var j = 0; j < tabButtons.length; j++) {
            tabButtons[j].classList.toggle('is-active', tabButtons[j] === btn);
          }
          for (var k = 0; k < tabPanels.length; k++) {
            tabPanels[k].classList.toggle('is-active', tabPanels[k].id === target);
          }
        });
      })(tabButtons[t]);
    }
  }

  /* ------------------------------------------------------------------
     7. Precios mensual / anual (manipulación de contenido)
  ------------------------------------------------------------------ */
  var billingButtons = $all('.billing-btn');
  if (billingButtons.length > 0) {
    for (var b = 0; b < billingButtons.length; b++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          var cycle = btn.getAttribute('data-cycle');
          for (var j = 0; j < billingButtons.length; j++) {
            billingButtons[j].classList.toggle('is-active', billingButtons[j] === btn);
          }
          var amounts = $all('.price-amount');
          for (var k = 0; k < amounts.length; k++) {
            var value = amounts[k].getAttribute('data-' + cycle);
            if (value !== null) amounts[k].textContent = value;
          }
        });
      })(billingButtons[b]);
    }
  }

  /* ------------------------------------------------------------------
     8. Acordeón FAQ (clases + max-height)
  ------------------------------------------------------------------ */
  var faqItems = $all('.faq-item');
  for (var f = 0; f < faqItems.length; f++) {
    (function (item) {
      var q = $('.faq-question', item);
      if (q) {
        q.addEventListener('click', function () {
          var isOpen = item.classList.contains('open');
          // cerrar los demás
          for (var j = 0; j < faqItems.length; j++) {
            if (faqItems[j] !== item) faqItems[j].classList.remove('open');
          }
          item.classList.toggle('open', !isOpen);
        });
      }
    })(faqItems[f]);
  }

  /* ------------------------------------------------------------------
     9. Formulario de contacto con validación (crea/elimina mensajes)
  ------------------------------------------------------------------ */
  var contactForm = $('#contactForm');
  function setError(inputId, message) {
    var input = $('#' + inputId);
    var errorEl = $('[data-error-for="' + inputId + '"]');
    if (errorEl) errorEl.textContent = message || '';
    if (input) {
      var field = input.parentElement;
      if (field && field.classList) {
        field.classList.toggle('has-error', !!message);
      }
      if (input.type === 'checkbox') {
        var row = input.parentElement;
        if (row) row.classList.toggle('has-error', !!message);
      }
    }
  }
  function validEmail(v) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  }
  if (contactForm) {
    contactForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var ok = true;
      var name = $('#fName');
      var email = $('#fEmail');
      var message = $('#fMessage');
      var terms = $('#fTerms');

      if (!name.value || name.value.trim().length < 2) {
        setError('fName', 'Escribe tu nombre (mínimo 2 caracteres).');
        ok = false;
      } else setError('fName', '');

      if (!email.value || !validEmail(email.value)) {
        setError('fEmail', 'Introduce un email válido, por ejemplo ada@empresa.com.');
        ok = false;
      } else setError('fEmail', '');

      if (!message.value || message.value.trim().length < 10) {
        setError('fMessage', 'Cuéntanos un poco más (mínimo 10 caracteres).');
        ok = false;
      } else setError('fMessage', '');

      if (!terms.checked) {
        setError('fTerms', 'Necesitamos tu consentimiento para contactarte.');
        ok = false;
      } else setError('fTerms', '');

      var success = $('#formSuccess');
      if (ok) {
        if (success) success.hidden = false;
        var submit = $('#submitBtn');
        if (submit) {
          submit.textContent = '¡Enviada!';
          submit.disabled = true;
        }
        // limpiar el formulario tras 2.5 s (temporizador)
        setTimeout(function () {
          contactForm.reset();
          if (success) success.hidden = true;
          if (submit) {
            submit.textContent = 'Enviar solicitud';
            submit.disabled = false;
          }
        }, 2500);
      } else if (success) {
        success.hidden = true;
      }
    });
    // feedback en vivo mientras se escribe
    var emailInput = $('#fEmail');
    if (emailInput) {
      emailInput.addEventListener('input', function () {
        if (emailInput.value && !validEmail(emailInput.value)) {
          setError('fEmail', 'El email aún no es válido…');
        } else {
          setError('fEmail', '');
        }
      });
    }
  }

  /* ------------------------------------------------------------------
     10. Boletín del footer
  ------------------------------------------------------------------ */
  var newsForm = $('#newsForm');
  if (newsForm) {
    newsForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var email = $('#newsEmail');
      var msg = $('#newsMsg');
      if (email.value && validEmail(email.value)) {
        msg.textContent = '¡Listo! Revisa tu bandeja de entrada.';
        msg.classList.remove('is-error');
        email.value = '';
      } else {
        msg.textContent = 'Ese email no parece válido.';
        msg.classList.add('is-error');
      }
    });
  }

  /* ------------------------------------------------------------------
     11. Scroll: barra de progreso, nav activo, botón volver arriba
  ------------------------------------------------------------------ */
  var progress = $('#scrollProgress');
  var backTop = $('#backTop');
  var sections = ['features', 'showcase', 'pricing', 'contact'];
  var navAnchors = {};
  var links = $all('.nav-list .nav-link');
  for (var l = 0; l < links.length; l++) {
    var href = links[l].getAttribute('href');
    if (href && href.charAt(0) === '#') navAnchors[href.slice(1)] = links[l];
  }
  function onScroll() {
    var y = window.scrollY || 0;
    var max = doc.body.scrollHeight - window.innerHeight;
    if (progress && max > 0) {
      progress.style.width = Math.min(100, (y / max) * 100) + '%';
    }
    if (backTop) {
      backTop.hidden = y < 500;
    }
    // sección activa (usa getBoundingClientRect)
    var active = null;
    for (var s = 0; s < sections.length; s++) {
      var el = doc.getElementById(sections[s]);
      if (!el) continue;
      var rect = el.getBoundingClientRect();
      if (rect.top <= 140 && rect.bottom > 140) {
        active = sections[s];
        break;
      }
    }
    for (var key in navAnchors) {
      if (navAnchors.hasOwnProperty(key)) {
        navAnchors[key].classList.toggle('is-active', key === active);
      }
    }
  }
  window.addEventListener('scroll', onScroll);
  window.addEventListener('resize', onScroll);
  onScroll();
  if (backTop) {
    backTop.addEventListener('click', function (ev) {
      ev.preventDefault();
      window.scrollTo(0, 0);
    });
  }

  /* ------------------------------------------------------------------
     12. Contadores animados del hero (rAF) — instantáneos en modo estático
  ------------------------------------------------------------------ */
  var counters = $all('[data-count]');
  var countersDone = false;
  function runCounters() {
    if (countersDone) return;
    countersDone = true;
    for (var i = 0; i < counters.length; i++) {
      (function (el) {
        var target = parseFloat(el.getAttribute('data-count'));
        var decimals = parseInt(el.getAttribute('data-decimals') || '0', 10);
        var suffix = el.getAttribute('data-suffix') || '';
        var group = target >= 1000;
        function fmt(n) {
          var s = n.toFixed(decimals);
          if (group) {
            var parts = s.split('.');
            parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
            s = parts.join(',');
          }
          return s + suffix;
        }
        if (STATIC) {
          el.textContent = fmt(target);
          return;
        }
        var start = null;
        var duration = 1400;
        function step(ts) {
          if (start === null) start = ts;
          var p = Math.min(1, (ts - start) / duration);
          var eased = 1 - Math.pow(1 - p, 3);
          el.textContent = fmt(target * eased);
          if (p < 1) requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
      })(counters[i]);
    }
  }
  // disparar al hacer scroll al hero o directamente si ya está visible
  window.addEventListener('scroll', function once() {
    runCounters();
    window.removeEventListener('scroll', once);
  });
  setTimeout(runCounters, 600);

  /* ------------------------------------------------------------------
     13. Recalcular mini-estadística (botón que modifica contenido)
  ------------------------------------------------------------------ */
  var recalcBtn = $('#recalcStat');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', function () {
      var stat = $('#miniStat');
      if (!stat) return;
      var hours = 30 + Math.round(Math.random() * 40);
      stat.textContent = hours + ' h';
    });
  }

  /* ------------------------------------------------------------------
     14. Reloj del servidor (setInterval → contenido dinámico)
  ------------------------------------------------------------------ */
  var clock = $('#serverClock');
  function tickClock() {
    if (!clock) return;
    var now = new Date();
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    clock.textContent = pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
  }
  if (STATIC) {
    tickClock();
  } else if (clock) {
    tickClock();
    setInterval(tickClock, 1000);
  }

  /* ------------------------------------------------------------------
     15. Consola de prueba (visible en la consola del renderizador)
  ------------------------------------------------------------------ */
  console.log('Nebula Labs cargado. Motor de eventos listo.');
  if (STATIC) {
    console.log('Modo estático activo: animaciones y temporizadores congelados para la comparación visual.');
  }
})();
