import { Router, type IRouter } from "express";
import healthRouter from "./health";
import webRouter from "./web";
import twilioRouter from "./twilio";

const router: IRouter = Router();

router.use(healthRouter);
// Montar antes del router de Twilio: este último aplica la guardia de firma
// globalmente a todas las rutas que aparecen después de ella.
router.use(webRouter);
router.use(twilioRouter);

export default router;
