import multer from 'multer';
import crypto from 'crypto';
const types = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
export default multer({
  storage: multer.diskStorage({
    destination: 'uploads',
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + types[file.mimetype]),
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) =>
    types[file.mimetype] ? cb(null, true) : cb(Object.assign(new Error('Use a JPG, PNG or WebP image.'), { status: 400 })),
}).single('profilePicture');
