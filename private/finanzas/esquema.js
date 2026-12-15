// ============================================================
// Mis Finanzas — migración aditiva y siembra idempotente
// ------------------------------------------------------------
// Se llama al arrancar el panel y el engine. Nunca borra ni
// reescribe datos del usuario: CREATE IF NOT EXISTS + INSERT OR
// IGNORE. Toler la carrera de varios procesos intentando migrar.
// ============================================================
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const dinero = require("./lib/dinero");

const SQL = fs.readFileSync(path.join(__dirname, "esquema.sql"), "utf8");

const MONEDAS = [
  ["COP", "Peso colombiano", "$", 0, ".", ","],
  ["USD", "Dólar estadounidense", "US$", 2, ",", "."],
  ["EUR", "Euro", "€", 2, ".", ","],
  ["MXN", "Peso mexicano", "MX$", 2, ",", "."],
  ["GBP", "Libra esterlina", "£", 2, ",", "."],
  ["BRL", "Real brasileño", "R$", 2, ".", ","],
  ["CAD", "Dólar canadiense", "C$", 2, ",", "."],
  ["CLP", "Peso chileno", "CL$", 0, ".", ","],
  ["PEN", "Sol peruano", "S/", 2, ",", "."],
  ["ARS", "Peso argentino", "AR$", 2, ",", "."],
  ["JPY", "Yen japonés", "¥", 0, ",", "."],
  ["CHF", "Franco suizo", "CHF", 2, "'", "."],
];

// Referencias locales fijas: permiten convertir sin red e sin claves. No son
// cotizaciones en vivo; cualquier tasa guardada por el usuario (fecha > 0)
// gana sobre éstas. Se siembran una sola vez, con fecha 0.
const TASAS = [
  ["USD", "COP", "4000"],
  ["EUR", "COP", "4300"],
  ["MXN", "COP", "200"],
  ["GBP", "COP", "5000"],
  ["BRL", "COP", "750"],
  ["CAD", "COP", "2900"],
  ["CLP", "COP", "4"],
  ["PEN", "COP", "1050"],
  ["ARS", "COP", "3"],
  ["JPY", "COP", "27"],
  ["CHF", "COP", "4500"],
];
const REFERENCIA_LOCAL = "referencia-local-fija";

const CATEGORIAS = [
  ["Alimentación", "gasto", 0, "shoppingCart", "#B07C5B"],
  ["Transporte", "gasto", 0, "car", "#6B8EB0"],
  ["Vivienda", "gasto", 0, "home", "#8C7BB0"],
  ["Servicios", "gasto", 0, "bolt", "#5F9C91"],
  ["Educación", "gasto", 0, "book", "#8A7FBE"],
  ["Salud", "gasto", 0, "heart", "#B07283"],
  ["Entretenimiento", "gasto", 0, "play", "#A8875B"],
  ["Compras", "gasto", 0, "bag", "#7C8CB0"],
  ["Tecnología", "gasto", 0, "cpu", "#668FA8"],
  ["Suscripciones", "gasto", 0, "refresh", "#9480AC"],
  ["Deudas", "gasto", 0, "creditCard", "#A56B6B"],
  ["Viajes", "gasto", 0, "plane", "#6E9FB0"],
  ["Mascotas", "gasto", 0, "paw", "#A08A6B"],
  ["Otros gastos", "gasto", 0, "dots", "#8A8A96"],
  ["Salario", "ingreso", 0, "wallet", "#5F9C7A"],
  ["Freelance", "ingreso", 0, "laptop", "#6E93B0"],
  ["Negocio", "ingreso", 0, "briefcase", "#8B83B5"],
  ["Bonificaciones", "ingreso", 0, "gift", "#A9875C"],
  ["Comisiones", "ingreso", 0, "percent", "#72988F"],
  ["Inversiones", "ingreso", 0, "trendingUp", "#6F9A80"],
  ["Ventas", "ingreso", 0, "tag", "#9985AC"],
  ["Regalos", "ingreso", 0, "gift", "#AC7F8D"],
  ["Otros ingresos", "ingreso", 0, "dots", "#8A8A96"],
  ["Mercado", "gasto", 1, "cart", "#B08A5B"],
  ["Restaurantes", "gasto", 1, "utensils", "#B07C5B"],
  ["Domicilios", "gasto", 1, "truck", "#A18461"],
  ["Cafeterías", "gasto", 1, "coffee", "#98785C"],
  ["Gasolina", "gasto", 2, "fuel", "#6B8EB0"],
  ["Transporte público", "gasto", 2, "bus", "#63869E"],
  ["Aplicaciones de transporte", "gasto", 2, "phone", "#7598B5"],
  ["Mantenimiento", "gasto", 2, "wrench", "#6C8398"],
  ["Arriendo", "gasto", 3, "home", "#8C7BB0"],
  ["Administración", "gasto", 3, "building", "#8275A6"],
  ["Reparaciones", "gasto", 3, "tool", "#9588B5"],
];

