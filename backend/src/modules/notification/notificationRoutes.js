import { Router } from "express";
import {
  listNotifications,
  readAll,
  readOne,
  saveSettings,
} from "./notificationController.js";

import { pushKey, removePush, savePush, testPush } from "./push.js";

const router = Router();

router.get("/", listNotifications);
router.post("/read-all", readAll);
router.get("/push", pushKey);
router.post("/push", savePush);
router.post("/push/remove", removePush);
router.post("/push/test", testPush);
router.patch("/settings", saveSettings);
router.patch("/:id/read", readOne);

export default router;
