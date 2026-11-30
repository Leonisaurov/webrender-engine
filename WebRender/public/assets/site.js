(() => {
  'use strict';

  const ready = (callback) => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', callback, { once: true });
    else callback();
  };

  ready(() => {
    const menu = document.getElementById('menu-productos');
    const menuButtons = [...document.querySelectorAll('.menu-button, .menu-toggle')];
    const closeMenus = () => {
      menu.hidden = true;
      menuButtons.forEach((button) => button.setAttribute('aria-expanded', 'false'));
    };

    menuButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const opening = button.getAttribute('aria-expanded') !== 'true';
        closeMenus();
        if (opening) {
          if (button.classList.contains('menu-button')) menu.hidden = false;
          button.setAttribute('aria-expanded', 'true');
        }
      });
    });

    document.addEventListener('click', (event) => {
      if (!event.target.closest('.menu-wrap') && !event.target.closest('.menu-toggle')) closeMenus();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeMenus();
    });

    const tabs = [...document.querySelectorAll('[role="tab"]')];
    const activateTab = (tab) => {
      tabs.forEach((candidate) => {
        const selected = candidate === tab;
        candidate.classList.toggle('active', selected);
        candidate.setAttribute('aria-selected', String(selected));
        candidate.tabIndex = selected ? 0 : -1;
        const panel = document.getElementById(candidate.getAttribute('aria-controls'));
        panel.hidden = !selected;
        panel.classList.toggle('active', selected);
      });
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activateTab(tab));
      tab.addEventListener('keydown', (event) => {
        let next = null;
        if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length];
        if (event.key === 'ArrowLeft') next = tabs[(index - 1 + tabs.length) % tabs.length];
        if (event.key === 'Home') next = tabs[0];
        if (event.key === 'End') next = tabs[tabs.length - 1];
        if (next) { event.preventDefault(); activateTab(next); next.focus(); }
      });
    });

    const dialog = document.getElementById('demo-dialog');
    document.querySelectorAll('[data-open-dialog]').forEach((button) => {
      button.addEventListener('click', () => {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        console.log('Diálogo abierto');
      });
    });
    dialog.addEventListener('close', () => showToast('Solicitud registrada localmente. No se enviaron datos.'));
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });

    const form = document.getElementById('contact-form');
    const fields = [
      { input: document.getElementById('name'), error: document.getElementById('name-error'), validate: (value) => value.trim().length >= 2 ? '' : 'Escribe al menos 2 caracteres.' },
      { input: document.getElementById('email'), error: document.getElementById('email-error'), validate: (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? '' : 'Introduce un correo válido, por ejemplo nombre@empresa.com.' },
    ];
    const validateField = (field) => {
      const message = field.validate(field.input.value);
      field.error.textContent = message;
      field.input.setAttribute('aria-invalid', message ? 'true' : 'false');
      return !message;
    };
    fields.forEach((field) => {
      field.input.addEventListener('blur', () => validateField(field));
      field.input.addEventListener('input', () => {
        if (field.input.getAttribute('aria-invalid') === 'true') validateField(field);
      });
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const valid = fields.map(validateField).every(Boolean);
      const status = document.getElementById('form-status');
      if (!valid) {
        status.textContent = 'Revisa los campos marcados antes de continuar.';
        fields.find((field) => field.input.getAttribute('aria-invalid') === 'true').input.focus();
        return;
      }
      const name = document.getElementById('name').value.trim().split(/\s+/)[0];
      status.textContent = `Gracias, ${name}. La solicitud de demostración quedó validada localmente.`;
      showToast('Formulario válido · ningún dato salió de esta página');
      form.reset();
      fields.forEach((field) => { field.input.setAttribute('aria-invalid', 'false'); field.error.textContent = ''; });
    });

    const grid = document.getElementById('feature-grid');
    const count = document.getElementById('module-count');
    const updateCount = () => { count.textContent = `${grid.children.length} módulos`; };
    document.getElementById('add-module').addEventListener('click', () => {
      const card = document.createElement('article');
      card.className = 'feature-card dynamic-module';
      card.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><h3>Módulo dinámico</h3><p>Este nodo fue creado por JavaScript, insertado en el DOM y vuelto a distribuir por el motor.</p><button class="text-button remove-module" type="button">Eliminar módulo</button>';
      card.style.opacity = '0';
      card.style.transform = 'translateY(12px)';
      grid.appendChild(card);
      requestAnimationFrame(() => { card.style.opacity = '1'; card.style.transform = 'translateY(0)'; });
      card.querySelector('.remove-module').addEventListener('click', () => { card.remove(); updateCount(); });
      updateCount();
      showToast('Módulo creado y renderizado');
    });
    document.getElementById('reset-modules').addEventListener('click', () => {
      grid.querySelectorAll('.dynamic-module').forEach((card) => card.remove());
      updateCount();
    });

    const release = document.getElementById('simulate-release');
    release.addEventListener('click', () => {
      release.disabled = true;
      release.textContent = 'Validando contrato…';
      release.style.opacity = '0.65';
      setTimeout(() => { release.textContent = 'Promoción al 25 %'; release.style.opacity = '0.8'; }, 700);
      setTimeout(() => { release.textContent = 'Promoción al 100 %'; release.style.opacity = '1'; release.disabled = false; showToast('Release sintética completada'); }, 1500);
    });

    const toast = document.getElementById('toast');
    let toastTimer = null;
    function showToast(message) {
      toast.textContent = message;
      toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toast.hidden = true; }, 3200);
    }

    const progress = document.querySelector('.reading-progress');
    let scrollScheduled = false;
    const updateProgress = () => {
      scrollScheduled = false;
      const max = Math.max(1, document.body.scrollHeight - innerHeight);
      const value = Math.min(1, Math.max(0, scrollY / max));
      progress.style.transform = `scaleX(${value})`;
    };
    window.addEventListener('scroll', () => {
      if (!scrollScheduled) { scrollScheduled = true; requestAnimationFrame(updateProgress); }
    }, { passive: true });

    const clock = document.getElementById('page-clock');
    const tick = () => {
      const now = new Date();
      clock.textContent = now.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      clock.dateTime = now.toISOString();
    };
    tick();
    setInterval(tick, 1000);

    const status = document.getElementById('live-status');
    let regions = 3;
    setInterval(() => {
      regions = regions === 3 ? 4 : 3;
      status.textContent = `${regions} regiones sincronizadas`;
    }, 5000);

    console.log('Nodo listo: menú, pestañas, diálogo, formulario y DOM dinámico activos');
    updateProgress();
  });
})();
