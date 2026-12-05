import { parseFecha, calcularEdadDesdeFechas, evaluarRango, performMedicalCalculations, motivosEgfrNoCalculado, bandaObrycki, zScoreToPercentile, formatearPercentil } from './math-engine.js';
import { PARAMETROS, SECCIONES, TAB_FIELDS, APP_VERSION, APP_YEAR } from './constants.js';
import { exportToPDF } from './pdf-export.js';
import { generateReport, exportToWord, printReport, copyToClipboard } from './report-generator.js';
import { getEl, escapeHTML } from './utils.js';

// ======================================================================================
// 1. REGISTRO DEL SERVICE WORKER CON GESTIÓN AVANZADA DE ACTUALIZACIONES (PWA)
// ======================================================================================
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js').then(registration => {
            console.log('SW registrado correctamente');

            if (registration.waiting) {
                mostrarAvisoActualizacion(registration.waiting);
            }

            registration.addEventListener('updatefound', () => {
                const newWorker = registration.installing;
                newWorker.addEventListener('statechange', () => {
                    if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                        mostrarAvisoActualizacion(newWorker);
                    }
                });
            });

            setInterval(() => {
                registration.update();
            }, 60 * 60 * 1000); 

        });

        let refreshing;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (refreshing) return;
            window.location.reload();
            refreshing = true;
        });
    });
}

function mostrarAvisoActualizacion(worker) {
    const isDark = document.documentElement.getAttribute('data-color-scheme') === 'dark';
    const Toast = Swal.mixin({
        toast: true,
        position: 'bottom-end',
        showConfirmButton: true,
        confirmButtonText: '🔄 Actualizar ahora',
        showCancelButton: true,
        cancelButtonText: 'Más tarde',
        timer: null,
        background: isDark ? '#1e293b' : '#ffffff',
        color:      isDark ? '#f1f5f9' : '#0f172a',
        confirmButtonColor: 'var(--color-primary)'
    });
    Toast.fire({
        icon: 'info',
        title: 'Nueva versión disponible'
    }).then((result) => {
        if (result.isConfirmed) {
            worker.postMessage({ type: 'SKIP_WAITING' });
        }
    });
}
// ===============================================
// 2. VARIABLES GLOBALES Y CONFIGURACIÓN
// ===============================================
let fieldIds = [];
let camposParaContador = [];
let debounceTimer = null;

const AppState = {
    calculatedResults: {},
    primeraValidacion: false,
    edadEnAños: null, // null = edad desconocida o fechas no válidas
    edadEnMeses: null,
    edadTotalMeses: null,
    snapshot: null, // Foto del último cálculo: datos, edad y opciones de ecografía
    resultadosObsoletos: false, // true si el formulario cambió después de calcular
    calculando: false, // true mientras hay un cálculo en curso
    valoresFueraRango: [],
    ecografiaReportText: "",
    reportPlainText: ""
};

const SESSION_STORAGE_KEY = 'calcRenalDataTemporales_v2';
const LEGACY_SESSION_STORAGE_KEY = 'calcRenalDataTemporales';
const THEME_STORAGE_KEY = 'themePref';

// Únicos campos que se marcan como error si faltan: sin ellos no hay edad ni ajuste por superficie/peso
const CAMPOS_ESENCIALES = ['sexo', 'fecha_nacimiento', 'fecha_analitica', 'peso_kg', 'talla_cm'];
const CAMPOS_TECLADO_DECIMAL = ['peso_kg', 'talla_cm', 'ph_plasma', 'pco2_mmhg', 'hco3_mmol_l', 'densidad', 'ph_orina', 'osmolalidad_orina_mosm_kg'];
// Decimales máximos al escribir (por defecto 2; la talla se mide con 1 decimal)
const DECIMALES_MAXIMOS = { talla_cm: 1 };
// ────────────────────────────────────────────────────────────────────────────


document.addEventListener('DOMContentLoaded', function() {
    if (location.hostname === 'localhost') console.log('🚀 Dev mode');
    setupAutoSave();
        fieldIds = Array.from(document.querySelectorAll('#clinicalForm input[id], #clinicalForm select[id]'))
        .filter(input => input.id !== 'edad_calculada' && input.type !== 'checkbox' && input.type !== 'radio')
        .map(input => input.id);    
    camposParaContador = [...fieldIds, 'sedimento_urinario', 'comentario_nutricional', 'serie_blanca', 'serie_plaquetaria', 'coagulacion'];
    configureNumericValidation();
    restaurarEstadoFormulario();
    configurarEventosFechas();
    verifyFieldsExist();
    setupTabNavigation();
    setupFormEvents();
    setupButtons();
    updateFieldCounter();
    inyectarUnidadesEnInputs();

    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('modo') === 'test') {
        activarModoTest();
    }

    setupSecretTap();
    setupThemeToggle(); 
    posicionarDropdownExport(); 

    const checkMonoreno = getEl('check_monoreno');
    if (checkMonoreno) {
        checkMonoreno.addEventListener('change', function() {
            toggleMonoreno(this.checked);
        });
    }

    const radiosRinon = document.querySelectorAll('input[name="radio_rinon_unico"]');
    radiosRinon.forEach(radio => {
        radio.addEventListener('change', function() {
            seleccionarRinonUnico(this.value);
        });
    });

    // Accesibilidad: Ocultar todos los iconos decorativos a los lectores de pantalla
    document.querySelectorAll('i.fas, i.far').forEach(icon => icon.setAttribute('aria-hidden', 'true'));
});

// ===============================================
// DROPDOWN EXPORTAR — posicionamiento inteligente
// ===============================================
function posicionarDropdownExport() {
    const details = document.querySelector('.export-details');
    const dropdown = document.querySelector('.export-dropdown');
    if (!details || !dropdown) return;

    const summary = details.querySelector('.export-summary');

    // Ocultar ANTES de que el navegador lo pinte en posición por defecto
    summary.addEventListener('click', () => {
        if (!details.open) {
            dropdown.style.visibility = 'hidden';
        }
    });

    details.addEventListener('toggle', () => {
        if (!details.open) return;

        dropdown.style.top = '';
        dropdown.style.bottom = '';
        dropdown.style.left = '';
        dropdown.style.right = '';

        const summaryRect = summary.getBoundingClientRect();
        const detailsRect = details.getBoundingClientRect();
        const dropdownRect = dropdown.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const isMobile = viewportWidth <= 768;

        const summaryOffsetLeft  = summaryRect.left  - detailsRect.left;
        const summaryOffsetRight = detailsRect.right - summaryRect.right;
        const summaryOffsetTop   = summaryRect.top   - detailsRect.top;

        if (isMobile) {
            dropdown.style.left = summaryOffsetLeft + 'px';
            dropdown.style.right = 'auto';

            if (summaryRect.bottom + dropdownRect.height > viewportHeight) {
                dropdown.style.bottom = (detailsRect.bottom - summaryRect.top) + 'px';
                dropdown.style.top = 'auto';
            } else {
                dropdown.style.top = (summaryRect.bottom - detailsRect.top) + 'px';
                dropdown.style.bottom = 'auto';
            }
        } else {
            if (summaryRect.right + dropdownRect.width > viewportWidth) {
                dropdown.style.right = summaryOffsetRight + 'px';
                dropdown.style.left = 'auto';
            } else {
                dropdown.style.left = (summaryRect.right - detailsRect.left) + 'px';
                dropdown.style.right = 'auto';
            }
            dropdown.style.top = summaryOffsetTop + 'px';
            dropdown.style.bottom = 'auto';
        }

        // Mostrar ya en su posición final, sin parpadeo
        dropdown.style.visibility = 'visible';
    });
    // Cerrar el dropdown al pulsar cualquier opción
dropdown.querySelectorAll('a, button').forEach(item => {
    item.addEventListener('click', () => {
        details.open = false;
    });
});

}

