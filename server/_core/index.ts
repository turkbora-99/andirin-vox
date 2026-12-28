import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createCorsMiddleware, trustedExpoWebOrigins } from "./cors";
import { clearLegacySessionCookie } from "./cookies";
import {
  attachWanSignaling,
  registerWanRelayRoute,
  registerWanTurnCredentialsRoute,
  WanRoomRegistry,
} from "./wanSignaling";

async function startServer() {
  const app = express();
  const server = createServer(app);

  const allowedWanOrigins = (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const wanOptions = { allowedOrigins: allowedWanOrigins };
  const wanRoomRegistry = new WanRoomRegistry();
  app.use(
    createCorsMiddleware(
      new Set([...trustedExpoWebOrigins(), ...allowedWanOrigins]),
    ),
  );
  app.use(clearLegacySessionCookie());

  registerWanTurnCredentialsRoute(app, wanRoomRegistry, wanOptions);
  const closeWanRelayRoute = registerWanRelayRoute(
    app,
    wanRoomRegistry,
    wanOptions,
  );
  server.once("close", closeWanRelayRoute);

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  registerStorageProxy(app);
  registerOAuthRoutes(app);

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  const closeWanSignaling = attachWanSignaling(
    server,
    wanRoomRegistry,
    wanOptions,
  );
  server.once("close", closeWanSignaling);

  const port = parseInt(process.env.PORT || "3000");
  server.listen(port, () => {
    console.log("[api] server listening");
  });
}

startServer().catch(() => {
  console.error("[api] server failed to start");
});
