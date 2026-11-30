/**
 * Catálogo de acciones en español. Fuente de verdad de:
 *   - tipo, categoria, comando  (técnicos, no se traducen)
 *   - frases, confirm           (versión española)
 *
 * El nombre_accion canónico es la clave de cada objeto.
 * Los demás idiomas pueden declarar un `nombre_accion` distinto.
 */
module.exports = {
  abrir_word:         { tipo: "abrir",   categoria: "Word",         comando: "start winword",          frases: ["abre Word", "necesito escribir algo", "quiero hacer un documento"], confirm: "Listo, abriendo Word." },
  cerrar_word:        { tipo: "cerrar",  categoria: "Word",         comando: "taskkill /IM winword.exe /F", frases: ["cierra Word", "ya terminé el documento"], confirm: "Cerrando Word." },
  abrir_excel:        { tipo: "abrir",   categoria: "Excel",        comando: "start excel",            frases: ["abre Excel", "necesito una hoja de cálculo", "quiero trabajar con una tabla"], confirm: "Abriendo Excel." },
  cerrar_excel:       { tipo: "cerrar",  categoria: "Excel",        comando: "taskkill /IM excel.exe /F", frases: ["cierra Excel", "ya terminé en Excel"], confirm: "Cerrando Excel." },
  abrir_powerpoint:   { tipo: "abrir",   categoria: "Powerpoint",   comando: "start powerpnt",         frases: ["abre PowerPoint", "necesito hacer una presentación"], confirm: "Abriendo PowerPoint." },
  cerrar_powerpoint:  { tipo: "cerrar",  categoria: "Powerpoint",   comando: "taskkill /IM powerpnt.exe /F", frases: ["cierra la presentación"], confirm: "Cerrando PowerPoint." },
  abrir_notas:        { tipo: "abrir",   categoria: "Notas",        comando: "notepad",                frases: ["abre notas", "abre el bloc de notas", "necesito anotar algo"], confirm: "Abriendo el Bloc de notas." },
  cerrar_notas:       { tipo: "cerrar",  categoria: "Notas",        comando: "taskkill /IM notepad.exe /F", frases: ["cierra notas"], confirm: "Cerrando el Bloc de notas." },
  abrir_brave:        { tipo: "abrir",   categoria: "Brave",        comando: "start brave",            frases: ["abre Brave", "abre Google", "quiero navegar", "entra a Internet"], confirm: "Abriendo Brave." },
  cerrar_brave:       { tipo: "cerrar",  categoria: "Brave",        comando: "taskkill /IM brave.exe /F", frases: ["cierra el navegador", "cierra Brave"], confirm: "Cerrando Brave." },
  abrir_chrome:       { tipo: "abrir",   categoria: "Google",       comando: "start chrome https://www.google.com", frases: ["abre Chrome"], confirm: "Abriendo Chrome." },
  cerrar_chrome:      { tipo: "cerrar",  categoria: "Google",       comando: "taskkill /IM chrome.exe /F", frases: ["cierra Chrome"], confirm: "Cerrando Chrome." },
  abrir_youtube:      { tipo: "abrir",   categoria: "YouTube",      comando: "start https://www.youtube.com", frases: ["abre YouTube", "quiero ver videos"], confirm: "Abriendo YouTube." },
  abrir_whatsapp:     { tipo: "abrir",   categoria: "WhatsApp",     comando: "start https://web.whatsapp.com", frases: ["abre WhatsApp", "quiero mandar un mensaje"], confirm: "Abriendo WhatsApp." },
  abrir_calculadora:  { tipo: "abrir",   categoria: "Calculadora",  comando: "calc",                   frases: ["abre la calculadora", "necesito calcular algo", "quiero hacer unas cuentas"], confirm: "Abriendo la calculadora." },
  cerrar_calculadora: { tipo: "cerrar",  categoria: "Calculadora",  comando: "taskkill /IM calculator.exe /F", frases: ["cierra la calculadora"], confirm: "Cerrando la calculadora." },
  apagar_pc:          { tipo: "especial", categoria: "Apagado",     comando: "shutdown /s /t 30",      frases: ["apaga la computadora", "apaga el PC", "quiero apagar Windows"], confirm: "Apagando la computadora en 30 segundos." },
  no_apagar_pc:       { tipo: "especial", categoria: "Apagado",     comando: "shutdown /a",            frases: ["no apagar la pc", "cancela el apagado"], confirm: "Se canceló el apagado del computador." },
  abrir_vscode:       { tipo: "abrir",   categoria: "vscode",       comando: "code",                   frases: ["abre VS Code", "quiero programar", "necesito escribir código"], confirm: "Abriendo VS Code." },
  cerrar_vscode:      { tipo: "cerrar",  categoria: "vscode",       comando: "taskkill /IM Code.exe /F", frases: ["cierra VS Code"], confirm: "Cerrando VS Code." },
  abrir_teams:        { tipo: "abrir",   categoria: "Teams",        comando: "start msteams:",         frases: ["abre Teams", "tengo una reunión"], confirm: "Abriendo Teams." },
  cerrar_teams:       { tipo: "cerrar",  categoria: "Teams",        comando: "taskkill /IM ms-teams.exe /F", frases: ["cierra Teams"], confirm: "Cerrando Teams." },
  abrir_steam:        { tipo: "abrir",   categoria: "Steam",        comando: "start steam://open/main", frases: ["abre Steam", "quiero jugar en Steam"], confirm: "Abriendo Steam." },
  cerrar_steam:       { tipo: "cerrar",  categoria: "Steam",        comando: "taskkill /IM steam.exe /F", frases: ["cierra Steam"], confirm: "Cerrando Steam." },
  abrir_epicgames:    { tipo: "abrir",   categoria: "EpicGames",    comando: "start com.epicgames.launcher://apps", frases: ["abre Epic Games", "abre Epic"], confirm: "Abriendo Epic Games." },
  cerrar_epicgames:   { tipo: "cerrar",  categoria: "Epicgames",    comando: "taskkill /IM EpicGamesLauncher.exe /F", frases: ["cierra Epic"], confirm: "Cerrando Epic Games." },
  abrir_riotgames:    { tipo: "abrir",   categoria: "Riotgames",    comando: "C:\\Scripts\\abrir-league.bat", frases: ["abre Riot", "abre League", "quiero jugar League"], confirm: "Abriendo Riot Games." },
  cerrar_riotgames:   { tipo: "cerrar",  categoria: "Riotgames",    comando: "taskkill /IM RiotClientServices.exe /F & taskkill /IM LeagueClient.exe /F", frases: ["cierra Riot", "cierra League"], confirm: "Cerrando Riot Games." },
  ejecutar_agente:    { tipo: "especial", categoria: "Agentes",     comando: "agent:ejecutar", frases: ["ejecutá el agente {agente} con el objetivo {objetivo}", "lanza el agente {agente}", "pedile al agente {agente} que {objetivo}"], confirm: "Listo, el agente está trabajando." },
  crear_nota:         { tipo: "especial", categoria: "Organización", comando: "nota:crear", frases: ["toma nota de {texto}", "anota {texto}", "guarda esta nota: {texto}", "apunta {texto}"], confirm: "Nota guardada." },
  crear_recordatorio: { tipo: "especial", categoria: "Organización", comando: "recordatorio:crear", frases: ["recuérdame {cuando} {texto}", "recordame {cuando} {texto}", "avísame {cuando} {texto}", "recuérdame {texto}"], confirm: "Listo, te lo recuerdo." },
  ver_mi_dia:         { tipo: "especial", categoria: "Organización", comando: "organizacion:mi-dia", frases: ["muéstrame mi día", "qué tengo pendiente", "resúmeme el día", "resumen de mi día"], confirm: "Esto tienes para hoy." },
  agendar_cita:       { tipo: "especial", categoria: "Organización", comando: "agenda:crear", frases: ["agéndame una cita con {texto}", "agenda una cita con {texto}", "programa una reunión con {texto}", "tengo una cita con {texto}"], confirm: "Cita agendada." },
  crear_alerta:       { tipo: "especial", categoria: "Organización", comando: "alerta:crear", frases: ["crea una alerta para {texto}", "pon una alerta para {texto}", "avísame con una alerta {cuando} {texto}", "configura una alerta {texto}"], confirm: "Alerta creada." },
  consultar_agenda:   { tipo: "especial", categoria: "Organización", comando: "organizacion:agenda", frases: ["qué tengo hoy", "qué tengo mañana", "qué tengo esta semana", "qué tengo este mes", "muéstrame mi agenda", "cuál es mi agenda de hoy"], confirm: "Esta es tu agenda." },
  consultar_notas:    { tipo: "especial", categoria: "Organización", comando: "organizacion:notas", frases: ["qué notas tomé hoy", "muéstrame las notas de hoy", "muéstrame las notas de esta semana", "qué notas escribí esta semana"], confirm: "Estas son tus notas." },
  consultar_recordatorios: { tipo: "especial", categoria: "Organización", comando: "organizacion:recordatorios", frases: ["qué recordatorios tengo esta semana", "muéstrame los recordatorios de la semana", "qué recordatorios tengo hoy"], confirm: "Estos son tus recordatorios." },
  cancelar_recordatorio: { tipo: "especial", categoria: "Organización", comando: "recordatorio:cancelar", frases: ["cancela el recordatorio de {texto}", "cancela el recordatorio {texto}", "no me recuerdes {texto}"], confirm: "Recordatorio cancelado." },
  cancelar_cita:      { tipo: "especial", categoria: "Organización", comando: "agenda:cancelar", frases: ["cancela la cita con {texto}", "cancela la cita de {texto}", "borra la cita con {texto}"], confirm: "Cita cancelada." },
  borrar_nota:        { tipo: "especial", categoria: "Organización", comando: "nota:borrar", frases: ["borra la nota de {texto}", "elimina la nota sobre {texto}", "no guardes la nota de {texto}"], confirm: "Nota borrada." },
  buscar_cerca:       { tipo: "especial", categoria: "Organización", comando: "buscar:cerca", frases: ["busca restaurantes cerca", "qué hay cerca de aquí", "busca lugares cerca", "encuentra restaurantes cercanos", "busca {texto} cerca"], confirm: "Abriendo Google Maps con tu ubicación." },
  consultar_hora:     { tipo: "especial", categoria: "Organización", comando: "hora:actual", frases: ["qué hora es", "dime la hora", "hora actual", "qué hora tenemos"], confirm: "Esta es la hora actual." },
  modo_xbox:          { tipo: "especial", categoria: "Juegos",       comando: "modo:xbox:activar",   frases: ["modo Xbox", "activa el modo juego", "modo consola", "no me interrumpas mientras juego"], confirm: "Modo juego activado." },
  salir_modo_xbox:    { tipo: "especial", categoria: "Juegos",       comando: "modo:xbox:desactivar", frases: ["salir del modo Xbox", "desactiva el modo juego", "salir del modo consola"], confirm: "Modo juego desactivado." },

  // Fase 2 — inteligencia / memoria.
  recordar_dato:      { tipo: "especial", categoria: "Inteligencia", comando: "memoria:recordar", frases: ["recuerda que {clave} es {valor}", "recuérdame que {clave} es {valor}", "mi nombre es {valor}", "guarda que {clave} es {valor}"], confirm: "Lo recuerdo." },
  consultar_memoria:  { tipo: "especial", categoria: "Inteligencia", comando: "memoria:consultar", frases: ["qué recuerdas sobre {texto}", "qué sabes de {texto}", "recuerdas {texto}"], confirm: "Esto recuerdo." },
  olvidar_dato:       { tipo: "especial", categoria: "Inteligencia", comando: "memoria:olvidar", frases: ["olvida {clave}", "olvida que {clave} es {valor}", "no recuerdes {clave}"], confirm: "Lo olvidé." },
  guardar_contacto:   { tipo: "especial", categoria: "Inteligencia", comando: "contacto:guardar", frases: ["guarda el contacto de {nombre}", "agrega a {nombre} a contactos", "añade el contacto {nombre} {telefono}", "quiero agregar un nuevo contacto", "agrega un contacto", "crea un contacto llamado {nombre}"], confirm: "Contacto guardado." },
  consultar_contactos: { tipo: "especial", categoria: "Inteligencia", comando: "contacto:consultar", frases: ["muéstrame mis contactos", "busca el contacto de {texto}", "quién es {texto}", "tengo el contacto de {texto}"], confirm: "Estos son tus contactos." },
  eliminar_contacto:  { tipo: "especial", categoria: "Inteligencia", comando: "contacto:borrar", frases: ["borra el contacto de {nombre}", "elimina el contacto de {nombre}"], confirm: "Contacto borrado." },
  consultar_notificaciones: { tipo: "especial", categoria: "Organización", comando: "notificacion:consultar", frases: ["muéstrame mis notificaciones", "qué notificaciones tengo", "tengo notificaciones sin leer", "qué notificaciones leí"], confirm: "Estas son tus notificaciones." },
  marcar_notificaciones_leidas: { tipo: "especial", categoria: "Organización", comando: "notificacion:leer-todas", frases: ["marca todas las notificaciones como leídas", "ya leí todas las notificaciones"], confirm: "Notificaciones marcadas como leídas." },
  buscar_en_todo:     { tipo: "especial", categoria: "Inteligencia", comando: "buscador:todo", frases: ["busca {texto} en todo", "busca {texto}", "encuentra {texto}"], confirm: "Esto encontré." },
  ver_historial:      { tipo: "especial", categoria: "Inteligencia", comando: "historial:ver", frases: ["muéstrame el historial", "qué dije antes", "qué hablamos"], confirm: "Este es el historial." },

  // Fase 4 — automatizaciones / rutinas.
  crear_rutina:       { tipo: "especial", categoria: "Automatización", comando: "rutina:crear", frases: ["crea una rutina diaria a las 08:00 para abrir notepad", "configura una rutina cada 30 minutos"], confirm: "Rutina creada." },
  ver_rutinas:        { tipo: "especial", categoria: "Automatización", comando: "rutina:ver", frases: ["muéstrame mis rutinas", "qué rutinas tengo"], confirm: "Estas son tus rutinas." },
  ejecutar_rutina:    { tipo: "especial", categoria: "Automatización", comando: "rutina:ejecutar", frases: ["ejecuta la rutina {nombre}", "lanza la rutina {nombre}"], confirm: "Rutina ejecutada." },

  // Productividad / Tareas: comandos SIMBÓLICOS, nunca ejecutables por shell.
  tar_resumen:          { tipo: "especial", categoria: "Tareas", comando: "tareas:resumen", frases: ["cómo van mis tareas", "resumen de tareas", "cuántas tareas tengo pendientes"], confirm: "Este es el resumen de tus tareas." },
  tar_crear_espacio:    { tipo: "especial", categoria: "Tareas", comando: "espacio:crear", frases: ["crea un espacio de tareas llamado proyecto", "nuevo espacio para mis tareas"], confirm: "Espacio creado." },
  tar_consultar_espacios: { tipo: "especial", categoria: "Tareas", comando: "espacio:consultar", frases: ["qué espacios de tareas tengo", "muestra mis espacios"], confirm: "Estos son tus espacios." },
  tar_actualizar_espacio: { tipo: "especial", categoria: "Tareas", comando: "espacio:actualizar", frases: ["cambia el nombre del espacio proyecto", "pone otra fecha límite al espacio"], confirm: "Espacio actualizado." },
  tar_archivar_espacio: { tipo: "especial", categoria: "Tareas", comando: "espacio:archivar", frases: ["archiva el espacio proyecto", "guarda el espacio sin borrarlo"], confirm: "Espacio archivado; no se borró nada." },
  tar_eliminar_espacio: { tipo: "especial", categoria: "Tareas", comando: "espacio:eliminar", frases: ["elimina el espacio proyecto", "borra el espacio de tareas"], confirm: "Espacio eliminado." },
  tar_crear_tarea:      { tipo: "especial", categoria: "Tareas", comando: "tarea:crear", frases: ["crea una tarea para mañana", "añade una tarea en el espacio proyecto", "tengo que llamar a Ana el viernes"], confirm: "Tarea creada." },
  tar_consultar_tareas: { tipo: "especial", categoria: "Tareas", comando: "tarea:consultar", frases: ["qué tareas tengo pendientes", "muéstrame las tareas del espacio proyecto", "qué tareas vencen esta semana"], confirm: "Estas son tus tareas." },
  tar_actualizar_tarea: { tipo: "especial", categoria: "Tareas", comando: "tarea:actualizar", frases: ["cambia la prioridad de la tarea informe a urgente", "mueve la tarea al espacio personal"], confirm: "Tarea actualizada." },
  tar_completar_tarea:  { tipo: "especial", categoria: "Tareas", comando: "tarea:completar", frases: ["marca la tarea informe como completada", "ya terminé la tarea de llamar a Ana"], confirm: "Tarea completada." },
  tar_eliminar_tarea:   { tipo: "especial", categoria: "Tareas", comando: "tarea:eliminar", frases: ["elimina la tarea informe", "borra esa tarea"], confirm: "Tarea eliminada." },
};