// ===============================================
// 4. FUNCIONES DE MODO TEST
// ===============================================
function activarModoTest() {
    document.body.classList.add('modo-test');
    const botonTest = document.getElementById('btn-cargar-datos-test');
    if (botonTest) botonTest.style.display = 'inline-block';
    document.getElementById('test-mode-banner')?.classList.add('visible');
    Swal.fire({ icon: 'success', title: '¡Modo TEST activado!', timer: 1200, showConfirmButton: false });
}

function desactivarModoTest() {
    document.body.classList.remove('modo-test');
    const botonTest = document.getElementById('btn-cargar-datos-test');
    if (botonTest) botonTest.style.display = 'none';
    document.getElementById('test-mode-banner')?.classList.remove('visible');
    Swal.fire({ icon: 'info', title: 'Modo TEST desactivado', timer: 1200, showConfirmButton: false });
}


function setupSecretTap() {
    let testTapCount = 0;
    let tapTimer = null;
    const logo = document.querySelector('.app-title');

    function handleTap(e) {
        if (e) e.preventDefault();
        testTapCount++;
        if (testTapCount >= 5) {
            if (document.body.classList.contains('modo-test')) {
                desactivarModoTest();
            } else {
                activarModoTest();
            }
            testTapCount = 0;
            if (tapTimer) clearTimeout(tapTimer);
            tapTimer = null;
            return;
        }
        if (tapTimer) clearTimeout(tapTimer);
        tapTimer = setTimeout(() => { testTapCount = 0; }, 2000);
    }

    if (logo) {
        logo.addEventListener('click', handleTap, { passive: false });
        logo.addEventListener('touchstart', handleTap, { passive: false });
        logo.addEventListener('touchend', e => e.preventDefault(), { passive: false });
    }
}


// ===============================================
// GESTIÓN DEL MODO OSCURO (FOOTER)
// ===============================================
function setupThemeToggle() {
    let savedTheme = null;
    try {
        savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    } catch (_) {
        /* Silenciar error en navegadores con storage deshabilitado (Modo Privado Safari, etc.) */
    }
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const currentTheme = savedTheme || (prefersDark ? 'dark' : 'light');
    
    // Aplicar tema inicial SIEMPRE con data-color-scheme
    document.documentElement.setAttribute('data-color-scheme', currentTheme);

    // Listener del header
    const headerBtn = getEl('theme-toggle-header');
    if (headerBtn) {
        headerBtn.addEventListener('click', () => {
            const current = document.documentElement.getAttribute('data-color-scheme') === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-color-scheme', current);
            try {
                localStorage.setItem(THEME_STORAGE_KEY, current);
            } catch (_) {
                /* Silenciar error en navegadores con storage deshabilitado */
            }
        });
    }
}

function setupAutoSave() {
    // Formato antiguo: guardaba 0 en los campos vacíos y se restauraba como "0"
    try { sessionStorage.removeItem(LEGACY_SESSION_STORAGE_KEY); } catch (_) { /* storage no disponible */ }

    const form = document.getElementById('clinicalForm');
    if (!form) return;
    // 'change' cubre checkbox, radios y selects en todos los navegadores
    ['input', 'change'].forEach(evt => {
        form.addEventListener(evt, guardarEstadoFormulario);
        form.addEventListener(evt, marcarResultadosObsoletos);
    });
}

function actualizarAvisoObsoleto() {
    ['aviso-obsoleto-resultados', 'aviso-obsoleto-informe'].forEach(id => {
        getEl(id)?.classList.toggle('hidden', !AppState.resultadosObsoletos);
    });
}

function marcarResultadosObsoletos() {
    if (!AppState.snapshot || AppState.resultadosObsoletos) return;
    AppState.resultadosObsoletos = true;
    actualizarAvisoObsoleto();
}

// Textos libres: pueden contener datos identificativos, por eso NUNCA se guardan en el autoguardado
const CAMPOS_TEXTO_LIBRE = ['sedimento_urinario', 'comentario_nutricional', 'serie_blanca', 'serie_plaquetaria', 'coagulacion'];

// Guarda en sessionStorage (solo esta pestaña; se borra al cerrarla) el texto crudo de los campos numéricos,
// fechas y sexo rellenos (con sus "<", ">" y comas) y el estado del monoreno. Los textos libres no se guardan.
function guardarEstadoFormulario() {
    const campos = {};
    camposParaContador.forEach(id => {
        if (CAMPOS_TEXTO_LIBRE.includes(id)) return;
        const valor = getEl(id)?.value;
        if (valor && valor.trim() !== '') campos[id] = valor;
    });

    const estado = {
        campos,
        monoreno: getEl('check_monoreno')?.checked ?? false,
        rinonUnico: document.querySelector('input[name="radio_rinon_unico"]:checked')?.value ?? 'izquierdo'
    };
    try {
        sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(estado));
    } catch (_) { /* storage lleno o deshabilitado: el autoguardado es opcional */ }
}

// Debe llamarse tras configureNumericValidation(): los inputs ya son de texto y aceptan comas y símbolos
function restaurarEstadoFormulario() {
    let estado = null;
    try {
        const guardado = sessionStorage.getItem(SESSION_STORAGE_KEY);
        if (!guardado) return;
        estado = JSON.parse(guardado);
    } catch (e) {
        console.error('Error al leer los datos de la sesión.', e);
        try { sessionStorage.removeItem(SESSION_STORAGE_KEY); } catch (_) { /* nada que limpiar */ }
        return;
    }
    if (!estado || typeof estado.campos !== 'object' || estado.campos === null) return;

    Object.entries(estado.campos).forEach(([id, valor]) => {
        if (CAMPOS_TEXTO_LIBRE.includes(id)) return; // Por si una versión anterior los guardó
        const el = getEl(id);
        if (el && typeof valor === 'string' && valor.trim() !== '') el.value = valor;
    });

    const checkMonoreno = getEl('check_monoreno');
    if (checkMonoreno && estado.monoreno === true) {
        checkMonoreno.checked = true;
        const radio = document.querySelector(`input[name="radio_rinon_unico"][value="${estado.rinonUnico === 'derecho' ? 'derecho' : 'izquierdo'}"]`);
        if (radio) radio.checked = true;
        toggleMonoreno(true);
    }

    calcularEdad(); // Recalcula la edad con las fechas restauradas
    guardarEstadoFormulario(); // Reescribe lo guardado sin textos libres de versiones anteriores
}


// ===============================================
// 5. FUNCIONES DE UI, FECHAS Y EVENTOS
// ===============================================
function rellenarFechaHoy() {
    const hoy = new Date();
    const dia = hoy.getDate().toString().padStart(2, '0');
    const mes = (hoy.getMonth() + 1).toString().padStart(2, '0');
    const año = hoy.getFullYear();
    getEl('fecha_analitica').value = `${dia}/${mes}/${año}`;
    calcularEdad();
}

const MENSAJES_EDAD = { incompleta: '', inexistente: 'Fecha inexistente', futura: 'Fecha futura', invalida: 'Fechas inválidas' };

