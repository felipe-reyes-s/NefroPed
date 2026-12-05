import { test, assert } from './harness.js';
import {
    parseFecha, calcularEdadDesdeFechas, performMedicalCalculations,
    evaluarRango, motivosEgfrNoCalculado, obryckiLMS, bandaObrycki, zScoreToPercentile, formatearPercentil,
    evaluarGradoG, evaluarGradoA, evaluarERC_Lactante, LIMITES_ERC_MENOR_2A
} from '../math-engine.js';

const HOY = new Date(2030, 0, 1); // Fecha fija para que las pruebas no dependan del día en que se ejecuten

const EGFR_KEYS = ['schwartz_neo', 'schwartz_lact', 'schwartz_bedside', 'ckid_u25_cr', 'ckid_u25_cistc', 'ckid_u25_combinado', 'ekfc_cr', 'ekfc_cistc'];
const base = { peso_kg: 35, talla_cm: 140, sexo: 'M', creatinina_enz_mg_dl: 0.65, cistatina_c_mg_l: 0.9 };
const calc = (extra) => performMedicalCalculations({ ...base, ...extra });

// ── parseFecha ────────────────────────────────────────────────────────────────
test('parseFecha: fechas válidas, incluido 29/02 en bisiesto', () => {
    assert.equal(parseFecha('29/02/2020').getDate(), 29);
    assert.equal(parseFecha('01/01/2000').getFullYear(), 2000);
});
test('parseFecha: rechaza fechas inexistentes o mal formadas', () => {
    ['29/02/2021', '31/04/2020', '01/01/1899', '15-05-2020', '', null, '1/2'].forEach(f => assert.equal(parseFecha(f), null, `"${f}"`));
});

// ── calcularEdadDesdeFechas ───────────────────────────────────────────────────
test('edad: faltan fechas → incompleta', () => {
    assert.equal(calcularEdadDesdeFechas('', '', HOY).motivo, 'incompleta');
    assert.equal(calcularEdadDesdeFechas('01/03/2020', '', HOY).motivo, 'incompleta');
});
test('edad: motivos de error (inexistente, inválida, futura)', () => {
    assert.equal(calcularEdadDesdeFechas('31/02/2020', '01/03/2020', HOY).motivo, 'inexistente');
    assert.equal(calcularEdadDesdeFechas('02/03/2020', '01/03/2020', HOY).motivo, 'invalida');
    assert.equal(calcularEdadDesdeFechas('01/03/2020', '02/01/2031', HOY).motivo, 'futura');
});
test('edad: nacimiento y analítica el mismo día es válido (0 días)', () => {
    const e = calcularEdadDesdeFechas('01/03/2020', '01/03/2020', HOY);
    assert.deepEqual([e.ok, e.anios, e.meses, e.dias], [true, 0, 0, 0]);
});
test('edad: 28 y 29 días de vida (frontera neonato/lactante, cruzando cambio de hora)', () => {
    assert.equal(calcularEdadDesdeFechas('01/03/2020', '29/03/2020', HOY).dias, 28);
    assert.equal(calcularEdadDesdeFechas('01/03/2020', '30/03/2020', HOY).dias, 29);
});
test('edad: 365 días en año bisiesto sigue siendo 0 años 11 meses', () => {
    const e = calcularEdadDesdeFechas('31/12/2023', '30/12/2024', HOY);
    assert.deepEqual([e.anios, e.meses, e.dias], [0, 11, 365]);
});
test('edad: nacido un 29/02 y analítica 28/02 del año siguiente', () => {
    const e = calcularEdadDesdeFechas('29/02/2020', '28/02/2021', HOY);
    assert.deepEqual([e.anios, e.meses], [0, 11]);
});
test('edad: cumpleaños exacto y día anterior', () => {
    const cumple = calcularEdadDesdeFechas('15/05/2012', '15/05/2024', HOY);
    assert.deepEqual([cumple.anios, cumple.meses, cumple.dias], [12, 0, 4383]);
    const antes = calcularEdadDesdeFechas('15/05/2012', '14/05/2024', HOY);
    assert.deepEqual([antes.anios, antes.meses], [11, 11]);
});

