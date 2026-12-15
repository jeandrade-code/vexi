/**
 * Subidas del panel. Las voces Piper son archivos grandes: se escriben a
 * disco en un directorio temporal en vez de mantener dos buffers de hasta
 * 150 MB en memoria por request.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const multer = require("multer");

function crearUploadVoz(destino) {
    fs.mkdirSync(destino, { recursive: true });
    return multer({
        storage: multer.diskStorage({
            destination: (_req, _file, cb) => cb(null, destino),
            filename: (_req, file, cb) => {
                const extension = path.extname(file.originalname || "").slice(0, 10);
                cb(null, `${Date.now()}-${crypto.randomUUID()}${extension}`);
            },
        }),
        limits: {
            fileSize: 150 * 1024 * 1024,
            files: 2,
            fields: 10,
            parts: 20,
        },
    });
}

module.exports = { crearUploadVoz };
