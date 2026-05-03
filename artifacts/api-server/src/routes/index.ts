import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import chatRouter from "./chat";
import assetsRouter from "./assets";
import usageRouter from "./usage";
import adminRouter from "./admin";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(chatRouter);
router.use(assetsRouter);
router.use(usageRouter);
router.use(adminRouter);

export default router;