// ── performMedicalCalculations: eGFR y selección de fórmula por edad ──────────
test('eGFR: sin fechas no se calcula ningún eGFR (aunque haya creatinina y talla)', () => {
    const r = calc({});
    EGFR_KEYS.forEach(k => assert.equal(r[k], 0, k));
});
test('eGFR: neonato (19 días) → Schwartz neonatal 0,31·talla/Cr', () => {
    const r = calc({ talla_cm: 50, fecha_nacimiento: '01/03/2020', fecha_analitica: '20/03/2020' });
    assert.close(r.schwartz_neo, 0.31 * 50 / 0.65, 0.001);
    assert.equal(r.schwartz_lact, 0);
    assert.equal(r.schwartz_bedside, 0);
});
test('eGFR: lactante (29 días) → Schwartz lactante 0,34·talla/Cr y no el neonatal', () => {
    const r = calc({ talla_cm: 55, fecha_nacimiento: '01/03/2020', fecha_analitica: '30/03/2020' });
    assert.close(r.schwartz_lact, 0.34 * 55 / 0.65, 0.001);
    assert.equal(r.schwartz_neo, 0);
});
test('eGFR: 12 años varón → Schwartz Bedside 0,413·talla/Cr y CKiD U25 Cr (K=39)', () => {
    const r = calc({ fecha_nacimiento: '15/05/2012', fecha_analitica: '15/05/2024' });
    assert.close(r.schwartz_bedside, 0.413 * 140 / 0.65, 0.001);
    assert.close(r.ckid_u25_cr, 39.0 * 1.4 / 0.65, 0.001);
});
test('eGFR: Schwartz Bedside solo hasta los 16 años', () => {
    const r = calc({ fecha_nacimiento: '15/05/2007', fecha_analitica: '15/05/2024' });
    assert.equal(r.schwartz_bedside, 0);
    assert.ok(r.ckid_u25_cr > 0);
});
test('eGFR: mayores de 25 años no tienen ninguna fórmula', () => {
    const r = calc({ fecha_nacimiento: '01/01/1990', fecha_analitica: '01/01/2024' });
    EGFR_KEYS.forEach(k => assert.equal(r[k], 0, k));
});

// ── performMedicalCalculations: resto de fórmulas ─────────────────────────────
const orina = { creatinina_orina_mg_dl: 68.5, na_orina_meq_l: 85.2, k_orina_meq_l: 55.1, na_plasma_meq_l: 138.5, ca_orina_mg_dl: 12.5,
    albumina_orina_mg_dl: 3.2, proteinas_orina_mg_dl: 8.1, fosforo_orina_mg_dl: 18.2, p_plasma_mg_dl: 4.5 };
test('superficie corporal (Mosteller) e IMC', () => {
    const r = calc({});
    assert.close(r.superficiecorporal, Math.sqrt(35 * 140 / 3600), 0.0001);
    assert.close(r.imc, 35 / 1.4 ** 2, 0.0001);
});
test('excreción fraccional de Na, cocientes y Na/K', () => {
    const r = calc(orina);
    assert.close(r.efna, (85.2 * 0.65) / (138.5 * 68.5) * 100, 0.0001);
    assert.close(r.cacr, 12.5 / 68.5, 0.0001);
    assert.close(r.albcr, 3.2 / 68.5 * 1000, 0.001);
    assert.close(r.nak, 85.2 / 55.1, 0.0001);
    assert.close(r.proteinuriaestimada, 8.1 / 68.5 * 1000 * 0.63, 0.001);
});
test('RTP = 100 − (UP·PCr)/(PP·UCr)·100', () => {
    assert.close(calc(orina).rtp, 100 - (18.2 * 0.65) / (4.5 * 68.5) * 100, 0.0001);
});
test('orina de 24 h: por 1,73 m² (uricosuria) y por kg (calciuria)', () => {
    const r = calc({ au_24h_mg: 420, ca_24h_mg: 85 });
    assert.close(r.uricosuria, 420 / Math.sqrt(35 * 140 / 3600) * 1.73, 0.001);
    assert.close(r.calciuria, 85 / 35, 0.0001);
});
test('sin creatinina en orina no hay divisiones por cero: todo es finito', () => {
    const r = calc({ ca_orina_mg_dl: 12.5, na_orina_meq_l: 85, na_plasma_meq_l: 138, creatinina_orina_mg_dl: 0 });
    Object.entries(r).forEach(([k, v]) => assert.ok(Number.isFinite(v), `${k} = ${v}`));
    assert.equal(r.cacr, 0);
    assert.equal(r.efna, 0);
});
test('formulario completamente vacío: sin NaN ni Infinity', () => {
    const r = performMedicalCalculations({});
    Object.entries(r).forEach(([k, v]) => assert.ok(Number.isFinite(v), `${k} = ${v}`));
});

