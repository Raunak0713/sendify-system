import "server-only";
import { Sendify } from "sendify/server";
import { projectId, sandboxOrigin, sendKey } from "@/sandbox/config.mjs";

export const sendify = new Sendify(sendKey, projectId, {
  baseUrl: sandboxOrigin(),
  // Plain HTTP is accepted only for this computer.
  allowInsecureLoopback: true,
});
