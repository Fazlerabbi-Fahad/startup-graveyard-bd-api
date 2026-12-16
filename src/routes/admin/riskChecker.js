import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { riskConfigSchema } from '../../validation/riskChecker.js';
import { getAdminRiskChecker, saveRiskConfig } from '../../services/riskChecker.js';
import { revalidateRiskChecker } from '../../services/revalidate.js';

const router = Router();

router.get('/', async (req, res) => {
  res.json(await getAdminRiskChecker());
});

router.put('/', validate(riskConfigSchema), async (req, res) => {
  await saveRiskConfig(req.body);
  revalidateRiskChecker();
  res.json(await getAdminRiskChecker());
});

export default router;
