# Terms and conditions for community plugins

**Version 1.0**

This is an English translation of `DISCLAIMER_PLUGINS.md`. The Spanish version
is the authoritative text read by the panel when you accept the terms.

---

## What community plugins are

Plugins are extensions that add functionality to Vexi. They can be created by
anyone, not only by the project maintainers.

Plugins not explicitly marked with `official` origin in Vexi's database are
considered **community plugins**. In the current flow, **every plugin installed
from the panel requires accepting these terms once per version, including those
marked as official**: the official/community label is shown in the Store but
does not currently waive the acceptance step.

## The project does not audit community plugins

The project **does not review, audit or guarantee** the behaviour, security or
intentions of community plugins. A community plugin is third-party code running
with the same privileges as Vexi itself, so it technically can:

- Run commands on your operating system.
- Read and write files.
- Make requests to the internet.
- Access data stored in Vexi's configuration.
- Read My Finances if it declares `finanzas:lectura`, or record expenses,
  income, goals and payments if it declares `finanzas:escritura` (the latter is
  privileged and is enabled with explicit confirmation in the panel).
- Send notices to the inbox, Windows and voice if it declares
  `notificaciones`. The plugin receives an `enviar()` facade, not direct access
  to the database or the inbox.

By installing a community plugin you take full responsibility for what it does.
If a plugin is defective, malicious or causes any kind of damage, responsibility
lies solely with you and the plugin author, never with the Vexi project or its
maintainers.

## Software "as is"

Vexi is distributed under the "as is" principle, without warranty of any kind,
express or implied, including but not limited to warranties of
merchantability, fitness for a particular purpose or non-infringement. In no
event shall the authors or copyright holders be liable for any claim, damage or
other liability, whether in an action of contract, tort or otherwise, arising
from, out of or in connection with the software or its use or other dealings
in it.

This clause is standard in any open-source license (MIT, Apache 2.0 or others)
and applies both to Vexi itself and to third-party plugins you install.

## Reporting and blocklist policy

If you detect a plugin behaving maliciously or dangerously:

1. Stop using it: uninstall it from the panel.
2. Report it through the project channels (public repository or maintainer
   email).
3. You can add it manually to the local blocklist from the panel (Blocked tab);
   while blocked, the Store marks it as such and will not let you install it.

This policy is offered in good faith. It does not replace professional legal
advice and does not make the project a guarantor of plugins it decides not to
block.

## Global acceptance and versioning

Acceptance is stored as a single row per version in the `plugins_terminos`
table (`TERMINOS_VERSION = "1.0"`). It applies to the whole installation, not
to each plugin separately: one acceptance per version is enough to install from
the panel, whether by ZIP or from the Store. If the terms version changes,
acceptance is requested again.

## Limitation for multiple users

Vexi's panel has no per-person accounts. On a machine shared by several people,
acceptance is recorded for the whole installation, not for each individual
user. If that is a problem for you, consider not installing community plugins
or managing access to the panel with other tools.

---

*By pressing "I accept" in the panel, you confirm that you have read and
accepted these terms in version 1.0.*