const CONFIG = [
  ["FIN_MONEDA_PRINCIPAL", "COP"],
  ["FIN_MONEDA_INFORMES", "COP"],
  ["FIN_INGRESO_MENSUAL_REFERENCIA", "0"],
  ["FIN_GASTO_MENSUAL_REFERENCIA", "0"],
  ["FIN_TIPO_INGRESO", "fijo"],
  ["FIN_FRECUENCIA_PAGO", "mensual"],
  ["FIN_DINERO_DISPONIBLE", "0"],
  ["FIN_REGLA_5020", "1"],
  ["FIN_5020_NECESIDADES", "50"],
  ["FIN_5020_DESEOS", "30"],
  ["FIN_5020_AHORRO", "20"],
  ["FIN_TASAS_EXTERNAS", "0"],
  ["FIN_UMBRALES_ALERTA", "[50,75,90,100]"],
];

/** Texto hablado al confirmar cada acción, en ambos idiomas. */
const CONFIRMACIONES = {
  fin_resumen: { es: "Este es tu resumen.", en: "Here is your summary." },
  fin_registrar_gasto: { es: "Gasto registrado.", en: "Expense recorded." },
  fin_registrar_ingreso: { es: "Ingreso registrado.", en: "Income recorded." },
  fin_pagar_ocurrencia: { es: "Pago registrado.", en: "Payment recorded." },
  fin_consultar_pagos: { es: "Estos son tus pagos.", en: "Here are your payments." },
  fin_crear_meta: { es: "Meta creada.", en: "Goal created." },
  fin_recomendaciones: { es: "Estas son mis recomendaciones.", en: "Here are my recommendations." },
  fin_capacidad_ahorro: { es: "Esta es tu capacidad de ahorro.", en: "Here is your savings capacity." },
};

const ACCIONES = [
  ["fin_resumen", "Consultar mis finanzas", "finanzas:resumen", {
    es: [
      "cómo van mis finanzas", "cuál es mi balance", "resumen financiero", "cuánto dinero tengo",
      "cómo he manejado este mes mis finanzas con respecto al anterior",
      "qué mes he gastado más dinero", "cuánto dinero he recibido hoy", "cuánto he gastado hoy",
    ],
    en: ["how are my finances", "what is my balance", "financial summary", "how much did I spend today"],
  }],
  ["fin_registrar_gasto", "Registrar un gasto", "finanzas:registrar_gasto", {
    es: [
      "registra un gasto de 25.000 pesos en transporte", "anota un gasto", "gasté 18.000 en almuerzo",
      "ayer gasté 500.000 cop", "hace 5 días gasté 500.000 cop",
    ],
    en: ["record an expense", "log a purchase", "yesterday I spent 500COP"],
  }],
  ["fin_registrar_ingreso", "Registrar un ingreso", "finanzas:registrar_ingreso", {
    es: ["registra que recibí mi salario", "anota un ingreso", "recibí 500 euros", "mañana recibiré 20.000"],
    en: ["record an income", "log income", "tomorrow I will receive 20000"],
  }],
  ["fin_pagar_ocurrencia", "Marcar una obligación como pagada", "finanzas:pagar", {
    es: ["marca el internet como pagado", "ya pagué el arriendo", "ya pagué el alquiler", "pagar una obligación"],
    en: ["mark the internet as paid", "pay a recurring bill", "I already paid rent"],
  }],
  ["fin_consultar_pagos", "Consultar pagos pendientes", "finanzas:pendientes", {
    es: [
      "qué pagos tengo pendientes", "qué gastos fijos vencen esta semana", "obligaciones vencidas",
      "qué tengo que pagar este mes", "qué me falta por pagar",
    ],
    en: ["what bills are pending", "upcoming payments", "what do I still have to pay this month"],
  }],
  ["fin_crear_meta", "Crear una meta de ahorro", "finanzas:crear_meta", {
    es: ["quiero crear una meta de ahorro para un viaje", "crear meta de ahorro", "ahorrar para un computador"],
    en: ["create a savings goal", "save for a trip"],
  }],
  ["fin_recomendaciones", "Recomendaciones financieras", "finanzas:recomendaciones", {
    es: ["dame recomendaciones financieras", "cómo puedo ahorrar", "en qué estoy gastando más"],
    en: ["financial recommendations", "how can I save"],
  }],
  ["fin_capacidad_ahorro", "Capacidad de ahorro", "finanzas:capacidad", {
    es: ["cuánto puedo ahorrar este mes", "cuánto dinero me queda después de mis obligaciones", "cuánto me falta para mi meta"],
    en: ["how much can I save this month", "money left after bills"],
  }],
];

