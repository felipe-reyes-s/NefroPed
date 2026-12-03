import { test, assert } from './harness.js';
import {
    parseFecha, calcularEdadDesdeFechas, performMedicalCalculations,
    evaluarRango, motivosEgfrNoCalculado, obryckiLMS, zScoreToPercentile
} from '../math-engine.js';

const HOY = new Date(2030, 0, 1); // Fecha fija para que las pruebas no dependan del día en que se ejecuten

const EGFR_KEYS = ['schwartz_neo', 'schwartz_lact', 'schwartz_bedside', 'bokenkamp', 'ckid_u25_cr', 'ckid_u25_cistc', 'ckid_u25_combinado', 'ekfc_cr', 'ekfc_cistc'];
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
test('percentil: valores conocidos de la curva normal', () => {
    assert.equal(zScoreToPercentile(0), 50);
    assert.equal(zScoreToPercentile(1), 84);
    assert.equal(zScoreToPercentile(-1), 16);
    assert.equal(zScoreToPercentile(2), 98);
    assert.equal(zScoreToPercentile(-2), 2);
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
    const banda = obryckiLMS.find(b => 140 >= b.min && 140 <= b.max);
    assert.equal(banda.M, 92.1);
});