function calcularEdad() {
    const res = calcularEdadDesdeFechas(getEl('fecha_nacimiento').value, getEl('fecha_analitica').value);

    if (!res.ok) {
        getEl('edad_calculada').value = MENSAJES_EDAD[res.motivo] ?? '';
        AppState.edadEnAños = AppState.edadEnMeses = AppState.edadTotalMeses = null;
        return;
    }

    getEl('edad_calculada').value = `${res.anios} años ${res.meses} meses`;
    AppState.edadEnAños     = res.anios;
    AppState.edadEnMeses    = res.meses;
    AppState.edadTotalMeses = res.totalMeses;
}

function configurarEventosFechas() {
    ['fecha_nacimiento', 'fecha_analitica'].forEach(id => {
        const input = getEl(id);
        if (input) {
            input.addEventListener('input', function(e) {
                let cursor = this.selectionStart;
                
                // Extraemos solo los números
                let numerico = this.value.replace(/[^0-9]/g, '').substring(0, 8);
                let nuevoTexto = '';
                
                // Construimos la fecha con las barras naturales
                for (let i = 0; i < numerico.length; i++) {
                    if (i === 2 || i === 4) {
                        nuevoTexto += '/';
                    }
                    nuevoTexto += numerico[i];
                }

                // Autocompletar barra al final SOLO si estamos escribiendo (no borrando)
                if (e.inputType && !e.inputType.includes('delete')) {
                    if (numerico.length === 2 || numerico.length === 4) {
                        nuevoTexto += '/';
                    }
                }
                
                this.value = nuevoTexto;
                
                // Ajustar el cursor inteligentemente para que no salte al final
                if (e.inputType && !e.inputType.includes('delete')) {
                    if (nuevoTexto.length === 3 || nuevoTexto.length === 6) {
                        if (cursor === 2 || cursor === 5) cursor++;
                    }
                }
                this.setSelectionRange(cursor, cursor);
                
                calcularEdad();
            });
        }
    });
}



function configureNumericValidation() {
    // Campos excluidos: fechas y ecografía tienen su propio manejo
    const NO_DECIMALES = ['fecha_nacimiento', 'fecha_analitica', 'rinon_izquierdo_mm', 'rinon_derecho_mm', 'sexo'];
    const camposDecimales = Object.values(TAB_FIELDS).flat()
        .filter(id => !NO_DECIMALES.includes(id));

    camposDecimales.forEach(fieldId => {
        const input = getEl(fieldId);
        if (input) {
            input.type = 'text';
            // Teclado decimal en los campos que nunca llevan "<" ni "-"; el resto necesita el teclado completo
            input.setAttribute('inputmode', CAMPOS_TECLADO_DECIMAL.includes(fieldId) ? 'decimal' : 'text');
            input.setAttribute('pattern', '[0-9.,\\-<>]*');
            input.addEventListener('input', function(e) {
                let value = e.target.value.replace(/\./g, ',');
                value = (fieldId === 'exceso_bases_mmol_l') ? value.replace(/[^0-9,\-<>]/g, '').replace(/(?!^)-/g, '') : value.replace(/[^0-9,<>]/g, '');

                const parts = value.split(',');
                if (parts.length > 2) value = parts[0] + ',' + parts.slice(1).join('');
                const maxDec = DECIMALES_MAXIMOS[fieldId] ?? 2;
                if (parts.length === 2 && parts[1].length > maxDec) value = parts[0] + ',' + parts[1].substring(0, maxDec);

                e.target.value = value;
            });
            input.addEventListener('blur', function(e) {
                let value = e.target.value;
                if (value) {
                    const numValue = parseFloat(value.replace(',', '.').replace(/[<>]/g, ''));
                    if (isNaN(numValue)) e.target.value = '';
                }
            });
        }
    });
}

function verifyFieldsExist() {
    if (location.hostname !== 'localhost') return;
    let missingFields = [];
    fieldIds.forEach(fieldId => { if (!getEl(fieldId)) missingFields.push(fieldId); });
    if (missingFields.length > 0) console.error('❌ Campos faltantes:', missingFields);
}

function setupTabNavigation() {
    document.querySelectorAll('.tab-button').forEach((btn, i, allBtns) => {
        btn.addEventListener('click', function() { 
            switchTab(this.getAttribute('data-tab'), this); 
        });

        // Evento para accesibilidad por teclado (Flechas) según WCAG
        btn.addEventListener('keydown', function(e) {
            let nextIndex = null;
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                nextIndex = (i + 1) % allBtns.length;
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                nextIndex = (i - 1 + allBtns.length) % allBtns.length;
            }
            if (nextIndex !== null) {
                e.preventDefault();
                allBtns[nextIndex].focus();
                allBtns[nextIndex].click();
            }
        });
    });
}

function switchTab(tabId, buttonElement) {
    document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
    
    // Apagamos todas las pestañas visualmente y para los lectores de pantalla
    document.querySelectorAll('.tab-button').forEach(btn => {
        btn.classList.remove('active');
        btn.setAttribute('aria-selected', 'false'); // NUEVO: Apagar ARIA
        btn.setAttribute('tabindex', '-1'); // NUEVO: Roving tabindex (inactivas)
    });
    
    const targetTab = getEl(tabId);
    if (targetTab) {
        targetTab.classList.add('active');
        targetTab.querySelectorAll('textarea').forEach(autoajustarTextarea); // Hidden: no se pudo medir antes
    }
    
    // Encendemos la pestaña clickeada visualmente y para los lectores de pantalla
    if (buttonElement) {
        buttonElement.classList.add('active');
        buttonElement.setAttribute('aria-selected', 'true'); // NUEVO: Encender ARIA
        buttonElement.setAttribute('tabindex', '0'); // NUEVO: Roving tabindex (activa)

        // Centra la pestaña activa si la barra tiene scroll horizontal (móvil/tablet)
        const contenedor = buttonElement.closest('.tabs');
        if (contenedor && contenedor.scrollWidth > contenedor.clientWidth) {
            const izquierda = buttonElement.offsetLeft - (contenedor.clientWidth - buttonElement.offsetWidth) / 2;
            contenedor.scrollTo({ left: Math.max(0, izquierda), behavior: 'smooth' });
        }
    }
}

// Ajusta la altura al contenido para que el texto libre se vea completo (máx. 240 px, luego scroll interno)
function autoajustarTextarea(el) {
    if (!el || el.offsetParent === null) return; // Oculto (pestaña inactiva): se ajustará al mostrarse
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight + 2, 240) + 'px';
}

function actualizarMarcadoresEnTiempoReal() {
    if (!AppState.primeraValidacion) return;

    // 1. Solo los datos esenciales se marcan como error si faltan; el resto de campos son opcionales
    fieldIds.forEach(campoId => {
        const campo = getEl(campoId);
        if (!campo) return;
        const falta = CAMPOS_ESENCIALES.includes(campoId) && !campo.disabled && (!campo.value || campo.value.trim() === '');
        campo.classList.toggle('campo-error', falta);
        if (falta) campo.setAttribute('aria-invalid', 'true'); else campo.removeAttribute('aria-invalid');
    });

    // 2. Colorear pestañas automáticamente si contienen algún campo con error en su interior
    document.querySelectorAll('.tab-content').forEach(tabContent => {
        const tieneError = tabContent.querySelectorAll('.campo-error').length > 0;
        const tabId = tabContent.id + '-tab';
        const tabButton = getEl(tabId);
        if (tabButton) {
            tabButton.classList.toggle('tab-error', tieneError);
        }
    });
}

