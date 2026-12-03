// Mini arnés de pruebas sin dependencias: se ejecuta directamente en el navegador.
export const resultados = [];

export function test(nombre, fn) {
    try {
        fn();
        resultados.push({ nombre, ok: true });
    } catch (e) {
        resultados.push({ nombre, ok: false, error: e.message });
    }
}

const fmt = v => JSON.stringify(v);

export const assert = {
    ok(condicion, mensaje = 'La condición es falsa') {
        if (!condicion) throw new Error(mensaje);
    },
    equal(obtenido, esperado, mensaje = '') {
        if (obtenido !== esperado) throw new Error(`${mensaje} esperado ${fmt(esperado)}, obtenido ${fmt(obtenido)}`.trim());
    },
    close(obtenido, esperado, tolerancia = 0.01, mensaje = '') {
        if (!(Math.abs(obtenido - esperado) <= tolerancia)) {
            throw new Error(`${mensaje} esperado ${esperado} ±${tolerancia}, obtenido ${obtenido}`.trim());
        }
    },
    deepEqual(obtenido, esperado, mensaje = '') {
        if (fmt(obtenido) !== fmt(esperado)) throw new Error(`${mensaje} esperado ${fmt(esperado)}, obtenido ${fmt(obtenido)}`.trim());
    }
};

export function render(contenedor) {
    const fallos = resultados.filter(r => !r.ok);
    const resumen = document.createElement('h2');
    resumen.id = 'resumen';
    resumen.textContent = fallos.length === 0
        ? `✅ ${resultados.length} pruebas correctas`
        : `❌ ${fallos.length} de ${resultados.length} pruebas fallan`;
    contenedor.appendChild(resumen);

    const lista = document.createElement('ul');
    resultados.forEach(r => {
        const li = document.createElement('li');
        li.className = r.ok ? 'ok' : 'fallo';
        li.textContent = `${r.ok ? '✔' : '✘'} ${r.nombre}${r.ok ? '' : ` — ${r.error}`}`;
        lista.appendChild(li);
    });
    contenedor.appendChild(lista);
    document.title = `${fallos.length === 0 ? 'OK' : 'FALLO'} · Pruebas NefroPed`;
}
