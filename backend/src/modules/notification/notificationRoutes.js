import { Router } from "express";
import {
  listNotifications,
  readAll,
  readOne,
  saveSettings,
} from "./notificationController.js";

const router = Router();

router.get("/", listNotifications);
router.post("/read-all", readAll);
router.patch("/settings", saveSettings);
router.patch("/:id/read", readOne);

export default router;