function setupFormEvents() {
    camposParaContador.forEach(fieldId => {
        const input = getEl(fieldId);
        if (input) {
            input.addEventListener('input', (e) => { 
                updateFieldCounter(); 
                if (e.target.tagName === 'TEXTAREA') autoajustarTextarea(e.target);
                
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => {
                    actualizarMarcadoresEnTiempoReal();
                }, 300);
                
                if(e.target.value.trim() !== '') {
                    e.target.classList.add('campo-valido');
                    e.target.classList.remove('campo-error');
                } else {
                    e.target.classList.remove('campo-valido');
                }
            });
            input.addEventListener('change', () => { updateFieldCounter(); actualizarMarcadoresEnTiempoReal(); });
        }
    });
}

function setupButtons() {
    const calculateButton = getEl('calculateButton');
    if (calculateButton) calculateButton.addEventListener('click', () => { AppState.primeraValidacion = true; actualizarMarcadoresEnTiempoReal(); calculateResults(); });
    
    const copyClipboardButton = getEl('copyClipboardButton');
    if (copyClipboardButton) copyClipboardButton.addEventListener('click', () => copyToClipboard(AppState));

    const exportWordButton = getEl('exportWordButton');
    if (exportWordButton) exportWordButton.addEventListener('click', () => exportToWord(AppState, AppState.snapshot?.data ?? {}));
    
    const exportPDFButton = getEl('exportPDFButton');
    if (exportPDFButton) exportPDFButton.addEventListener('click', () => exportToPDF(AppState, AppState.snapshot?.data ?? {}));
    
    const printButton = getEl('printButton');
    if (printButton) printButton.addEventListener('click', () => printReport(AppState, AppState.snapshot?.data ?? {}));

    const btnHoy = getEl('btn-hoy');
    if (btnHoy) btnHoy.addEventListener('click', rellenarFechaHoy);
    
    const btnLimpiar = getEl('btn-limpiar');
    if (btnLimpiar) btnLimpiar.addEventListener('click', confirmarLimpiarFormulario);
    
    const btnTest = getEl('btn-cargar-datos-test');
    if (btnTest) btnTest.addEventListener('click', loadSampleData);

    const btnAcercaDe = getEl('btn-acerca-de');
    if (btnAcercaDe) {
        btnAcercaDe.addEventListener('click', () => {
            Swal.fire({
                title: '<strong>Acerca de NefroPed</strong>',
                icon: 'info',
                html: `
                    <p style="text-align:left; font-size:14px; line-height:1.7; color:var(--color-text-secondary)">
                        <strong style="color:var(--color-primary)">NefroPed</strong> nace de la necesidad clínica 
                        de agilizar y estandarizar los cálculos nefrológicos en la práctica pediátrica diaria, 
                        poniendo a disposición del profesional sanitario fórmulas validadas y valores de referencia 
                        actualizados en una herramienta accesible y segura.
                    </p>
                    <hr style="border-color:var(--color-border); margin:12px 0">
                    <p style="text-align:left; font-size:13px; line-height:1.8">
                        <i class="fas fa-stethoscope" style="color:var(--color-primary)"></i>
                        <strong> Idea y validación médica</strong><br>
                        Dra. Ana María Ortega Morales<br>
                        <span style="color:var(--color-text-secondary)">FEA Pediatría · Hospital Universitario San Cecilio (HUSC), Granada</span>
                    </p>
                    <p style="text-align:left; font-size:13px; line-height:1.8; margin-top:8px">
                        <i class="fas fa-code" style="color:var(--color-primary)"></i>
                        <strong> Desarrollo y arquitectura de software</strong><br>
                        Felipe Reyes
                    </p>
                    <hr style="border-color:var(--color-border); margin:12px 0">
                    <p style="text-align:center; font-size:11px; color:var(--color-text-secondary)">
                        v${APP_VERSION} · ${APP_YEAR} · Uso exclusivo para profesionales sanitarios
                    </p>
                `,
                confirmButtonText: 'Cerrar',
                confirmButtonColor: 'var(--color-primary)',
                showCloseButton: true,
            });
        });
    }
}

function confirmarLimpiarFormulario() {
    Swal.fire({
        icon: 'question', title: '¿Borrar todos los campos?', text: 'Se borrarán todos los datos introducidos y no se podrá deshacer.',
        showCancelButton: true, confirmButtonText: 'Sí, borrar todo', cancelButtonText: 'Cancelar',
        confirmButtonColor: '#dc3545', cancelButtonColor: '#6c757d', backdrop: true, allowOutsideClick: false
    }).then(result => { if (result.isConfirmed) clearFormSilent(); });
}

function clearFormSilent() {
    fieldIds.forEach(id => {
        const input = getEl(id);
        if (input) input.value = '';
    });

    ['sedimento_urinario', 'comentario_nutricional', 'serie_blanca', 'serie_plaquetaria', 'coagulacion', 'edad_calculada'].forEach(id => {
        const el = getEl(id);
        if (el) el.value = '';
    });
    
    limpiarColoresValidacion();
    calcularEdad(); // Con las fechas vacías, deja la edad en "desconocida"
    getEl('results')?.classList.remove('hidden');
    getEl('reportSection')?.classList.add('hidden');
    
    const resultsGrid = getEl('resultsGrid'); 
    if(resultsGrid) {
        resultsGrid.innerHTML = '';
        resultsGrid.classList.add('hidden'); 
    }
    
    const emptyState = getEl('empty-state-results');
    if(emptyState) emptyState.classList.remove('hidden'); 
    
    const reportContent = getEl('reportContent'); 
    if(reportContent) reportContent.textContent = '';
     
    AppState.calculatedResults = {}; 
    AppState.snapshot = null;
    AppState.resultadosObsoletos = false;
    actualizarAvisoObsoleto();
    AppState.primeraValidacion = false;
    AppState.reportPlainText = '';
    AppState.ecografiaReportText = '';
    
    document.querySelectorAll('.tab-error').forEach(tab => tab.classList.remove('tab-error'));
    
    updateFieldCounter();
    switchTab('datos-basicos', document.querySelector('[data-tab="datos-basicos"]'));
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
}