// ── evaluarRango ──────────────────────────────────────────────────────────────
test('rango: un valor 0 (no medido) no se evalúa', () => {
    assert.equal(evaluarRango('efna', 0, 5, 0).enRango, true);
});
test('rango: parámetros que dependen de la edad no se evalúan sin edad', () => {
    assert.equal(evaluarRango('cacr', 0.9, null, null).sinEdad, true);
    assert.equal(evaluarRango('cacr', 0.9, 0, 3).enRango, false);
});
test('rango: parámetros independientes de la edad sí se evalúan sin edad', () => {
    assert.equal(evaluarRango('nak', 3, null, null).enRango, false);
});
test('rango: EF Na 0,42–0,84 (límites incluidos)', () => {
    assert.equal(evaluarRango('efna', 0.42, 5, 0).enRango, true);
    assert.equal(evaluarRango('efna', 0.84, 5, 0).enRango, true);
    assert.equal(evaluarRango('efna', 0.41, 5, 0).tipo, 'bajo');
    assert.equal(evaluarRango('efna', 0.85, 5, 0).tipo, 'alto');
});
test('rango: Na/K <2,5 (2,5 ya es alto)', () => {
    assert.equal(evaluarRango('nak', 2.4, 5, 0).enRango, true);
    assert.equal(evaluarRango('nak', 2.5, 5, 0).tipo, 'alto');
});
test('rango: eGFR >90 en mayores (90 normal, 89 bajo)', () => {
    assert.equal(evaluarRango('schwartz_bedside', 90, 12, 0).enRango, true);
    assert.equal(evaluarRango('schwartz_bedside', 89, 12, 0).tipo, 'bajo');
});
test('rango: eGFR de lactante depende de los meses (3 meses → mínimo 45)', () => {
    assert.equal(evaluarRango('schwartz_lact', 45, 0, 3).enRango, true);
    assert.equal(evaluarRango('schwartz_lact', 44, 0, 3).tipo, 'bajo');
});

// ── motivosEgfrNoCalculado ────────────────────────────────────────────────────
const f12 = { fecha_nacimiento: '15/05/2012', fecha_analitica: '15/05/2024' };
test('motivos eGFR: sin edad no se añade nada (se avisa aparte)', () => {
    assert.deepEqual(motivosEgfrNoCalculado({ ...base }), []);
});
test('motivos eGFR: sin creatinina ni cistatina', () => {
    const m = motivosEgfrNoCalculado({ ...f12, talla_cm: 140 });
    assert.equal(m.length, 1);
    assert.ok(m[0].includes('creatinina ni cistatina'));
});
test('motivos eGFR: creatinina sin talla', () => {
    assert.ok(motivosEgfrNoCalculado({ ...f12, creatinina_enz_mg_dl: 0.6 }).some(t => t.includes('Falta la talla')));
});
test('motivos eGFR: menor de 2 años (EKFC) y mayor de 25 años', () => {
    const m1 = motivosEgfrNoCalculado({ ...base, fecha_nacimiento: '01/01/2023', fecha_analitica: '01/01/2024' });
    assert.ok(m1.some(t => t.includes('EKFC')));
    const m2 = motivosEgfrNoCalculado({ ...base, fecha_nacimiento: '01/01/1990', fecha_analitica: '01/01/2024' });
    assert.ok(m2[0].includes('25 años'));
});
test('motivos eGFR: datos completos de 12 años → sin avisos', () => {
    assert.deepEqual(motivosEgfrNoCalculado({ ...base, ...f12 }), []);
});

