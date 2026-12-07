import {Router} from 'express';
import {RUBRIC_VERSION,rubrics,scoreBands,assessmentLimitations} from '../lib/rubrics';
const router=Router();
router.get('/rubrics',(_req,res)=>res.json({version:RUBRIC_VERSION,modes:rubrics,bands:scoreBands,limitations:assessmentLimitations}));
export default router;