function loadSampleData() {
    // 1. Fechas dinámicas (Paciente siempre tiene 12 años exactos hoy)
    const hoy = new Date();
    const diaHoy = hoy.getDate().toString().padStart(2, '0');
    const mesHoy = (hoy.getMonth() + 1).toString().padStart(2, '0');
    const anioHoy = hoy.getFullYear();
    const anioNac = anioHoy - 12;

    const sampleData = {
        fecha_nacimiento: `${diaHoy}/${mesHoy}/${anioNac}`, 
        fecha_analitica: `${diaHoy}/${mesHoy}/${anioHoy}`, 
        peso_kg: 35.5, talla_cm: 140.0, sexo: 'M',
        urea_mg_dl: 28, creatinina_enz_mg_dl: 0.65, au_plasma_mg_dl: 4.2, na_plasma_meq_l: 138.5, k_plasma_meq_l: 4.1, cl_plasma_meq_l: 105.2, fosfatasa_alcalina_u_l: 180, ca_plasma_mg_dl: 9.8, p_plasma_mg_dl: 4.5, mg_plasma_mg_dl: 1.9, pth_pg_ml: 35.2, vitamina_d_ng_ml: 28.5, comentario_nutricional: "Paciente normopeso. Dieta equilibrada con buena tolerancia oral. Sin incidencias", cistatina_c_mg_l: 0.92,
        ph_plasma: 7.38, pco2_mmhg: 42.1, hco3_mmol_l: 22.8, exceso_bases_mmol_l: -1.2,
        densidad: 1018, ph_orina: 6.2, sedimento_urinario: "Hematíes 3-5/campo. Leucocitos aislados. Ausencia de cilindros.", au_orina_mg_dl: 45.8, na_orina_meq_l: 85.2, k_orina_meq_l: 55.1, cl_orina_meq_l: 98.5, osmolalidad_orina_mosm_kg: 320, ca_orina_mg_dl: 12.5, fosforo_orina_mg_dl: 18.2, magnesio_orina_mg_dl: 8.5, albumina_orina_mg_dl: 3.2, creatinina_orina_mg_dl: 68.5, proteinas_orina_mg_dl: 8.1, citrato_orina_mg_dl: 85.2, oxalato_orina_mg_dl: 15.8,
        au_24h_mg: 420, ca_24h_mg: 85, p_24h_mg: 520, mg_24h_mg: 65, albumina_24h_mg: 25, proteinas_24h_mg: 95, citrato_24h_mg: 485, oxalato_24h_mg: 28,
        hb_g_l: 125, ferritina_ng_ml: 45.8, ist_percent: 22.5,serie_blanca: 'Leucocitos 6.200/µL. Fórmula normal. Sin blastos ni atipias.',
        serie_plaquetaria: 'Plaquetas 285.000/µL. Morfología normal.',
        coagulacion: 'TP 12.1s (100%). TTPA 31.2s. Fibrinógeno 2.8 g/L.',
        rinon_izquierdo_mm: 98, rinon_derecho_mm: 95 
    };
    
    // Desmarcar monoreno al cargar los datos de test
    const checkMonoreno = getEl('check_monoreno');
    if (checkMonoreno) {
        checkMonoreno.checked = false;
        toggleMonoreno(false);
    }
    
    Object.keys(sampleData).forEach(key => {
        const input = getEl(key);
        if (input) { 
            input.value = sampleData[key]; 
            input.classList.add('campo-valido'); 
        }
    });
    
    getEl('fecha_nacimiento').dispatchEvent(new Event('input'));
    updateFieldCounter();
    actualizarMarcadoresEnTiempoReal();
    
    Swal.fire({
        icon: 'success', title: 'Datos cargados',
        text: 'Se han cargado datos ficticios de prueba para todas las fórmulas.',
        timer: 1500, showConfirmButton: false
    });
}

function validarTodosCampos() {
    let camposVacios = [];
    AppState.primeraValidacion = true; // Activa el chequeo "en directo"
    
    fieldIds.forEach(campoId => {
        const campo = getEl(campoId);
        // Solo se avisa de los datos esenciales; omitir campos bloqueados
        if (campo && CAMPOS_ESENCIALES.includes(campoId) && !campo.disabled && (!campo.value || campo.value.trim() === '')) { 
            camposVacios.push(campoId); 
        }
    });
    
    // Dispara el pintado rojo general (cajas y pestañas)
    actualizarMarcadoresEnTiempoReal();
    
    return camposVacios; // Devolvemos la lista para la alerta
}

function updateFieldCounter() {
    const filledCount = camposParaContador.filter(id => getEl(id)?.value.trim() !== '').length;
    const counter = getEl('fieldCount');
    if (counter) {
        counter.textContent = `${filledCount}/${camposParaContador.length}`;
        
        // Magia UX: Si hay 1 o más campos, quitamos la clase hidden. Si está en 0, la ponemos.
        if (filledCount > 0) {
            counter.classList.remove('hidden');
        } else {
            counter.classList.add('hidden');
        }
    }
}

// ===============================================
// 6. LÓGICA DE CÁLCULO Y EVALUACIÓN
// ===============================================

function getFormData() {
    const data = {};
    fieldIds.forEach(fieldId => {
        const input = getEl(fieldId);
        if (input) {
            let value = input.value;
            if (['fecha_nacimiento', 'fecha_analitica', 'sexo'].includes(fieldId)) { data[fieldId] = value; return; }
            if (value) value = value.replace(/,/g, '.').replace(/[<>]/g, ''); // ✅ Reemplaza comas por puntos y limpia los símbolos
            const numValue = parseFloat(value);
            data[fieldId] = isNaN(numValue) ? 0 : numValue;
        }
    });
    
    // Campos de texto libre y textareas (se añaden al paquete unificado de datos)
    data.serie_blanca           = getEl('serie_blanca')?.value.trim() ?? '';
    data.serie_plaquetaria      = getEl('serie_plaquetaria')?.value.trim() ?? '';
    data.coagulacion            = getEl('coagulacion')?.value.trim() ?? '';
    data.sedimento_urinario     = getEl('sedimento_urinario')?.value.trim() ?? '';
    data.comentario_nutricional = getEl('comentario_nutricional')?.value.trim() ?? '';
    
    return data;
}


