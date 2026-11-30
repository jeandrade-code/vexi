# Términos y condiciones de uso de plugins de comunidad

**Versión 1.0**

---

## Qué son los plugins de comunidad

Los plugins son extensiones que agregan funcionalidad a Vexi. Pueden
ser creados por cualquier persona, no solo por los mantenedores del
proyecto.

Se consideran **plugins de comunidad** todos los que no estén
explícitamente marcados con origen `oficial` en la base de datos de
Vexi. En el flujo actual, **todos los plugins que se instalan desde el
panel requieren aceptar estos términos una vez por versión, incluidos
los marcados como oficiales**: la etiqueta oficial/comunidad se muestra
en la Tienda pero hoy no exime del paso.

## El proyecto no audita los plugins de comunidad

El proyecto **no revisa, no audita y no garantiza** el funcionamiento,
la seguridad ni las intenciones de los plugins de comunidad. Un plugin
de comunidad es código de terceros que se ejecuta con los mismos
privilegios que Vexi mismo, y por lo tanto tiene la capacidad
técnica de:

- Ejecutar comandos en tu sistema operativo.
- Leer y escribir archivos.
- Hacer peticiones a internet.
- Acceder a los datos almacenados en la configuración de Vexi.
- Consultar Mis Finanzas si declara `finanzas:lectura`, o registrar
  gastos, ingresos, metas y pagos si declara `finanzas:escritura`
  (este último permiso es privilegiado y se habilita con confirmación
  explícita en el panel).
- Enviar avisos a la bandeja, Windows y voz si declara `notificaciones`.
  El plugin recibe una fachada con `enviar()`, no acceso directo a la base
  de datos ni a la bandeja.

Al instalar un plugin de comunidad, vos asumís el riesgo completo de lo
que ese plugin haga. Si el plugin resulta defectuoso, malicioso o causa
daño de cualquier tipo, la responsabilidad es exclusivamente tuya y del
autor del plugin, nunca del proyecto Vexi ni de sus mantenedores.

## Software "tal cual" (as is)

Vexi se distribuye bajo el principio de software "tal cual", sin
garantía de ningún tipo, expresa o implícita, incluyendo —sin limitarse
a— garantías de comerciabilidad, adecuación para un propósito
particular o no infracción. En ningún caso los autores o titulares del
copyright serán responsables de ninguna reclamación, daño u otra
responsabilidad, ya sea en una acción contractual, agravio o de otro
tipo, derivada de o en conexión con el software o su uso u otras
operaciones en el mismo.

Esta cláusula es estándar en cualquier licencia de código abierto
(MIT, Apache 2.0 u otras) y aplica tanto al propio Vexi como a los
plugins de terceros que instales.

## Política de reporte y bloqueo

Si detectás un plugin que se comporta de forma maliciosa o peligrosa:

1. No lo sigas usando: desinstalalo desde el panel.
2. Reportalo (por los canales del proyecto: repositorio público o
   email del mantenedor).
3. Podés agregarlo manualmente a la lista de bloqueo local desde el
   panel (pestaña Bloqueados); mientras esté bloqueado, la Tienda lo
   marca como tal y no permite instalarlo.

Esta política es de buena fe. No sustituye asesoría legal profesional
y no implica que el proyecto se convierta en garante de los plugins
que decide no bloquear.

## Aceptación global y versionado

La aceptación se guarda como una única fila por versión en la tabla
`plugins_terminos` (`TERMINOS_VERSION = "1.0"`). Aplica a toda la
instalación, no a cada plugin por separado: alcanza con aceptar una vez
por versión para instalar desde el panel, ya sea por ZIP o desde la
Tienda. Si se cambia la versión de estos términos, vuelve a pedirse la
aceptación.

## Limitación sobre múltiples usuarios

El panel de Vexi no tiene un sistema de cuentas por persona. En un
mismo equipo donde varias personas usan Vexi, esta aceptación queda
registrada a nivel de la instalación completa, no de cada usuario
individual. Si eso te representa un problema, considerá no instalar
plugins de comunidad o gestionar el acceso al panel con otras
herramientas.

---

*Al presionar "Acepto" en el panel, confirmás que leíste y aceptás
estos términos en su versión 1.0.*