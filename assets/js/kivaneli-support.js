// KIVANELI Support Chat Widget + Botón flotante WhatsApp oficial (Elisabet +34 623 550 119).
// Respuestas automaticas por escenarios (plazos, zonas, pago COD/tarjeta, devolucion,
// garantia y dudas especificas de cada producto) + formulario de consulta que guarda
// en Neon (support_inquiries), avisa en /admin y envia correo inmediato a beauty@kivaneli.es.

(function () {
  const PRODUCT_FAQS = {
    bolsas: {
      label: 'Bolsas al Vacío Sin Bomba',
      questions: [
        {
          id: 'prod_q1',
          label: '¿Necesitan bomba o aspiradora?',
          answer: 'No. Cada bolsa incorpora una válvula rápida de compresión manual: cierras la doble cremallera, presionas con las manos o enrollas la bolsa y el aire sale al instante sin enchufes ni accesorios.'
        },
        {
          id: 'prod_q2',
          label: '¿Qué cabe en el pack de 2 bolsas?',
          answer: 'Caben edredones, mantas, abrigos de invierno o ropa de viaje. El pack de 1 incluye 2 bolsas (29,99 € COD / 27,99 € tarjeta); el pack más vendido de 2 incluye 4 bolsas (44,99 € COD / 42,99 € tarjeta, ahorras 14,99 €).'
        }
      ]
    },
    cepillo: {
      label: 'Cepillo de Vapor Mascotas (Blanco)',
      questions: [
        {
          id: 'prod_q1',
          label: '¿El vapor quema a mi perro o gato?',
          answer: 'No. Emite una micro-bruma fría/templada ultrasónica que solo humedece ligeramente el pelaje para atrapar el pelo suelto sin electricidad estática ni tirones. Funciona con carga USB.'
        },
        {
          id: 'prod_q2',
          label: '¿Qué color se envía y sirve para pelo largo?',
          answer: 'Se envía en color Blanco (único disponible en almacén España con envío 24h). Sus púas suaves de silicona sirven tanto para perros y gatos de pelo corto como de pelo largo.'
        }
      ]
    },
    perchas: {
      label: 'Perchas Dobles de Ventosa Sin Taladro',
      questions: [
        {
          id: 'prod_q1',
          label: '¿En qué superficies pegan sin caerse?',
          answer: 'Pegan con máxima firmeza sobre superficies lisas y no porosas: azulejo cerámico liso, mampara de cristal, espejo, acero, mármol pulido o mueble lacado. No están recomendadas para paredes porosas, gotelé o yeso.'
        },
        {
          id: 'prod_q2',
          label: '¿Cuánto peso aguantan y cómo se instalan?',
          answer: 'Aguantan hasta 5 kg por percha doble. Solo limpias y secas la superficie, apoyas la ventosa y giras la rosca de vacío en 3 segundos. Se pueden recolocar sin dejar marcas.'
        }
      ]
    },
    espejo: {
      label: 'Espejo LED Recargable (3 Tonos)',
      questions: [
        {
          id: 'prod_q1',
          label: '¿Se carga por USB o lleva pilas?',
          answer: 'Lleva batería interna recargable mediante cable USB Tipo C, sin necesidad de comprar pilas. Puedes cargarlo en el propio coche o en cualquier cargador USB estándar.'
        },
        {
          id: 'prod_q2',
          label: '¿Cómo se sujeta y qué medidas tiene?',
          answer: 'Mide 25 × 12,7 × 2,2 cm (ultrafino) y trae correas traseras ajustables para fijarlo en segundos al parasol del coche, o llevarlo cómodamente en el bolso o maleta. Un toque en su botón táctil cambia entre luz cálida (2000K), neutra (4000K) y fría (6000K).'
        }
      ]
    },
    organizador: {
      label: 'Organizador de Maquillaje 2 Cajones',
      questions: [
        {
          id: 'prod_q1',
          label: '¿Qué medidas tiene y cabe en un tocador pequeño?',
          answer: 'Tiene un formato compacto de 19 × 11,2 × 16 cm pensado para encimeras de baño, mesillas y tocadores reducidos, aprovechando la altura con 2 cajones inferiores con malla negra antideslizante y bandeja superior con varios compartimentos.'
        },
        {
          id: 'prod_q2',
          label: '¿De qué material es y cómo se limpia?',
          answer: 'Está fabricado en acrílico transparente resistente para localizar cada labial, brocha o joya de un vistazo. Se limpia en segundos con un paño húmedo suave.'
        }
      ]
    },
    limpiador: {
      label: 'Limpiador Facial de Poros Recargable',
      questions: [
        {
          id: 'prod_q1',
          label: '¿Duele o resulta incómodo al usarlo?',
          answer: 'No. Está pensado para un uso suave y cómodo dentro de tu rutina facial diaria en casa, con varios niveles de intensidad regulables para empezar siempre en el nivel más suave sobre la piel humedecida.'
        },
        {
          id: 'prod_q2',
          label: '¿Se carga por USB y qué tamaño tiene?',
          answer: 'Sí, funciona con batería interna recargable por cable USB sin cables mientras lo utilizas. Es compacto y ligero (21 × 8 × 4 cm, 130 g), cómodo para guardar en el baño o llevar de viaje.'
        }
      ]
    },
    tienda: {
      label: 'Escaparate KIVANELI',
      questions: [
        {
          id: 'prod_q1',
          label: '¿Cómo hago un pedido?',
          answer: 'Pulsa en el producto que te interese, elige el pack (1, 2 o 3 unidades) y completa tus datos de entrega en 1 minuto sin crear cuenta. Puedes elegir pago contra reembolso (0 € hoy) o tarjeta con 2 € de ahorro.'
        }
      ]
    },
    seguimiento: {
      label: 'Seguimiento de pedido',
      questions: [
        {
          id: 'prod_q1',
          label: '¿Cuándo sale el enlace GLS?',
          answer: 'En cuanto el almacén prepara tu paquete y GLS lo recoge, el enlace directo aparece automáticamente en esta misma página de seguimiento y en tu correo si indicaste email.'
        },
        {
          id: 'prod_q2',
          label: '¿Puedo corregir la dirección?',
          answer: 'Si tu pedido aún no ha salido de almacén, envíanos tu número de pedido y la dirección corregida desde el formulario de este chat o a beauty@kivaneli.es y lo actualizamos antes del despacho.'
        }
      ]
    }
  };

  const COMMON_SCENARIOS = [
    {
      id: 'plazos',
      label: '🚚 Plazos de envío',
      answer: 'Enviamos desde almacén en España con GLS: entrega habitual en 24 horas laborables en Península y 48–72 horas laborables en Baleares, con envío incluido en el precio.'
    },
    {
      id: 'zonas',
      label: '📍 Zonas de envío',
      answer: 'Entregamos en toda España Península e Islas Baleares. Actualmente no realizamos envíos a Islas Canarias, Ceuta ni Melilla.'
    },
    {
      id: 'pago',
      label: '💶 Pago COD o Tarjeta (-2 €)',
      answer: 'Tienes dos opciones en todas las páginas de producto: 1) Contra reembolso (0 € hoy, pagas en efectivo al repartidor de GLS al recibir). 2) Pago con tarjeta mediante Stripe con 2,00 € de descuento directo y confirmación automática.'
    },
    {
      id: 'devolucion',
      label: '↩️ Devoluciones (14 días)',
      answer: 'Dispones de 14 días naturales desde la recepción para desistir (producto sin usar y en su embalaje original). Escríbenos desde este mismo chat o a beauty@kivaneli.es para recibir la autorización (RMA) y dirección del centro logístico en España. En desistimiento voluntario los portes de retorno corren a cargo del cliente; si el artículo llega defectuoso o erróneo los asume KIVANELI.'
    },
    {
      id: 'garantia',
      label: '🛡️ Garantía (2 años)',
      answer: 'Todos los artículos cuentan con 2 años de garantía legal frente a defectos de fabricación conforme a la normativa española (no cubre desgaste normal ni uso inadecuado).'
    }
  ];

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function initSupportWidget() {
    if (document.getElementById('kivSupportRoot')) return;

    const scriptEl = document.currentScript || document.querySelector('script[data-support-product]');
    const ctxPage = (window.KIVANELI_SUPPORT_CONTEXT && window.KIVANELI_SUPPORT_CONTEXT.page) || '';
    const productKey = (scriptEl && scriptEl.getAttribute('data-support-product')) || ctxPage || 'tienda';
    const productMeta = PRODUCT_FAQS[productKey] || PRODUCT_FAQS.tienda;
    const allScenarios = [...(productMeta.questions || []), ...COMMON_SCENARIOS];

    const root = document.createElement('div');
    root.id = 'kivSupportRoot';
    root.innerHTML = `
      <style>
        #kivWhatsappBtn {
          position: fixed;
          right: 16px;
          bottom: 132px;
          z-index: 45;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          background: #16A34A;
          color: #FFFFFF;
          border: 1px solid rgba(255,255,255,0.22);
          border-radius: 999px;
          padding: 10px 15px;
          font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
          font-size: 12.5px;
          font-weight: 700;
          text-decoration: none;
          box-shadow: 0 10px 26px rgba(22,163,74,0.34);
          transition: transform .15s ease, background .15s ease;
        }
        #kivWhatsappBtn:hover { background: #15803D; transform: translateY(-1px); }
        #kivSupportBtn {
          position: fixed;
          right: 12px;
          bottom: 84px;
          z-index: 45;
          display: inline-flex;
          align-items: center;
          gap: 7px;
          background: #111827;
          color: #ffffff;
          border: 1px solid rgba(255,255,255,0.14);
          border-radius: 999px;
          padding: 9px 13px;
          font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
          font-size: 11.5px;
          font-weight: 700;
          box-shadow: 0 12px 28px rgba(17,24,39,0.24);
          cursor: pointer;
          transition: transform .15s ease, background .15s ease, opacity .15s ease;
        }
        #kivSupportBtn:hover { background: #1F2937; transform: translateY(-1px); }
        #kivWhatsappBtn.kiv-obstructed, #kivSupportBtn.kiv-obstructed {
          opacity: 0;
          pointer-events: none;
        }
        body[data-kiv-consent-open="1"] #kivWhatsappBtn,
        body[data-kiv-consent-open="1"] #kivSupportBtn {
          opacity: 0;
          pointer-events: none;
          transform: translateY(8px);
        }
        @media (max-width: 767px) {
          #kivSupportBtn {
            bottom: calc(max(var(--kiv-sticky-cta-h, 0px), env(safe-area-inset-bottom, 0px)) + var(--kiv-consent-offset, 0px) + 10px);
          }
          #kivWhatsappBtn {
            bottom: calc(max(var(--kiv-sticky-cta-h, 0px), env(safe-area-inset-bottom, 0px)) + var(--kiv-consent-offset, 0px) + 56px);
          }
          #kivSupportPanel {
            bottom: calc(max(var(--kiv-sticky-cta-h, 0px), env(safe-area-inset-bottom, 0px)) + var(--kiv-consent-offset, 0px) + 10px);
            max-height: calc(100vh - max(var(--kiv-sticky-cta-h, 0px), env(safe-area-inset-bottom, 0px)) - var(--kiv-consent-offset, 0px) - 24px);
          }
          #kivSupportForm input:not([type="checkbox"]):not([type="radio"]),
          #kivSupportForm textarea {
            font-size: 16px !important;
          }
        }
        @media (min-width: 768px) {
          #kivWhatsappBtn { bottom: 72px; right: 22px; left: auto; }
          #kivSupportBtn { bottom: 22px; right: 22px; padding: 11px 16px; font-size: 12.5px; }
        }
        #kivSupportPanel {
          position: fixed;
          right: 14px;
          bottom: 78px;
          z-index: 60;
          width: min(370px, calc(100vw - 28px));
          max-height: min(560px, calc(100vh - 110px));
          display: none;
          flex-direction: column;
          background: #ffffff;
          border: 1px solid #E5E7EB;
          border-radius: 22px;
          overflow: hidden;
          box-shadow: 0 24px 60px rgba(17,24,39,0.24);
          font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
        }
        #kivSupportPanel.open { display: flex; }
        @media (min-width: 768px) {
          #kivSupportPanel { bottom: 76px; right: 22px; }
        }
      </style>

      <a id="kivWhatsappBtn" href="https://wa.me/34623550119" target="_blank" rel="noopener noreferrer" aria-label="Atención por WhatsApp +34 623 550 119">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.49 0 .16 5.33.16 11.9c0 2.1.55 4.15 1.59 5.96L0 24l6.31-1.66a11.88 11.88 0 0 0 5.75 1.47h.01c6.57 0 11.9-5.33 11.9-11.9 0-3.18-1.24-6.17-3.45-8.43Zm-8.46 18.31h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.89 9.9-9.89 2.64 0 5.12 1.03 6.99 2.9a9.83 9.83 0 0 1 2.89 6.99c0 5.46-4.44 9.89-9.89 9.89Zm5.43-7.41c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.05 1.02-1.05 2.5s1.07 2.9 1.22 3.1c.15.2 2.11 3.22 5.11 4.52.71.31 1.27.49 1.71.63.72.23 1.37.2 1.88.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z"/></svg>
        <span>WhatsApp</span>
      </a>

      <button type="button" id="kivSupportBtn" aria-label="Abrir centro de ayuda y soporte">
        <span style="width:8px;height:8px;border-radius:999px;background:#10B981;display:inline-block;"></span>
        <span>¿Dudas? Ayuda</span>
      </button>

      <div id="kivSupportPanel" role="dialog" aria-label="Soporte KIVANELI">
        <div style="background:#111827;color:#fff;padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div>
            <div style="font-size:13px;font-weight:800;letter-spacing:0.02em;">Ayuda KIVANELI</div>
            <div style="font-size:11px;color:#9CA3AF;">Respuestas al instante · beauty@kivaneli.es</div>
          </div>
          <button type="button" id="kivSupportClose" aria-label="Cerrar soporte" style="width:30px;height:30px;border-radius:999px;background:rgba(255,255,255,0.12);color:#fff;border:0;font-weight:700;cursor:pointer;">✕</button>
        </div>

        <div id="kivSupportBody" style="padding:14px;overflow-y:auto;flex:1;background:#F8F7F4;display:flex;flex-direction:column;gap:10px;">
          <div style="background:#fff;border:1px solid #E5E7EB;border-radius:14px;padding:11px 13px;font-size:12.5px;color:#1F2937;line-height:1.5;">
            Hola 👋 Elige un tema para ver la respuesta al instante sobre <strong>${esc(productMeta.label)}</strong> o envíanos tu pregunta directa al equipo.
          </div>

          <div id="kivSupportChips" style="display:flex;flex-wrap:wrap;gap:6px;">
            ${allScenarios.map(s => `
              <button type="button" data-kiv-scenario="${esc(s.id)}" style="background:#fff;border:1px solid #D1D5DB;color:#111827;border-radius:999px;padding:6px 11px;font-size:11.5px;font-weight:700;cursor:pointer;text-align:left;">
                ${esc(s.label)}
              </button>
            `).join('')}
          </div>

          <div id="kivSupportThread" style="display:flex;flex-direction:column;gap:8px;"></div>

          <div id="kivSupportFormWrap" style="display:none;background:#fff;border:1px solid #E5E7EB;border-radius:16px;padding:13px;">
            <div style="font-size:12px;font-weight:800;color:#111827;margin-bottom:8px;">Enviar pregunta al equipo (respuesta por email)</div>
            <form id="kivSupportForm" style="display:flex;flex-direction:column;gap:8px;" novalidate>
              <input type="text" id="kivSupWebsite" name="website" tabindex="-1" autocomplete="off" style="display:none;">
              <input type="text" id="kivSupName" required placeholder="Tu nombre *" style="width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #D1D5DB;border-radius:10px;font-size:12.5px;">
              <input type="email" id="kivSupEmail" required placeholder="Tu email (para responderte) *" style="width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #D1D5DB;border-radius:10px;font-size:12.5px;">
              <textarea id="kivSupMessage" rows="3" required placeholder="Escribe aquí tu pregunta sobre el producto o tu envío..." style="width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #D1D5DB;border-radius:10px;font-size:12.5px;resize:vertical;"></textarea>
              <div id="kivSupFeedback" style="display:none;font-size:11.5px;font-weight:700;border-radius:10px;padding:8px 10px;"></div>
              <button type="submit" id="kivSupSubmit" style="background:#C2410C;color:#fff;border:0;border-radius:10px;padding:10px 12px;font-size:12px;font-weight:800;cursor:pointer;">
                Enviar consulta
              </button>
            </form>
          </div>
        </div>

        <div style="background:#fff;border-top:1px solid #E5E7EB;padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <button type="button" id="kivSupportToggleForm" style="flex:1;background:#111827;color:#fff;border:0;border-radius:10px;padding:9px 12px;font-size:11.5px;font-weight:700;cursor:pointer;">
            ✉️ Escribir otra pregunta al equipo
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(root);

    const panel = document.getElementById('kivSupportPanel');
    const btn = document.getElementById('kivSupportBtn');
    const closeBtn = document.getElementById('kivSupportClose');
    const bodyEl = document.getElementById('kivSupportBody');
    const threadEl = document.getElementById('kivSupportThread');
    const formWrap = document.getElementById('kivSupportFormWrap');
    const toggleFormBtn = document.getElementById('kivSupportToggleForm');
    const form = document.getElementById('kivSupportForm');
    const feedback = document.getElementById('kivSupFeedback');
    const submitBtn = document.getElementById('kivSupSubmit');

    function openSupport(showFormDirectly = false) {
      panel.classList.add('open');
      if (showFormDirectly) {
        formWrap.style.display = 'block';
        bodyEl.scrollTop = bodyEl.scrollHeight;
      }
    }

    function closeSupport() {
      panel.classList.remove('open');
    }

    window.kivaneliSupport = { open: openSupport, close: closeSupport };

    btn.addEventListener('click', () => {
      if (panel.classList.contains('open')) closeSupport();
      else openSupport(false);
    });
    closeBtn.addEventListener('click', closeSupport);

    // Hide floating buttons when CTA button or footer is visible on screen so they never overlap
    if ('IntersectionObserver' in window) {
      const waBtn = document.getElementById('kivWhatsappBtn');
      const obsTargets = [document.getElementById('pedido-cod'), document.getElementById('codSubmitBtn'), document.querySelector('footer')].filter(Boolean);
      if (obsTargets.length) {
        const visibleSet = new Set();
        const obs = new IntersectionObserver((entries) => {
          entries.forEach(en => {
            if (en.isIntersecting) visibleSet.add(en.target);
            else visibleSet.delete(en.target);
          });
          const hide = visibleSet.size > 0 && !panel.classList.contains('open');
          if (btn) btn.classList.toggle('kiv-obstructed', hide);
          if (waBtn) waBtn.classList.toggle('kiv-obstructed', hide);
        }, { threshold: 0.05 });
        obsTargets.forEach(t => obs.observe(t));
      }
    }

    toggleFormBtn.addEventListener('click', () => {
      const showing = formWrap.style.display === 'block';
      formWrap.style.display = showing ? 'none' : 'block';
      if (!showing) {
        bodyEl.scrollTop = bodyEl.scrollHeight;
        const nameEl = document.getElementById('kivSupName');
        if (nameEl) nameEl.focus();
      }
    });

    root.querySelectorAll('[data-kiv-scenario]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const id = chip.getAttribute('data-kiv-scenario');
        const found = allScenarios.find(s => s.id === id);
        if (!found) return;

        const userMsg = document.createElement('div');
        userMsg.style.cssText = 'align-self:flex-end;background:#111827;color:#fff;border-radius:14px 14px 4px 14px;padding:8px 12px;font-size:12px;font-weight:600;max-width:85%;';
        userMsg.textContent = found.label;

        const botMsg = document.createElement('div');
        botMsg.style.cssText = 'align-self:flex-start;background:#fff;border:1px solid #E5E7EB;color:#1F2937;border-radius:14px 14px 14px 4px;padding:10px 12px;font-size:12px;line-height:1.55;max-width:92%;';
        botMsg.textContent = found.answer;

        threadEl.appendChild(userMsg);
        threadEl.appendChild(botMsg);
        bodyEl.scrollTop = bodyEl.scrollHeight;
      });
    });

    // Expose helper for inline buttons
    window.kivaneliOpenSupport = openSupport;

    // Bind any inline links/buttons on page with [data-open-support]
    document.querySelectorAll('[data-open-support]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        openSupport(el.getAttribute('data-open-support') === 'form');
      });
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = (document.getElementById('kivSupName')?.value || '').trim();
      const email = (document.getElementById('kivSupEmail')?.value || '').trim();
      const message = (document.getElementById('kivSupMessage')?.value || '').trim();
      const website = (document.getElementById('kivSupWebsite')?.value || '').trim();

      const setFb = (ok, text) => {
        feedback.style.display = 'block';
        feedback.style.background = ok ? '#ECFDF5' : '#FEF2F2';
        feedback.style.color = ok ? '#065F46' : '#991B1B';
        feedback.style.border = ok ? '1px solid #A7F3D0' : '1px solid #FECACA';
        feedback.textContent = text;
      };

      if (name.length < 2) return setFb(false, 'Por favor, indica tu nombre.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setFb(false, 'Introduce un email válido para poder responderte.');
      if (message.length < 8) return setFb(false, 'Escribe brevemente tu consulta (mínimo 8 caracteres).');

      submitBtn.disabled = true;
      submitBtn.textContent = 'Enviando...';
      try {
        const res = await fetch('/api/customer-actions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'submit_support_inquiry',
            website,
            name,
            email,
            message,
            product: productKey,
            page_path: window.location.pathname
          })
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.success) {
          throw new Error((data && data.error) || 'No se pudo enviar la consulta ahora mismo.');
        }
        setFb(true, '✅ Recibida. Te responderemos pronto en ' + email + ' (también atendemos en beauty@kivaneli.es).');
        form.reset();
      } catch (err) {
        setFb(false, err.message || 'Error de conexión. Puedes escribir directamente a beauty@kivaneli.es.');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Enviar consulta';
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSupportWidget);
  } else {
    initSupportWidget();
  }
})();