function calculateResults() {
    // 1. Comprobación de seguridad: Si todo está vacío, no hacemos absolutamente nada.
    const camposLlenos = camposParaContador.filter(id => getEl(id)?.value.trim() !== '').length;
    const ecoIzq = getEl('rinon_izquierdo_mm')?.value.trim();
    const ecoDer = getEl('rinon_derecho_mm')?.value.trim();
    
    if (camposLlenos === 0 && !ecoIzq && !ecoDer) {
        // Coloreamos todo de rojo y lanzamos el aviso en lugar de abortar en silencio
        AppState.primeraValidacion = true;
        actualizarMarcadoresEnTiempoReal();
        Swal.fire({
            icon: 'error',
            title: 'Faltan datos',
            text: 'No se ha introducido ningún dato. Rellena al menos un parámetro clínico para poder calcular los resultados.',
            confirmButtonColor: '#ef4444'
        });
        return; // Fin de la función, la página no se altera
    }

    // 2. BLINDAJE DE FECHAS (la edad se recalcula siempre desde las fechas actuales)
    calcularEdad();
    const strNac  = getEl('fecha_nacimiento')?.value;
    const strAnal = getEl('fecha_analitica')?.value;
    const edadRes = calcularEdadDesdeFechas(strNac, strAnal);

    if (strNac && strAnal && !edadRes.ok) {
        const errores = {
            inexistente: ['Fecha inexistente', 'Has introducido una fecha que no existe en el calendario (revisa los días 31 y los años bisiestos).'],
            invalida:    ['Fechas incongruentes', 'La fecha de la analítica no puede ser anterior a la fecha de nacimiento.'],
            futura:      ['Fechas incongruentes', 'Las fechas no pueden ser posteriores a hoy.']
        };
        const [title, text] = errores[edadRes.motivo];
        Swal.fire({ icon: 'error', title, text, confirmButtonColor: '#ef4444' });
        return;
    }
    // 3. Si hay datos y las fechas tienen sentido lógico, validamos qué falta
    const camposVacios = validarTodosCampos();
    const sinEdad = !edadRes.ok;

    // NUEVO: Verificamos si hay símbolos < o >
    const camposConSimbolos = fieldIds.filter(id => {
        const el = getEl(id);
        return el && !el.disabled && el.value && (el.value.includes('<') || el.value.includes('>'));
    });

    // Si faltan datos, hay símbolos o falta la edad, lanzamos la alerta interactiva
    if (camposVacios.length > 0 || camposConSimbolos.length > 0 || sinEdad) {
        let htmlMsg = '';

        if (sinEdad) {
            htmlMsg += `<div style="background: #fef3c7; color: #854d0e; padding: 10px 14px; border-radius: 8px; margin-bottom: 15px; text-align: left; font-size: 14px;">
                <strong>Edad desconocida:</strong> falta la fecha de nacimiento o la de analítica. No se calculará ningún eGFR ni se evaluarán los rangos que dependen de la edad.
            </div>`;
        }

        if (camposVacios.includes('sexo')) {
            htmlMsg += `<div style="background: #fef3c7; color: #854d0e; padding: 10px 14px; border-radius: 8px; margin-bottom: 15px; text-align: left; font-size: 14px;">
                <strong>Sexo sin indicar:</strong> sin el sexo no se pueden calcular las fórmulas que dependen de él (CKiD U25 y EKFC con creatinina).
            </div>`;
        }
        
        if (camposVacios.length > 0) {
            let listaVaciosHTML = '<ul style="text-align: left; max-height: 120px; overflow-y: auto; margin-top: 10px; margin-bottom: 15px; font-size: 14px; color: var(--color-text-secondary); background: var(--color-bg-1); padding: 10px 15px 10px 35px; border-radius: 8px;">';
            camposVacios.forEach(id => {
                const label = document.querySelector(`label[for="${id}"]`);
                const nombreCampo = label ? label.textContent.split(' (')[0] : id;
                listaVaciosHTML += `<li style="margin-bottom: 5px;"><strong>${nombreCampo}</strong></li>`;
            });
            listaVaciosHTML += '</ul>';
            htmlMsg += `Faltan <strong>datos básicos</strong> que limitarán los cálculos:<br>${listaVaciosHTML}`;
        }

        if (camposConSimbolos.length > 0) {
            let listaSimbolosHTML = '<ul style="text-align: left; max-height: 120px; overflow-y: auto; margin-top: 10px; margin-bottom: 15px; font-size: 14px; color: #854d0e; background: #fef3c7; padding: 10px 15px 10px 35px; border-radius: 8px;">';
            camposConSimbolos.forEach(id => {
                const label = document.querySelector(`label[for="${id}"]`);
                const nombreCampo = label ? label.textContent.split(' (')[0] : id;
                const valor = getEl(id).value;
                let valEscaped = valor.replace(/</g, '&lt;').replace(/>/g, '&gt;');
                listaSimbolosHTML += `<li style="margin-bottom: 5px;"><strong>${nombreCampo}</strong>: ${valEscaped}</li>`;
            });
            listaSimbolosHTML += '</ul>';
            let marginStr = camposVacios.length > 0 ? 'margin-top: 20px;' : '';
            htmlMsg += `<div style="${marginStr}">Se han detectado <strong>valores con &lt; o &gt;</strong>. Los cálculos se realizarán extrayendo únicamente su valor numérico:<br>${listaSimbolosHTML}</div>`;
        }

        htmlMsg += '<div style="margin-top: 15px;">¿Desea continuar con los cálculos?</div>';

        Swal.fire({
            icon: 'warning',
            title: 'Aviso de datos',
            html: htmlMsg,
            showCancelButton: true,
            confirmButtonColor: '#0e7490', 
            cancelButtonColor: '#ef4444', 
            confirmButtonText: 'Sí, continuar',
            cancelButtonText: 'No, rellenar antes',
            reverseButtons: true 
        }).then((result) => {
            if (result.isConfirmed) {
                executeCalculations();
            }
        });
    } else {
        // Si no falta nada, calculamos directamente
        executeCalculations();
    }
}

// =========================================================
// EL MATEMÁTICO: Función "pura" con las nuevas fórmulas eFG integradas
// =========================================================

// =========================================================
// EL PINTOR (ORQUESTADOR): Interfaz de Usuario
// =========================================================
function restaurarBotonCalcular(calcButton) {
    AppState.calculando = false;
    calcButton.disabled = false;
    calcButton.classList.remove('loading');
    calcButton.innerHTML = 'Calcular Resultados <i class="fas fa-calculator" style="margin-left: 8px;"></i>';
}

// Si algo falla a medias no se deja un informe mezclado: se descarta el cálculo y se avisa
function fallarCalculo(error, calcButton) {
    console.error('Error en los cálculos:', error);
    AppState.calculatedResults = {};
    AppState.snapshot = null;
    AppState.resultadosObsoletos = false;
    actualizarAvisoObsoleto();
    getEl('reportSection')?.classList.add('hidden');
    restaurarBotonCalcular(calcButton);
    Swal.fire({ icon: 'error', title: 'Error', text: 'Se produjo un error al realizar los cálculos. Revisa los datos e inténtalo de nuevo.', confirmButtonColor: '#dc3545' });
}

function executeCalculations() {
    if (AppState.calculando) return; // Evita cálculos encadenados por doble clic
    calcularEdad(); // La edad parte siempre de las fechas del formulario en este instante
    const data = getFormData();
    AppState.valoresFueraRango = [];

    const calcButton = document.querySelector('.btn-calcular');
    
    AppState.calculando = true;
    calcButton.disabled = true;
    calcButton.classList.add('loading');
    calcButton.innerHTML = 'Calculando... <i class="fas fa-spinner fa-spin" style="margin-left: 8px;"></i>';

    try {
        const resultados = performMedicalCalculations(data);
        // Foto del cálculo: pantalla, informe y exportaciones salen de aquí, no del formulario en vivo
        AppState.calculatedResults = resultados;
        AppState.snapshot = {
            data,
            edadEnAños: AppState.edadEnAños,
            edadEnMeses: AppState.edadEnMeses,
            edadTotalMeses: AppState.edadTotalMeses,
            monoreno: getEl('check_monoreno')?.checked ?? false,
            rinonUnico: document.querySelector('input[name="radio_rinon_unico"]:checked')?.value === 'derecho' ? 'derecho' : 'izquierdo'
        };
        AppState.resultadosObsoletos = false;
        actualizarAvisoObsoleto();

        setTimeout(() => {
            try {
                displayResults();
            } catch (error) {
                return fallarCalculo(error, calcButton);
            }
            setTimeout(() => {
                try {
                    generateReport(AppState, data);
                    restaurarBotonCalcular(calcButton);
                } catch (error) {
                    fallarCalculo(error, calcButton);
                }
            }, 100);
        }, 800);

    } catch (error) {
        fallarCalculo(error, calcButton);
    }
}

