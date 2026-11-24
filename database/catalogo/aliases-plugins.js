"use strict";
/**
 * Alias en inglés para acciones declaradas por plugins.
 *
 * Los plugins ya declaran `frases_ejemplo` y `confirmacion_voz` en {es, en},
 * pero su `nombre_accion` canónico (ha_turn_on, volume_set, ...) no es un
 * nombre que un usuario anglófono diría. Sin alias, el prompt del
 * clasificador en inglés mostraba el canónico en español y la detección
 * fallaba aunque las frases estuvieran traducidas.
 *
 * Este mapa sólo cambia el ALIAS que ve el modelo. El canónico sigue siendo
 * el que declara el plugin; `resolverCanonico()` de cerebro devuelve el
 * canónico antes de rutear, así que ningún ejecutor cambia.
 *
 * No sigue el patrón `acciones-xx.js`: el motor del catálogo no lo carga
 * como catálogo base porque las acciones de plugins no tienen ficha en
 * acciones-es.js.
 */
module.exports = {
  ha_activate: "activate_scene",
  ha_status: "check_device_status",
  ha_toggle: "toggle_device",
  ha_turn_off: "turn_off_device",
  ha_turn_on: "turn_on_device",
  n8n_status: "check_n8n_status",
  n8n_trigger: "trigger_n8n",
  nodered_status: "check_nodered_status",
  nodered_trigger: "trigger_nodered",
  pc_analizar_pantalla: "analyze_screen",
  pc_click: "click_screen",
  pc_double_click: "double_click_screen",
  pc_mirar_pantalla: "look_at_screen",
  play_search: "play_search", // ya es inglés: se deja igual a propósito
  volume_mute: "mute_volume",
  volume_set: "set_volume",
};
