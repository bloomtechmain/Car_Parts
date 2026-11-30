import multer from 'multer';

/**
 * multer 2.x with tight limits (F-13 / G-02 / G-03). The MIME type sent by the client is only a
 * first filter — the real check (magic bytes + re-encode) happens in r2Service.uploadFile.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 10, parts: 12, fieldSize: 10 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|webp|gif|heic|heif|avif)$/.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(Object.assign(new Error('Only image files are allowed'), { status: 400 }));
    }
  },
});

export default upload;