function displayResults() {
    if (!AppState.calculatedResults || Object.keys(AppState.calculatedResults).length === 0 || !AppState.snapshot) return;
    const results = AppState.calculatedResults;
    const snap = AppState.snapshot;
    const edad = snap.edadEnAños;
    const edadMeses = snap.edadEnMeses;

 
    
    const resultsGrid = document.getElementById('resultsGrid');
    resultsGrid.innerHTML = '';
    resultsGrid.className = ''; 
    resultsGrid.classList.remove('hidden');
    
    const emptyState = document.getElementById('empty-state-results');
    if(emptyState) emptyState.classList.add('hidden');
 
    AppState.valoresFueraRango = []; 
    

   Object.entries(PARAMETROS).forEach(([key, param]) => {
    const valor = results[key];
    if (valor && valor !== 0) {
        const evaluacion = evaluarRango(key, valor, edad, edadMeses);
        if (!evaluacion.enRango) {
            const tipoFuera = evaluacion.tipo === 'alto' ? 'por encima de rango' : 'por debajo de rango';
            const labelConUnidad = param.unit && !param.label.includes(param.unit) ? ` (${param.unit})` : '';
            AppState.valoresFueraRango.push(
    `${param.label}${labelConUnidad}: ${valor.toFixed(2)}${param.unit || ''} ${tipoFuera} (VN ${evaluacion.rangoTexto})`);

        }
    }
});

    
    let htmlFinal = edad === null
        ? `<div class="aviso-sin-edad" role="alert" style="grid-column: 1 / -1; background: #fef3c7; color: #854d0e; border: 1px solid #f59e0b; padding: 10px 14px; border-radius: 8px; font-size: 14px;"><strong>Edad desconocida:</strong> sin fecha de nacimiento y de analítica válidas no se han calculado los eGFR ni se han evaluado los rangos dependientes de la edad.</div>`
        : "";

    const motivosEgfr = motivosEgfrNoCalculado(snap.data);
    if (motivosEgfr.length > 0) {
        htmlFinal += `<div class="aviso-calculo" style="grid-column: 1 / -1;"><strong>eGFR:</strong><ul style="margin: 4px 0 0; padding-left: 20px;">${motivosEgfr.map(m => `<li>${escapeHTML(m)}</li>`).join('')}</ul></div>`;
    }

    let totalResultados = 0;
    SECCIONES.forEach(cat => {
    let itemsHTML = '';
    cat.keys.forEach(key => {
        const valor = results[key];
        if (valor && valor !== 0) {
            const p = PARAMETROS[key];
            const labelConUnidad = p && p.unit && !p.label.includes(p.unit) ? ` (${p.unit})` : '';
            const label = p ? `${p.label}${labelConUnidad}` : key;

                let numValue = key === 'densidad' ? parseFloat(valor).toFixed(0) : (typeof valor === 'number' ? valor.toFixed(2) : '0.00');
                
                let colorStyle = 'color: var(--color-primary) !important; font-weight: bold;';
                let valorHTML = escapeHTML(numValue);
                let rangoHTML = '';
                if (key !== "superficiecorporal" && key !== "imc") {
                    const evaluacion = evaluarRango(key, valor, edad, edadMeses);
                    if (!evaluacion.enRango) {
                        colorStyle = 'color: var(--color-danger-text) !important; font-weight: bold;';
                        // El asterisco es solo visual; los lectores de pantalla reciben el texto equivalente
                        valorHTML = `<span aria-hidden="true">*</span>${valorHTML}<span class="sr-only"> (fuera de rango)</span>`;
                    }
                    if (evaluacion.rangoTexto) {
                        const direccion = evaluacion.enRango ? '' : `${evaluacion.tipo === 'alto' ? 'Alto' : 'Bajo'} · `;
                        rangoHTML = `<div class="result-range${evaluacion.enRango ? '' : ' fuera'}">${direccion}VN ${escapeHTML(evaluacion.rangoTexto)}</div>`;
                    }
                }
                totalResultados++;
                
                itemsHTML += `
                    <div class="result-item" id="resultado-${SECCIONES.indexOf(cat)}-${key}">
                        <div class="result-label">${label}</div>
                        <div class="result-value" style="${colorStyle}">${valorHTML}</div>
                        ${rangoHTML}
                    </div>`;
            }
        });

        if (itemsHTML !== "") {
            htmlFinal += `
                <div style="margin-top: 24px;">
                    <h4 style="margin-bottom: 12px; color: var(--color-primary); border-bottom: 2px solid var(--color-bg-1); padding-bottom: 6px; font-size: 15px; font-weight: 600; text-decoration: underline;">
                        ${cat.titulo}
                    </h4>
                    <div class="results-grid" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 16px;">
                        ${itemsHTML}
                    </div>
                </div>
            `;
        }
    });

    let tarjetaEcografia = generarResultadoEcografia(snap);
    if (tarjetaEcografia !== "") {
        htmlFinal += `
            <div style="margin-top: 24px;">
                <h4 style="margin-bottom: 12px; color: var(--color-primary); border-bottom: 2px solid var(--color-bg-1); padding-bottom: 6px; font-size: 15px; font-weight: 600; text-decoration: underline;">
                    Ecografía Renal
                </h4>
                <div class="results-grid" style="display: grid; grid-template-columns: 1fr; gap: 16px;">
                    ${tarjetaEcografia}
                </div>
            </div>
        `;
    }

    resultsGrid.innerHTML = DOMPurify.sanitize(htmlFinal);
    getEl('results').classList.remove('hidden');

    // Resumen para lectores de pantalla (en vez de releer toda la rejilla de resultados)
    const estado = getEl('estado-calculo');
    if (estado) {
        estado.textContent = '';
        setTimeout(() => { estado.textContent = `Cálculo completado: ${totalResultados} resultados, ${AppState.valoresFueraRango.length} fuera de rango.`; }, 100);
    }
}

// ===============================================
// 8. LÓGICA DE INSTALACIÓN PWA (Android, PC y Apple)
// ===============================================
let deferredPrompt;

const isIOS = () => {
    return [
      'iPad Simulator', 'iPhone Simulator', 'iPod Simulator', 'iPad', 'iPhone', 'iPod'
    ].includes(navigator.platform)
    || (navigator.userAgent.includes("Mac") && "ontouchend" in document);
};

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    const installBtn = getEl('btn-install-pwa');
    if (installBtn && !isIOS()) {
        installBtn.classList.remove('hidden');
    }
});

document.addEventListener('DOMContentLoaded', () => {
    const installBtn = getEl('btn-install-pwa');
    if (!installBtn) return;

    if (isIOS()) {
        // Detectar si el iPhone ya lo está ejecutando como App (Standalone)
        const isStandalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
        
        // Si NO estamos dentro de la app instalada, mostramos el botón
        if (!isStandalone) {
            installBtn.classList.remove('hidden');
        }
    }

    installBtn.addEventListener('click', async () => {
        if (isIOS()) {
            Swal.fire({
                title: 'Instalar en iPhone',
                html: '<div style="font-size: 15px; text-align: left; line-height: 1.6;">Para añadir esta calculadora a tu móvil:<br><br><b>1.</b> Toca el botón <b>Compartir</b> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0891b2" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: text-bottom; margin: 0 2px;"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path><polyline points="16 6 12 2 8 6"></polyline><line x1="12" y1="2" x2="12" y2="15"></line></svg> en la barra inferior de Safari.<br><b>2.</b> Selecciona <b>"Añadir a la pantalla de inicio"</b> <i class="fas fa-plus-square" style="font-size: 18px; color: #0891b2; vertical-align: text-bottom; margin: 0 2px;"></i>.</div>',                confirmButtonColor: '#0e7490',
                background: document.documentElement.getAttribute('data-color-scheme') === 'dark' ? '#1e293b' : '#fff',
                color: document.documentElement.getAttribute('data-color-scheme') === 'dark' ? '#f1f5f9' : '#0f172a'
            });
        } else if (deferredPrompt) {
            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            deferredPrompt = null;
            if (outcome === 'accepted') {
                installBtn.classList.add('hidden');
            }
        }
    });
});

window.addEventListener('appinstalled', () => {
    const installBtn = getEl('btn-install-pwa');
    if (installBtn) installBtn.classList.add('hidden');
});
// ===============================================
// 9. TRUCO NINJA BLINDADO: UNIDADES UX NATIVA
// ===============================================
function inyectarUnidadesEnInputs() {
    document.querySelectorAll('.form-label').forEach(label => {
        label.style.userSelect = 'none';
        label.style.cursor = 'default';

        for (let i = 0; i < label.childNodes.length; i++) {
            const node = label.childNodes[i];
            if (node.nodeType === 3) {
                const match = node.nodeValue.match(/\((.+?)\)\s*$/);
                if (match) {
                    const unidad = match[1].trim();
                    const inputId = label.getAttribute('for');
                    if (!inputId || inputId === 'edad_calculada') continue;

                    const input = document.getElementById(inputId);
                    if (!input) continue;

                    // ✅ Usamos clase CSS en vez de style.*
                    const wrapper = document.createElement('div');
                    wrapper.className = 'input-unit-wrapper';
                    if (unidad.length > 9) wrapper.classList.add('unit-long');

                    wrapper.addEventListener('click', () => input.focus());
                    input.parentNode.insertBefore(wrapper, input);
                    wrapper.appendChild(input);

                    // ✅ Quitamos todos los style.* del input
                    input.style.width = '';
                    input.style.flex = '';
                    input.style.paddingRight = '';
                    input.style.boxSizing = '';

                    // ✅ El span de unidad también usa clase CSS
                    const unitSpan = document.createElement('span');
                    unitSpan.className = 'unit-label';
                    unitSpan.textContent = unidad;
                    wrapper.appendChild(unitSpan);
                    break;
                }
            }
        }
    });
}