/** Columnas monetarias añadidas después de la primera versión. */
const COLUMNAS_FINANZAS = {
  fin_recurrentes: [
    ["moneda_principal", "TEXT"],
    ["tasa_texto", "TEXT"],
  ],
  fin_cuentas: [
    ["saldo_inicial_equivalente", "INTEGER"],
    ["saldo_inicial_moneda_principal", "TEXT"],
    ["saldo_inicial_tasa_texto", "TEXT"],
  ],
  fin_movimientos: [
    ["tasa_texto", "TEXT"],
    ["tasa_operacion_texto", "TEXT"],
    ["grupo_id", "TEXT"],
    ["sentido", "TEXT CHECK (sentido IS NULL OR sentido IN ('entrada','salida'))"],
  ],
  fin_ocurrencias: [
    ["importe_equivalente", "INTEGER"],
    ["importe_pagado_equivalente", "INTEGER"],
    ["moneda_principal", "TEXT"],
    ["tasa_texto", "TEXT"],
    ["moneda", "TEXT"],
  ],
  fin_metas: [
    ["objetivo_equivalente", "INTEGER"],
    ["moneda_principal", "TEXT"],
    ["objetivo_tasa_texto", "TEXT"],
  ],
  fin_aportes: [
    ["equivalente", "INTEGER"],
    ["moneda_principal", "TEXT"],
    ["equivalente_meta", "INTEGER"],
    ["tasa_texto", "TEXT"],
    ["estado", "TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo','anulado'))"],
  ],
};

