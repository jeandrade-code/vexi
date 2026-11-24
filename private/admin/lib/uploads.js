const multer = require("multer");

const uploadVoz = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 200 * 1024 * 1024 },
});

module.exports = { uploadVoz };