// ==========================================
// FUNCIÓN AUXILIAR: LIMPIEZA DE COLORES
// ==========================================
function limpiarColoresValidacion() {
    document.querySelectorAll('.form-control').forEach(input => {
        input.classList.remove('campo-valido', 'campo-error');
    });

}
// ==========================================
// CONTROL DE UI: ECOGRAFÍA Y MONORENO
// ==========================================
function toggleMonoreno(isMonoreno) {
    const opcionesDiv = getEl('opciones_monoreno');
    
    if (isMonoreno) {
        opcionesDiv.style.display = 'flex';
        const seleccionado = document.querySelector('input[name="radio_rinon_unico"]:checked').value;
        seleccionarRinonUnico(seleccionado);
    } else {
        opcionesDiv.style.display = 'none';
        reactivarCaja('rinon_izquierdo_mm');
        reactivarCaja('rinon_derecho_mm');
    }
}

function seleccionarRinonUnico(lateralidadPresente) {
    if (lateralidadPresente === 'izquierdo') {
        reactivarCaja('rinon_izquierdo_mm');
        bloquearCaja('rinon_derecho_mm');
    } else {
        reactivarCaja('rinon_derecho_mm');
        bloquearCaja('rinon_izquierdo_mm');
    }
}

function bloquearCaja(id) {
    const input = getEl(id);
    if (!input) return;
    input.value = ''; // Limpiamos el valor para que no contamine
    input.disabled = true;
    
    // Quitamos los estilos manuales antiguos por si se habían quedado
    input.style.opacity = ''; 
    input.style.cursor = '';
    
    // Le aplicamos el diseño oficial de "Edad calculada"
    input.classList.add('input-bloqueado');
    input.classList.remove('campo-valido', 'campo-error'); 
    
    updateFieldCounter(); // Actualizamos contador
}

function reactivarCaja(id) {
    const input = getEl(id);
    if (!input) return;
    input.disabled = false;
    input.classList.remove('input-bloqueado'); // Le quitamos el diseño de bloqueo
}// ==========================================
// MOTOR MATEMÁTICO: ECOGRAFÍA RENAL (OBRYCKI & KRILL)
// ==========================================

function generarResultadoEcografia(snap) {
    // Todo sale de la foto del cálculo; en getFormData() un campo vacío vale 0, aquí se trata como ausente
    const medida = v => (v > 0 ? v : NaN);
    let isMonoreno = snap.monoreno;
    let valIzq = medida(snap.data.rinon_izquierdo_mm);
    let valDer = medida(snap.data.rinon_derecho_mm);
    let talla = medida(snap.data.talla_cm);
    
    AppState.ecografiaReportText = ""; 

    if (isNaN(valIzq) && isNaN(valDer)) return "";

    let htmlOut = `<div class="result-item" style="grid-column: 1 / -1;">
        <span class="result-label"><i class="fas fa-wave-square"></i> Longitud renal ecográfica</span>
        <span class="result-value" style="font-size: 15px; font-weight: 500; line-height: 1.5; display: block; margin-top: 8px;">`;

    if (isMonoreno) {
        let rinonUnicoTipo = snap.rinonUnico;
        let medido = (rinonUnicoTipo === 'izquierdo') ? valIzq : valDer;
        let edadDec = snap.edadEnAños; // Krill se aplica con la edad en años enteros
        
        if (!isNaN(medido) && typeof edadDec === 'number') {
            let mediaEsperadaMm = Math.round(((0.4 * edadDec) + 7) * 10);
            
            let comparador = "igual a";
            if (medido > mediaEsperadaMm) comparador = "por encima de";
            if (medido < mediaEsperadaMm) comparador = "por debajo de";

            const detalle = `${comparador} la media esperada para la edad (${mediaEsperadaMm}mm) de hipertrofia compensadora, fórmula Krill`;
            let txtPantalla = `Riñón ${rinonUnicoTipo} ${medido}mm, ${detalle}.`;
            let txtInforme = `-Longitud renal ecográfica: Riñón ${rinonUnicoTipo} ${medido}mm, ${detalle}.`;
            
            htmlOut += `<div style="color: var(--color-primary); font-weight: bold;">${txtPantalla}</div>`;
            AppState.ecografiaReportText = txtInforme; 
        } else {
            htmlOut += `<span style="color: var(--color-text-secondary); font-size: 13px;">Introduzca la fecha de nacimiento y la medida del riñón para calcular.</span>`;
        }
    } else {
        if (isNaN(talla)) {
            const aviso = 'No se ha rellenado la talla: no se pueden calcular los percentiles de longitud renal.';
            htmlOut += `<div class="aviso-calculo" role="alert"><strong>Talla sin rellenar:</strong> ${aviso}</div>`;
            const medidas = [['izquierdo', valIzq], ['derecho', valDer]].filter(([, v]) => !isNaN(v)).map(([lado, v]) => `Riñón ${lado} ${v}mm`);
            AppState.ecografiaReportText = `-Longitud renal ecográfica: ${medidas.join('; ')} (sin percentil: no se ha rellenado la talla)`;
        } else {
            let param = bandaObrycki(talla);
            let lineasReporte = [];
            
            let calcularP = (val, ladoTexto) => {
                if (isNaN(val)) return "";
                if (!param) {
                    lineasReporte.push(`Riñón ${ladoTexto} ${val}mm (talla fuera de rango)`);
                    return `<div style="color: var(--color-error); font-weight: bold;">Riñón ${ladoTexto} ${val}mm: Talla fuera de rango</div>`;
                }
                
                let z = (Math.pow((val / param.M), param.L) - 1) / (param.L * param.S);
                // Percentil sin redondear (la alerta se decide con 3 decimales; el texto lo da formatearPercentil)
                let p = Math.round(zScoreToPercentile(z) * 1000) / 1000;
                
                let isWarning = (p < 3 || p > 97);
                let colorStyle = isWarning ? `color: var(--color-danger-text); font-weight: bold;` : `color: var(--color-primary); font-weight: bold;`;
                let warningIcon = isWarning ? ` <i class="fas fa-exclamation-triangle" style="font-size:12px;" aria-hidden="true"></i><span class="sr-only"> (fuera de rango)</span>` : ``;
                
                let textoPlano = `Riñón ${ladoTexto} ${val}mm (P${formatearPercentil(p)})`;
                lineasReporte.push(textoPlano);

                return `<div style="${colorStyle}">${textoPlano}${warningIcon}</div>`;
            };

            htmlOut += calcularP(valIzq, "izquierdo");
            htmlOut += calcularP(valDer, "derecho");
            
            AppState.ecografiaReportText = `-Longitud renal ecográfica: ${lineasReporte.join("; ")}`; 
        }
    }

    htmlOut += `</span></div>`;
    return htmlOut;

}
