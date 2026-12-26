import { Router } from 'express';
import auth from '../middleware/auth.js';
import { searchGifs } from '../controllers/gifController.js';

const r = Router();
r.get('/', auth, searchGifs);

export default r;
