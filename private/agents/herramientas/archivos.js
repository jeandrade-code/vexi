const fs = require("node:fs");
const path = require("node:path");
const jaula = require("../jaula");
const secretos = require("../secretos");

// Los tests unitarios pueden invocar los handlers sin el servicio de
// respaldos inyectado: en ese caso la operación se ejecuta igual.
function _resp(ctx) {
    return ctx?.respaldos || { conResp: async (_ctx, _spec, fn) => fn() };
}

function _leerTexto(absoluta, maxBytes) {
    const stat = fs.statSync(absoluta);
    if (!stat.isFile()) throw new Error("No es un archivo.");
    if (stat.size > maxBytes) {
        throw new Error(`El archivo supera el límite de ${maxBytes} bytes.`);
    }
    const buf = fs.readFileSync(absoluta);
    if (buf.includes(0)) throw new Error("El archivo parece binario.");
    return buf.toString("utf8");
}

function _asegurarNoGit(absoluta) {
    const partes = absoluta.split(path.sep).map((p) => p.toLowerCase());
    if (partes.includes(".git")) {
        throw new Error("No se permite escribir dentro de .git con herramientas de archivos.");
    }
}

/**
 * Un symlink EN el destino (aunque cuelgue) apunta fuera del workspace:
 * escribir ahí escribe fuera. jaula.resolver resuelve el realpath del
 * PADRE, así que el link en el archivo final hay que rechazarlo aparte.
 */
function _rechazarSymlinkDestino(absoluta) {
    if (jaula.esSymlink(absoluta)) {
        throw new Error("La ruta de destino es un symlink; escribir ahí podría salir del workspace.");
    }
}

function _permitirLectura(ctx, absoluta, texto) {
    const relativa = path.relative(ctx.rutaTrabajo, absoluta).split(path.sep).join("/");
    const motivo = secretos.motivoBloqueo(relativa, texto, !!ctx.agente?.permite_datos_sensibles);
    if (motivo) throw new Error(motivo);
}

function listarCarpeta(ctx, args) {
    const ruta = args.ruta || ".";
    const absoluta = jaula.resolver(ctx.rutaTrabajo, ruta);
    const limite = Math.min(Number(args.limite) || 200, 1000);
    const entradas = fs.readdirSync(absoluta, { withFileTypes: true })
        .slice(0, limite)
        .map((e) => ({
            nombre: e.name,
            tipo: e.isDirectory() ? "carpeta" : "archivo",
        }));
    return JSON.stringify(entradas, null, 2);
}

function leerArchivo(ctx, args) {
    const absoluta = jaula.resolver(ctx.rutaTrabajo, args.ruta);
    const texto = _leerTexto(absoluta, ctx.maxBytesLectura);
    _permitirLectura(ctx, absoluta, texto);
    const lineas = texto.split(/\r?\n/);
    const desde = Math.max(1, Number(args.desde_linea) || 1);
    const hasta = Math.min(lineas.length, Number(args.hasta_linea) || lineas.length);
    const recorte = lineas.slice(desde - 1, hasta);
    return [
        `Archivo: ${args.ruta}`,
        `Líneas: ${desde}-${hasta} de ${lineas.length}`,
        "```",
        recorte.join("\n"),
        "```",
    ].join("\n");
}

function crearArchivo(ctx, args) {
    const absoluta = jaula.resolver(ctx.rutaTrabajo, args.ruta);
    _asegurarNoGit(absoluta);
    _rechazarSymlinkDestino(absoluta);

    // ADICIONAL: Verificar que el padre directo no es un symlink colgante
    // que apunte fuera del workspace. jaula.resolver ya hace realpath, pero
    // verificamos explícitamente el directorio padre.
    const padre = path.dirname(absoluta);
    if (jaula.esSymlink(padre)) {
        throw new Error("No se puede crear archivo: el directorio padre es un symlink que podría apuntar fuera del workspace.");
    }

    if (fs.existsSync(absoluta)) throw new Error("El archivo ya existe; usá editar_archivo.");
    return _resp(ctx).conResp(ctx, { ruta: args.ruta, accion: "crear_archivo", bytesAntes: null }, () => {
        fs.mkdirSync(path.dirname(absoluta), { recursive: true });
        fs.writeFileSync(absoluta, String(args.contenido ?? ""), "utf8");
        return `Archivo creado: ${args.ruta}`;
    });
}

/**
 * Variante de `buscar` adaptada al EOL real del archivo, para que un
 * modelo que busca con "\n" no falle sobre archivos CRLF de Windows.
 */
