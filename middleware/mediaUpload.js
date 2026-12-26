import multer from 'multer';
import crypto from 'crypto';
import path from 'path';

const imageTypes = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const fileTypes = {
  ...imageTypes,
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/webm': '.webm',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

const storage = multer.diskStorage({
  destination: 'uploads',
  filename: (req, file, cb) => {
    const ext = fileTypes[file.mimetype] || path.extname(file.originalname).slice(0, 10) || '';
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

export const groupPictureUpload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) =>
    imageTypes[file.mimetype]
      ? cb(null, true)
      : cb(Object.assign(new Error('Use a JPG, PNG, WebP or GIF image.'), { status: 400 })),
}).single('picture');

export const messageAttachmentUpload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (req, file, cb) =>
    fileTypes[file.mimetype]
      ? cb(null, true)
      : cb(Object.assign(new Error('Unsupported file type. Allowed: images, PDF, docs, txt, zip, audio, video.'), { status: 400 })),
}).array('attachments', 5);
