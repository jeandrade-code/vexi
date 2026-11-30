// Helpers de fecha local para Tareas. Se derivan de la zona horaria del
// sistema y devuelven epoch-ms para comparar con las columnas de la BD.
"use strict";

function inicioDelDia(epochMs) {
  const d = new Date(epochMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
}

function finDelDia(epochMs) {
  const d = new Date(epochMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

function dosDigitos(n) {
  return String(n).padStart(2, "0");
}

function textoFechaLocal(epochMs) {
  if (epochMs == null) return null;
  const d = new Date(Number(epochMs));
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`;
}

function textoHoraLocal(epochMs) {
  if (epochMs == null) return null;
  const d = new Date(Number(epochMs));
  if (Number.isNaN(d.getTime())) return null;
  return `${dosDigitos(d.getHours())}:${dosDigitos(d.getMinutes())}`;
}

module.exports = {
  textoFechaLocal,
  textoHoraLocal,
  aLocalHoyInicio: inicioDelDia,
  aLocalHoyFin: finDelDia,
  inicioDelDia,
  finDelDia,
};