function _varianteBuscar(original, buscar) {
    const candidatas = [
        buscar,
        buscar.replace(/\r\n/g, "\n"),
        buscar.replace(/\r?\n/g, "\r\n"),
    ];
    for (const candidata of candidatas) {
        if (!candidata) continue;
        const partes = original.split(candidata);
        if (partes.length === 2) return { texto: candidata, partes };
    }
    return null;
}

function _eolDeArchivo(original) {
    return /\r\n/.test(original) ? "\r\n" : "\n";
}

function editarArchivo(ctx, args) {
    const absoluta = jaula.resolver(ctx.rutaTrabajo, args.ruta);
    _asegurarNoGit(absoluta);
    _rechazarSymlinkDestino(absoluta);
    if (!fs.existsSync(absoluta)) throw new Error("El archivo no existe.");
    const original = _leerTexto(absoluta, ctx.maxBytesLectura);
    const buscar = String(args.buscar ?? "");
    if (!buscar) throw new Error("Falta 'buscar'.");

    const hallado = _varianteBuscar(original, buscar);
    if (!hallado) {
        const ocurrencias = original.split(buscar).length - 1;
        throw new Error(
            `El texto a buscar debe aparecer exactamente una vez (aparece ${ocurrencias}).` +
            (/\n/.test(buscar) ? " Pista: el archivo usa otro fin de línea (CRLF/LF)." : "")
        );
    }

    // El reemplazo adopta el EOL del archivo para no mezclar estilos.
    let reemplazo = String(args.reemplazar ?? "");
    const eolArchivo = _eolDeArchivo(original);
    if (eolArchivo === "\r\n") reemplazo = reemplazo.replace(/\r?\n/g, "\r\n");

    const bytesAntes = fs.readFileSync(absoluta);
    return _resp(ctx).conResp(ctx, { ruta: args.ruta, accion: "editar_archivo", bytesAntes }, () => {
        fs.writeFileSync(absoluta, hallado.partes[0] + reemplazo + hallado.partes[1], "utf8");
        return `Archivo editado: ${args.ruta}`;
    });
}

function reescribirArchivo(ctx, args) {
    const absoluta = jaula.resolver(ctx.rutaTrabajo, args.ruta);
    _asegurarNoGit(absoluta);
    _rechazarSymlinkDestino(absoluta);
    const bytesAntes = fs.existsSync(absoluta) && fs.statSync(absoluta).isFile()
        ? fs.readFileSync(absoluta) : null;
    return _resp(ctx).conResp(ctx, { ruta: args.ruta, accion: "reescribir_archivo", bytesAntes }, () => {
        fs.mkdirSync(path.dirname(absoluta), { recursive: true });
        fs.writeFileSync(absoluta, String(args.contenido ?? ""), "utf8");
        return `Archivo reescrito: ${args.ruta}`;
    });
}

function moverArchivo(ctx, args) {
    const origen = jaula.resolver(ctx.rutaTrabajo, args.origen);
    const destino = jaula.resolver(ctx.rutaTrabajo, args.destino);
    _asegurarNoGit(origen);
    _asegurarNoGit(destino);
    _rechazarSymlinkDestino(destino);
    if (!fs.existsSync(origen)) throw new Error("El origen no existe.");
    if (fs.existsSync(destino)) throw new Error("El destino ya existe.");
    const bytesAntes = fs.readFileSync(origen);
    return _resp(ctx).conResp(ctx, {
        ruta: args.destino,
        accion: "mover_archivo",
        bytesAntes,
        metadatos: { origen: args.origen, destino: args.destino },
    }, () => {
        fs.mkdirSync(path.dirname(destino), { recursive: true });
        fs.renameSync(origen, destino);
        return `Movido: ${args.origen} -> ${args.destino}`;
    });
}

function borrarArchivo(ctx, args) {
    const absoluta = jaula.resolver(ctx.rutaTrabajo, args.ruta);
    _asegurarNoGit(absoluta);
    _rechazarSymlinkDestino(absoluta);
    if (!fs.existsSync(absoluta)) throw new Error("El archivo no existe.");
    if (fs.statSync(absoluta).isDirectory()) throw new Error("Usá borrar solo en archivos.");
    const bytesAntes = fs.readFileSync(absoluta);
    return _resp(ctx).conResp(ctx, { ruta: args.ruta, accion: "borrar_archivo", bytesAntes }, () => {
        fs.unlinkSync(absoluta);
        return `Archivo borrado: ${args.ruta}`;
    });
}

module.exports = { listarCarpeta, leerArchivo, crearArchivo, editarArchivo, reescribirArchivo, moverArchivo, borrarArchivo };
