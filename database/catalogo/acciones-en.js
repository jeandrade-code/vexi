/**
 * Traducciones al inglés del catálogo de acciones.
 *
 * Reglas:
 *   - La clave (abrir_word) es el canónico en español. NUNCA cambia.
 *   - `nombre_accion` es el ALIAS que el clasificador muestra al modelo
 *     cuando el idioma activo es inglés. El modelo devuelve este alias,
 *     y cerebro lo traduce al canónico antes de rutear.
 *   - `frases` son los ejemplos en inglés.
 *   - `confirm` es lo que responde el asistente en inglés.
 *   - Si falta `nombre_accion` para una acción, se usa el canónico en es
 *     (útil para acciones que no cambian, como pc_click).
 */
module.exports = {
  abrir_word:         { nombre_accion: "open_word",        frases: ["open Word", "launch Word", "start Word", "I need to write something"],                confirm: "Opening Word." },
  cerrar_word:        { nombre_accion: "close_word",       frases: ["close Word", "I'm done with the document"],                                            confirm: "Closing Word." },
  abrir_excel:        { nombre_accion: "open_excel",       frases: ["open Excel", "I need a spreadsheet", "launch Excel"],                                  confirm: "Opening Excel." },
  cerrar_excel:       { nombre_accion: "close_excel",      frases: ["close Excel", "I'm done with Excel"],                                                   confirm: "Closing Excel." },
  abrir_powerpoint:   { nombre_accion: "open_powerpoint",  frases: ["open PowerPoint", "I need to make a presentation"],                                     confirm: "Opening PowerPoint." },
  cerrar_powerpoint:  { nombre_accion: "close_powerpoint", frases: ["close the presentation"],                                                               confirm: "Closing PowerPoint." },
  abrir_notas:        { nombre_accion: "open_notepad",     frases: ["open Notepad", "open notes", "I need to write something down"],                         confirm: "Opening Notepad." },
  cerrar_notas:       { nombre_accion: "close_notepad",    frases: ["close Notepad", "close notes"],                                                         confirm: "Closing Notepad." },
  abrir_brave:        { nombre_accion: "open_brave",       frases: ["open Brave", "open Google", "I want to browse", "go online"],                          confirm: "Opening Brave." },
  cerrar_brave:       { nombre_accion: "close_brave",      frases: ["close the browser", "close Brave"],                                                    confirm: "Closing Brave." },
  abrir_chrome:       { nombre_accion: "open_chrome",      frases: ["open Chrome"],                                                                          confirm: "Opening Chrome." },
  cerrar_chrome:      { nombre_accion: "close_chrome",     frases: ["close Chrome"],                                                                         confirm: "Closing Chrome." },
  abrir_youtube:      { nombre_accion: "open_youtube",     frases: ["open YouTube", "I want to watch videos"],                                              confirm: "Opening YouTube." },
  abrir_whatsapp:     { nombre_accion: "open_whatsapp",    frases: ["open WhatsApp", "I want to send a message"],                                           confirm: "Opening WhatsApp." },
  abrir_calculadora:  { nombre_accion: "open_calculator",  frases: ["open the calculator", "I need to calculate something"],                                 confirm: "Opening the calculator." },
  cerrar_calculadora: { nombre_accion: "close_calculator", frases: ["close the calculator"],                                                                confirm: "Closing the calculator." },
  apagar_pc:          { nombre_accion: "shutdown_pc",      frases: ["shut down the computer", "turn off the PC", "I want to shut down Windows"],             confirm: "Shutting down the computer in 30 seconds." },
  no_apagar_pc:       { nombre_accion: "cancel_shutdown",  frases: ["don't shut down the PC", "cancel shutdown"],                                           confirm: "Shutdown cancelled." },
  abrir_vscode:       { nombre_accion: "open_vscode",      frases: ["open VS Code", "I want to code", "I need to write code"],                              confirm: "Opening VS Code." },
  cerrar_vscode:      { nombre_accion: "close_vscode",     frases: ["close VS Code"],                                                                       confirm: "Closing VS Code." },
  abrir_teams:        { nombre_accion: "open_teams",       frases: ["open Teams", "I have a meeting"],                                                       confirm: "Opening Teams." },
  cerrar_teams:       { nombre_accion: "close_teams",      frases: ["close Teams"],                                                                         confirm: "Closing Teams." },
  abrir_steam:        { nombre_accion: "open_steam",       frases: ["open Steam", "I want to play on Steam"],                                               confirm: "Opening Steam." },
  cerrar_steam:       { nombre_accion: "close_steam",      frases: ["close Steam"],                                                                         confirm: "Closing Steam." },
  abrir_epicgames:    { nombre_accion: "open_epic_games",  frases: ["open Epic Games", "open Epic"],                                                        confirm: "Opening Epic Games." },
  cerrar_epicgames:   { nombre_accion: "close_epic_games", frases: ["close Epic"],                                                                          confirm: "Closing Epic Games." },
  abrir_riotgames:    { nombre_accion: "open_riot_games",  frases: ["open Riot", "open League", "I want to play League"],                                    confirm: "Opening Riot Games." },
  cerrar_riotgames:   { nombre_accion: "close_riot_games", frases: ["close Riot", "close League"],                                                          confirm: "Closing Riot Games." },
  ejecutar_agente:    { nombre_accion: "run_agent",        frases: ["run the {agente} agent with the goal {objetivo}", "launch the {agente} agent", "ask the {agente} agent to {objetivo}"], confirm: "The agent is working on it." },
  crear_nota:         { nombre_accion: "create_note",      frases: ["take a note: {texto}", "note down {texto}", "save this note: {texto}"], confirm: "Note saved." },
  crear_recordatorio: { nombre_accion: "create_reminder",  frases: ["remind me {cuando} {texto}", "remind me to {texto} {cuando}", "remember to {texto} {cuando}"], confirm: "Okay, I'll remind you." },
  ver_mi_dia:         { nombre_accion: "show_my_day",      frases: ["show me my day", "what do I have pending", "summarize my day", "give me a day summary"], confirm: "Here's your day." },
  agendar_cita:       { nombre_accion: "schedule_appointment", frases: ["schedule an appointment with {texto}", "book a meeting with {texto}", "set up a meeting with {texto}", "I have an appointment with {texto}"], confirm: "Appointment scheduled." },
  crear_alerta:       { nombre_accion: "create_alert",     frases: ["create an alert for {texto}", "set an alert for {texto}", "alert me {cuando} {texto}", "set up an alert {texto}"], confirm: "Alert created." },
  consultar_agenda:   { nombre_accion: "check_agenda",     frases: ["what's on my agenda today", "what do I have today", "what do I have tomorrow", "what do I have this week", "what do I have this month", "show me my calendar"], confirm: "Here's your agenda." },
  consultar_notas:    { nombre_accion: "check_notes",      frases: ["what notes did I take today", "show me today's notes", "show me this week's notes", "what notes did I write this week"], confirm: "Here are your notes." },
  consultar_recordatorios: { nombre_accion: "check_reminders", frases: ["what reminders do I have this week", "show me this week's reminders", "what reminders do I have today"], confirm: "Here are your reminders." },
  cancelar_recordatorio: { nombre_accion: "cancel_reminder", frases: ["cancel the reminder about {texto}", "cancel my {texto} reminder", "don't remind me about {texto}"], confirm: "Reminder cancelled." },
  cancelar_cita:      { nombre_accion: "cancel_appointment", frases: ["cancel my appointment with {texto}", "cancel the meeting with {texto}", "delete the appointment with {texto}"], confirm: "Appointment cancelled." },
  borrar_nota:        { nombre_accion: "delete_note",      frases: ["delete the note about {texto}", "remove the note about {texto}", "erase my note about {texto}"], confirm: "Note deleted." },
  buscar_cerca:       { nombre_accion: "search_nearby",    frases: ["find restaurants nearby", "what's around here", "search places near me", "find {texto} nearby"], confirm: "Opening Google Maps with your location." },
  consultar_hora:     { nombre_accion: "check_time",       frases: ["what time is it", "tell me the time", "current time"], confirm: "This is the current time." },
  modo_xbox:          { nombre_accion: "game_mode",        frases: ["Xbox mode", "turn on game mode", "console mode", "don't interrupt me while I play"], confirm: "Game mode on." },
  salir_modo_xbox:    { nombre_accion: "exit_game_mode",   frases: ["turn off game mode", "exit Xbox mode", "leave console mode"], confirm: "Game mode off." },

  // Fase 2 — intelligence / memory.
  recordar_dato:      { nombre_accion: "remember_that",    frases: ["remember that {clave} is {valor}", "my name is {valor}", "save that {clave} is {valor}"], confirm: "I'll remember that." },
  consultar_memoria:  { nombre_accion: "recall_memory",    frases: ["what do you remember about {texto}", "what do you know about {texto}"], confirm: "Here's what I remember." },
  olvidar_dato:       { nombre_accion: "forget_that",      frases: ["forget {clave}", "forget that {clave} is {valor}"], confirm: "I forgot it." },
  guardar_contacto:   { nombre_accion: "save_contact",     frases: ["save {nombre} as a contact", "add {nombre} to contacts", "I want to add a new contact", "add a contact"], confirm: "Contact saved." },
  consultar_contactos: { nombre_accion: "list_contacts",   frases: ["show my contacts", "find the contact for {texto}", "who is {texto}"], confirm: "Here are your contacts." },
  eliminar_contacto:  { nombre_accion: "delete_contact",   frases: ["delete the contact for {nombre}", "remove the contact for {nombre}"], confirm: "Contact deleted." },
  consultar_notificaciones: { nombre_accion: "list_notifications", frases: ["show my notifications", "what notifications do I have", "do I have unread notifications"], confirm: "Here are your notifications." },
  marcar_notificaciones_leidas: { nombre_accion: "read_all_notifications", frases: ["mark all notifications as read", "I read all notifications"], confirm: "Notifications marked as read." },
  buscar_en_todo:     { nombre_accion: "search_everything", frases: ["search {texto} everywhere", "find {texto}", "search for {texto}"], confirm: "Here's what I found." },
  ver_historial:      { nombre_accion: "show_history",     frases: ["show my history", "what did I say before"], confirm: "Here's the history." },

  // Fase 4 — automations / routines.
  crear_rutina:       { nombre_accion: "create_routine", frases: ["create a daily routine at 08:00 to open notepad", "set up a routine every 30 minutes"], confirm: "Routine created." },
  ver_rutinas:        { nombre_accion: "show_routines",   frases: ["show my routines", "what routines do I have"], confirm: "Here are your routines." },
  ejecutar_rutina:    { nombre_accion: "run_routine",     frases: ["run the {nombre} routine", "launch the {nombre} routine"], confirm: "Routine completed." },

  // Productivity / Tasks: symbolic commands, never shell executables.
  tar_resumen:            { nombre_accion: "tasks_summary", frases: ["how are my tasks", "task summary", "how many pending tasks do I have"], confirm: "Here is your task summary." },
  tar_crear_espacio:      { nombre_accion: "create_space", frases: ["create a task space called project", "new space for my tasks"], confirm: "Space created." },
  tar_consultar_espacios: { nombre_accion: "list_spaces", frases: ["what task spaces do I have", "show my spaces"], confirm: "Here are your spaces." },
  tar_actualizar_espacio: { nombre_accion: "update_space", frases: ["rename the project space", "change the space deadline"], confirm: "Space updated." },
  tar_archivar_espacio:   { nombre_accion: "archive_space", frases: ["archive the project space", "archive without deleting"], confirm: "Space archived; nothing was deleted." },
  tar_eliminar_espacio:   { nombre_accion: "delete_space", frases: ["delete the project space", "remove the task space"], confirm: "Space deleted." },
  tar_crear_tarea:        { nombre_accion: "create_task", frases: ["create a task for tomorrow", "add a task in the project space"], confirm: "Task created." },
  tar_consultar_tareas:   { nombre_accion: "list_tasks", frases: ["what tasks are pending", "show me the tasks in the project space"], confirm: "Here are your tasks." },
  tar_actualizar_tarea:   { nombre_accion: "update_task", frases: ["set the report task priority to urgent", "move the task to the personal space"], confirm: "Task updated." },
  tar_completar_tarea:    { nombre_accion: "complete_task", frases: ["mark the report task as completed", "I finished the call Ana task"], confirm: "Task completed." },
  tar_eliminar_tarea:     { nombre_accion: "delete_task", frases: ["delete the report task", "remove that task"], confirm: "Task deleted." },
};