// ── Ecografía: percentiles y tabla LMS de Obrycki ─────────────────────────────
test('percentil: valores conocidos de la curva normal (sin redondear)', () => {
    assert.equal(zScoreToPercentile(0), 50);
    assert.close(zScoreToPercentile(1), 84.134, 0.01);
    assert.close(zScoreToPercentile(-1), 15.866, 0.01);
    assert.close(zScoreToPercentile(1.8808), 97, 0.01);
    assert.close(zScoreToPercentile(-1.8808), 3, 0.01);
});
test('percentil: P2,6 sigue siendo <3 (no se redondea a 3 antes de decidir la alerta)', () => {
    const p = zScoreToPercentile(-1.9431); // percentil ≈ 2,6
    assert.ok(p < 3 && p > 2.5, `p=${p}`);
});
test('formatearPercentil: extremos, zonas de alerta con decimal y resto entero', () => {
    assert.equal(formatearPercentil(0.4), '<1');
    assert.equal(formatearPercentil(99.5), '>99');
    assert.equal(formatearPercentil(2.6), '2.6');
    assert.equal(formatearPercentil(97.4), '97.4');
    assert.equal(formatearPercentil(81.3), '81');
    assert.equal(formatearPercentil(3), '3');
});
test('Obrycki: tabla ordenada y cubre de 0 a 300 cm', () => {
    assert.equal(obryckiLMS[0].min, 0);
    assert.equal(obryckiLMS[obryckiLMS.length - 1].max, 300);
    obryckiLMS.forEach((b, i) => {
        assert.ok(b.min <= b.max, `banda ${i}`);
        if (i > 0) assert.ok(b.min > obryckiLMS[i - 1].min, `orden en banda ${i}`);
    });
});
test('Obrycki: talla 140 cm → M = 92,1 mm', () => {
    assert.equal(bandaObrycki(140).M, 92.1);
});
test('Obrycki: sin huecos entre bandas (54,95 cm pertenece a la banda 0-54,9)', () => {
    assert.equal(bandaObrycki(54.95).M, 50.4);
    assert.equal(bandaObrycki(55).M, 52.9);
    assert.equal(bandaObrycki(199.99).M, 118.5); // banda 195-199.9
    assert.equal(bandaObrycki(300).M, 122.0);
});
test('Obrycki: talla 0, negativa o mayor de 300 cm → sin banda (no se calcula)', () => {
    assert.equal(bandaObrycki(0), undefined);
    assert.equal(bandaObrycki(-5), undefined);
    assert.equal(bandaObrycki(301), undefined);
});