/** ALTER TABLE es aditivo e idempotente: sólo añade lo que falta. */
function asegurarColumnasFinanzas(db) {
  const agregadas = [];
  for (const [tabla, columnas] of Object.entries(COLUMNAS_FINANZAS)) {
    const existentes = new Set(db.prepare(`PRAGMA table_info(${tabla})`).all().map((f) => f.name));
    for (const [nombre, definicion] of columnas) {
      if (existentes.has(nombre)) continue;
      db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${nombre} ${definicion}`);
      agregadas.push(`${tabla}.${nombre}`);
    }
  }
  return agregadas;
}

/** Asegura tablas, índices, monedas, categorías y ajustes. Nada destructivo. */
function asegurarEsquemaFinanzas(db) {
  if (!db || typeof db.exec !== "function") return { aplicado: false, motivo: "sin_db" };
  // `exec` del proxy existe sin BD pero lanza DB_NO_DISPONIBLE; no lo usamos
  // como señal de que la base está abierta.
  if (typeof db.dbExiste === "function" && !db.dbExiste()) {
    return { aplicado: false, motivo: "sin_db" };
  }
  const antes = new Set(db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'fin_%'"
  ).all().map((f) => f.name));

  db.exec(SQL);
  const columnasAgregadas = asegurarColumnasFinanzas(db);

  // Backfill idempotente del snapshot de moneda de las cuotas existentes.
  // Se hace una sola vez, antes de que una plantilla pueda cambiar de moneda;
  // no modifica importes, estados ni pagos.
  try {
    db.exec(`
      UPDATE fin_ocurrencias
      SET moneda = (
        SELECT r.moneda FROM fin_recurrentes r
        WHERE r.id = fin_ocurrencias.recurrente_id
      )
      WHERE moneda IS NULL
    `);
  } catch {
    // Una base heredada sin tabla de recurrentes todavía puede inicializarse;
    // la siguiente aplicación repetirá este backfill de forma idempotente.
  }

  const insertarMoneda = db.prepare(`
    INSERT OR IGNORE INTO fin_monedas
      (codigo, nombre, simbolo, decimales, agrupador, decimal, activa, personalizada)
    VALUES (?, ?, ?, ?, ?, ?, 1, 0)
  `);
  for (const moneda of MONEDAS) insertarMoneda.run(...moneda);

  const insertarTasaLocal = db.prepare(`
    INSERT INTO fin_tasas
      (origen, destino, tasa, numerador, denominador, fecha, fuente, referencia)
    SELECT ?, ?, ?, ?, ?, 0, 'local', ?
    WHERE NOT EXISTS (
      SELECT 1 FROM fin_tasas
      WHERE origen = ? AND destino = ? AND fuente = 'local' AND referencia = ?
    )
  `);
  for (const [origen, destino, texto] of TASAS) {
    const t = dinero.tasa(texto);
    insertarTasaLocal.run(
      origen, destino, texto, t.numerador.toString(), t.denominador.toString(),
      REFERENCIA_LOCAL, origen, destino, REFERENCIA_LOCAL,
    );
  }

  const categoriaExistente = db.prepare(
    "SELECT id FROM fin_categorias WHERE nombre = ? AND tipo = ?"
  );
  const insertarCategoria = db.prepare(`
    INSERT OR IGNORE INTO fin_categorias
      (nombre, tipo, padre_id, icono, color, estado, orden)
    VALUES (?, ?, ?, ?, ?, 'activa', ?)
  `);
  const porNombre = new Map();
  for (const [nombre, tipo, , icono, color] of CATEGORIAS) {
    const fila = categoriaExistente.get(nombre, tipo);
    if (fila) {
      porNombre.set(`${tipo}:${nombre}`, fila.id);
      continue;
    }
    insertarCategoria.run(nombre, tipo, null, icono, color, 0);
    porNombre.set(`${tipo}:${nombre}`, categoriaExistente.get(nombre, tipo).id);
  }
  for (const [nombre, tipo, padre, , ] of CATEGORIAS) {
    if (!padre) continue;
    const padreNombre = ["Mercado", "Restaurantes", "Domicilios", "Cafeterías"].includes(nombre)
      ? "Alimentación"
      : ["Gasolina", "Transporte público", "Aplicaciones de transporte", "Mantenimiento"].includes(nombre)
        ? "Transporte" : "Vivienda";
    const id = porNombre.get(`${tipo}:${nombre}`);
    const padreId = porNombre.get(`${tipo}:${padreNombre}`);
    if (id && padreId) {
      db.prepare("UPDATE fin_categorias SET padre_id = ? WHERE id = ? AND padre_id IS NULL")
        .run(padreId, id);
    }
  }

  const insertarConfig = db.prepare(`
    INSERT OR IGNORE INTO fin_config (clave, valor) VALUES (?, ?)
  `);
  for (const [clave, valor] of CONFIG) insertarConfig.run(clave, valor);

  const resultado = { aplicado: true, tablasCreadas: [], columnasAgregadas, accionesAgregadas: 0 };
  const despues = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'fin_%'"
  ).all().map((f) => f.name);
  resultado.tablasCreadas = despues.filter((nombre) => !antes.has(nombre));

  // El clasificador lee la tabla acciones; si todavía no existe, se omite
  // sin romper el arranque (instalaciones en modo wizard).
  try {
    const existeAcciones = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='acciones'"
    ).get();
    if (existeAcciones) {
      const insertar = db.prepare(`
        INSERT OR IGNORE INTO acciones
          (nombre_accion, nombre_accion_i18n, tipo, categoria, comando,
           frases_ejemplo, frases_ejemplo_i18n, confirmacion_voz,
           confirmacion_voz_i18n, activa)
        VALUES (?, ?, 'especial', 'finanzas', ?, ?, ?, ?, ?, 1)
      `);
      for (const [nombre, etiqueta, comando, frases] of ACCIONES) {
        const confirmacion = CONFIRMACIONES[nombre] || { es: "Listo.", en: "Done." };
        const info = insertar.run(
          nombre, JSON.stringify({ es: etiqueta, en: etiqueta }), comando,
          JSON.stringify(frases.es || []), JSON.stringify(frases),
          confirmacion.es, JSON.stringify(confirmacion),
        );
        resultado.accionesAgregadas += info.changes || 0;
      }
    }
  } catch (error) {
    resultado.errorAcciones = error.message;
  }
  return resultado;
}

module.exports = {
  asegurarEsquemaFinanzas, MONEDAS, TASAS, CONFIG, CATEGORIAS, ACCIONES, CONFIRMACIONES, SQL,
};