// ── Decisiones clínicas (Dra. Ortega, 2026-12-05) ─────────────────────────────
test('sexo: sin sexo no se calcula CKiD U25 ni EKFC con creatinina (no se asume ninguno)', () => {
    const r = calc({ sexo: '', fecha_nacimiento: '15/05/2012', fecha_analitica: '15/05/2024' });
    ['ckid_u25_cr', 'ckid_u25_cistc', 'ckid_u25_combinado', 'ekfc_cr'].forEach(k => assert.equal(r[k], 0, k));
    assert.ok(r.schwartz_bedside > 0, 'Schwartz no depende del sexo');
    assert.ok(r.ekfc_cistc > 0, 'EKFC cistatina C no depende del sexo');
});
test('sexo: con sexo F se usan las constantes femeninas de CKiD (K=36,1 a los 12 años)', () => {
    const r = calc({ sexo: 'F', fecha_nacimiento: '15/05/2012', fecha_analitica: '15/05/2024' });
    assert.close(r.ckid_u25_cr, 36.1 * 1.4 / 0.65, 0.001);
});
test('motivos eGFR: sin sexo se avisa de CKiD y EKFC', () => {
    const m = motivosEgfrNoCalculado({ ...base, sexo: '', fecha_nacimiento: '15/05/2012', fecha_analitica: '15/05/2024' });
    assert.ok(m.some(t => t.includes('sexo') && t.includes('CKiD') && t.includes('EKFC')));
});
test('CKiD U25 no se extrapola a menores de 1 año (solo Schwartz lactante)', () => {
    const r = calc({ talla_cm: 70, fecha_nacimiento: '01/03/2020', fecha_analitica: '01/12/2020' });
    ['ckid_u25_cr', 'ckid_u25_cistc', 'ckid_u25_combinado', 'ekfc_cr', 'ekfc_cistc'].forEach(k => assert.equal(r[k], 0, k));
    assert.ok(r.schwartz_lact > 0);
});
test('CKiD U25 sí se calcula a partir de 1 año exacto', () => {
    const r = calc({ talla_cm: 75, fecha_nacimiento: '01/03/2020', fecha_analitica: '01/03/2021' });
    assert.ok(r.ckid_u25_cr > 0 && r.ckid_u25_cistc > 0 && r.ckid_u25_combinado > 0);
});
test('Bökenkamp eliminado: ya no existe en los resultados', () => {
    const r = calc({ fecha_nacimiento: '01/03/2020', fecha_analitica: '10/03/2020' });
    assert.equal('bokenkamp' in r, false);
});
test('rango eGFR ≥2 años: ≥90 normal, 89,99 → 90,00 normal (se evalúa lo mostrado), 89,98 bajo', () => {
    assert.equal(evaluarRango('ckid_u25_cr', 90, 5, 0).enRango, true);
    assert.equal(evaluarRango('ckid_u25_cr', 89.996, 5, 0).enRango, true);
    assert.equal(evaluarRango('ckid_u25_cr', 89.98, 5, 0).tipo, 'bajo');
    assert.equal(evaluarRango('ckid_u25_cr', 100, 5, 0).rangoTexto, '≥90ml/min/1.73m²');
});
test('rango eGFR <2 años: todas las fórmulas usan la tabla ERC (G1 por mes de vida)', () => {
    ['schwartz_lact', 'ckid_u25_cr', 'ckid_u25_cistc', 'ckid_u25_combinado', 'schwartz_bedside'].forEach(k => {
        assert.equal(evaluarRango(k, 62, 0, 7).enRango, false, `${k} 7 meses (mín. 63)`);
        assert.equal(evaluarRango(k, 63, 0, 7).enRango, true, `${k} 7 meses`);
    });
    assert.ok(evaluarRango('schwartz_lact', 100, 0, 7).rangoTexto.startsWith('≥63ml/min/1.73m²'));
    assert.equal(evaluarRango('schwartz_neo', 35, 0, 0).enRango, true); // recién nacido: mes 1 → 35
    assert.equal(evaluarRango('schwartz_neo', 34, 0, 0).tipo, 'bajo');
});
test('ERC <2 años: estadificación con la tabla por meses (7 meses: 63/42/21/10)', () => {
    assert.equal(evaluarERC_Lactante(63, 7).startsWith('ERC 1'), true);
    assert.equal(evaluarERC_Lactante(62.99, 7).startsWith('ERC 2'), true); // 62.99 se muestra 62.99 → G2
    assert.equal(evaluarERC_Lactante(41, 7).startsWith('ERC 3'), true);
    assert.equal(evaluarERC_Lactante(20, 7).startsWith('ERC 4'), true);
    assert.equal(evaluarERC_Lactante(9, 7).startsWith('ERC 5'), true);
    assert.equal(evaluarERC_Lactante(0, 7), null);
});
test('ERC: la tabla única tiene 24 meses y el límite de G1 coincide con el rango de normalidad', () => {
    assert.equal(Object.keys(LIMITES_ERC_MENOR_2A).length, 24);
    for (let m = 1; m <= 24; m++) {
        const g1 = LIMITES_ERC_MENOR_2A[m][0];
        assert.equal(evaluarRango('schwartz_lact', g1, 0, m).enRango, true, `mes ${m}`);
        assert.equal(evaluarRango('schwartz_lact', g1 - 0.5, 0, m).enRango, false, `mes ${m}`);
    }
});
test('KDIGO ≥2 años: G1 ≥90, G2 60-89, G3a 45-59, G3b 30-44, G4 15-29, G5 <15', () => {
    [[90, 'G1'], [89.99, 'G2'], [60, 'G2'], [59.99, 'G3a'], [45, 'G3a'], [44.99, 'G3b'], [30, 'G3b'], [29.99, 'G4'], [15, 'G4'], [14.99, 'G5']]
        .forEach(([v, g]) => assert.ok(evaluarGradoG(v).includes(g), `${v} → ${evaluarGradoG(v)}`));
});
test('KDIGO albuminuria: A1 <30, A2 30-300, A3 >300 mg/g', () => {
    assert.ok(evaluarGradoA(29.99).includes('A1'));
    assert.ok(evaluarGradoA(30).includes('A2'));
    assert.ok(evaluarGradoA(300).includes('A2'));
    assert.ok(evaluarGradoA(300.5).includes('A3'));
});
test('redondeo: se evalúa lo que se muestra (0,796 → 0,80 no es <0,8 en Ca/Cr de lactante)', () => {
    assert.equal(evaluarRango('cacr', 0.794, 0, 3).enRango, true);  // 0.79
    assert.equal(evaluarRango('cacr', 0.796, 0, 3).enRango, false); // 0.80
});
test('Ca/Cr (AEP 2022): <0,8 | <0,6 | <0,5 | <0,28 | <0,20, límite estricto', () => {
    [[0, 3, 0.8, '<0.8'], [0, 9, 0.6, '<0.6'], [1, 6, 0.5, '<0.5'], [3, 0, 0.28, '<0.28'], [8, 0, 0.2, '<0.20']].forEach(([a, m, lim, txt]) => {
        assert.equal(evaluarRango('cacr', lim - 0.01, a, m).enRango, true, `edad ${a}a${m}m`);
        assert.equal(evaluarRango('cacr', lim, a, m).enRango, false, `límite ${lim}`);
        assert.ok(evaluarRango('cacr', lim, a, m).rangoTexto.startsWith(txt));
    });
});
test('V%: usa ≤ y el texto lo dice (0,81 está en rango, 0,82 no)', () => {
    assert.equal(evaluarRango('vpercent', 0.81, 5, 0).enRango, true);
    assert.equal(evaluarRango('vpercent', 0.82, 5, 0).enRango, false);
    assert.equal(evaluarRango('vpercent', 0.5, 5, 0).rangoTexto, '≤0.81%');
});
test('Oxalato/Cr (AEP, litiasis tabla 2, mmol/mol→mg/mg): <0,26 (0-6 m) | <0,10 (7 m-<2 a) | <0,06 (2-9 a) | <0,04 (≥10 a)', () => {
    const casos = [
        [0, 0, 0.26, '<0.26mg/mg'], [0, 6, 0.26, '<0.26mg/mg'],   // 6 meses cumplidos aún en el primer tramo
        [0, 7, 0.10, '<0.10mg/mg'], [1, 11, 0.10, '<0.10mg/mg'],
        [2, 0, 0.06, '<0.06mg/mg'], [9, 11, 0.06, '<0.06mg/mg'],
        [10, 0, 0.04, '<0.04mg/mg'], [16, 0, 0.04, '<0.04mg/mg']
    ];
    casos.forEach(([a, m, lim, txt]) => {
        const e = `edad ${a}a${m}m`;
        assert.equal(evaluarRango('oxalatocr', lim - 0.01, a, m).enRango, true, e);
        assert.equal(evaluarRango('oxalatocr', lim, a, m).enRango, false, `límite estricto, ${e}`);
        assert.equal(evaluarRango('oxalatocr', lim, a, m).tipo, 'alto', e);
        assert.equal(evaluarRango('oxalatocr', lim, a, m).rangoTexto, txt, e);
    });
});
test('Prot/Cr (mg/g): <500 en menores de 2 años y <200 desde los 2 años (límite estricto)', () => {
    assert.equal(evaluarRango('protcr', 499, 1, 11).enRango, true);
    assert.equal(evaluarRango('protcr', 500, 1, 11).tipo, 'alto');
    assert.equal(evaluarRango('protcr', 199, 2, 0).enRango, true);
    assert.equal(evaluarRango('protcr', 200, 2, 0).tipo, 'alto');
    assert.equal(evaluarRango('protcr', 300, 1, 0).enRango, true); // 300 es normal antes de los 2 años
});
test('Proteinuria y proteinuria estimada (mg/m²/día): <150 en menores de 2 años y <100 desde los 2 años', () => {
    ['proteinuria', 'proteinuriaestimada'].forEach(k => {
        assert.equal(evaluarRango(k, 149, 1, 11).enRango, true, k);
        assert.equal(evaluarRango(k, 150, 1, 11).tipo, 'alto', k);
        assert.equal(evaluarRango(k, 120, 1, 11).rangoTexto, '<150mg/m²/día', k);
        assert.equal(evaluarRango(k, 99, 2, 0).enRango, true, k);
        assert.equal(evaluarRango(k, 100, 2, 0).tipo, 'alto', k);
        assert.equal(evaluarRango(k, 120, 5, 0).rangoTexto, '<100mg/m²/día', k);
        assert.equal(evaluarRango(k, 120, null, null).sinEdad, true, `${k} sin edad`);
    });
});
test('Tabla 4 AEP (24 h): magnesuria 1–3,2 mg/kg/día (2,1 ± 1,1)', () => {
    assert.equal(evaluarRango('magnesuria', 3.2, 5, 0).enRango, true);
    assert.equal(evaluarRango('magnesuria', 3.3, 5, 0).tipo, 'alto');
    assert.equal(evaluarRango('magnesuria', 1, 5, 0).enRango, true);
    assert.equal(evaluarRango('magnesuria', 0.9, 5, 0).tipo, 'bajo');
});
test('Oxalato/Cr: la conversión mmol/mol → mg/mg (×0,000796) da los umbrales de la tabla AEP', () => {
    [[325, 0.26], [130, 0.10], [70, 0.06], [50, 0.04]].forEach(([mmolMol, mgMg]) => {
        assert.equal(Number((mmolMol * 90.03 / 113.12 / 1000).toFixed(2)), mgMg, `${mmolMol} mmol/mol`);
    });
});
test('Oxalato/Cr: sin edad no se evalúa', () => {
    assert.equal(evaluarRango('oxalatocr', 0.5, null, null).sinEdad, true);
});
