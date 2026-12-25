import express from "express";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHmac } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import WebSocket from "ws";
import {
  attachWanSignaling,
  registerWanTurnCredentialsRoute,
  WanRoomRegistry,
} from "../server/_core/wanSignaling";

const ROOM_A = "a".repeat(64);
const ROOM_B = "b".repeat(64);
const PROOF_A = "c".repeat(64);
const PROOF_WRONG = "d".repeat(64);
const ORIGIN = "https://vox.example.test";
const SECRET = "test-only-secret-not-for-production";
const TURN_URL = "turn:turn.example.test:3478?transport=udp";

function makeMessage(socket: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    socket.once("message", (data) => {
      try {
        resolve(JSON.parse(data.toString()) as Record<string, unknown>);
      } catch (error) {
        reject(error);
      }
    });
  });
}

function makeBinaryMessage(socket: WebSocket): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    socket.once("message", (data, isBinary) => {
      if (!isBinary) {
        reject(new Error("expected a binary frame"));
        return;
      }
      resolve(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
    });
  });
}

function expectNoMessage(socket: WebSocket, milliseconds = 75): Promise<void> {
  return new Promise((resolve, reject) => {
    const onMessage = () => {
      clearTimeout(timer);
      socket.off("message", onMessage);
      reject(new Error("received an unexpected message"));
    };
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      resolve();
    }, milliseconds);
    socket.on("message", onMessage);
  });
}

function expectNoBinaryMessage(socket: WebSocket, milliseconds = 75): Promise<void> {
  return new Promise((resolve, reject) => {
    const onMessage = (_data: WebSocket.RawData, isBinary: boolean) => {
      if (!isBinary) return;
      clearTimeout(timer);
      socket.off("message", onMessage);
      reject(new Error("received an unexpected binary message"));
    };
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      resolve();
    }, milliseconds);
    socket.on("message", onMessage);
  });
}

async function listen(options: { ttl?: number; configureTurn?: boolean; trustedProxyAddresses?: string[] } = {}) {
  const app = express();
  const server = createServer(app);
  const registry = new WanRoomRegistry();
  const configureTurn = options.configureTurn ?? true;
  registerWanTurnCredentialsRoute(app, registry, {
    allowedOrigins: [ORIGIN],
    trustedProxyAddresses: options.trustedProxyAddresses,
    turnSharedSecret: configureTurn ? SECRET : "",
    turnUrls: configureTurn ? [TURN_URL] : [],
    turnTtlSeconds: options.ttl ?? 120,
  });
  const cleanup = attachWanSignaling(server, registry, {
    allowedOrigins: [ORIGIN],
    trustedProxyAddresses: options.trustedProxyAddresses,
  });
  server.once("close", cleanup);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("missing test server port");
  return {
    server,
    base: `http://127.0.0.1:${address.port}`,
    ws: `ws://127.0.0.1:${address.port}/api/wan-signaling`,
  };
}

const activeServers: ReturnType<typeof createServer>[] = [];
const activeSockets: WebSocket[] = [];
afterEach(async () => {
  await Promise.all(
    activeSockets.splice(0).map(
      (socket) =>
        new Promise<void>((resolve) => {
          if (socket.readyState === WebSocket.CLOSED) {
            resolve();
            return;
          }
          socket.once("close", () => resolve());
          if (socket.readyState === WebSocket.OPEN) socket.close();
          else socket.terminate();
        }),
    ),
  );
  await Promise.all(
    activeServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
});

function openSocket(url: string): Promise<WebSocket> {
  const socket = new WebSocket(url, { headers: { Origin: ORIGIN } });
  return once(socket, "open").then(() => {
    activeSockets.push(socket);
    return socket;
  });
}

function sendJoin(
  socket: WebSocket,
  roomId: string,
  peerId: string,
  roomProof = PROOF_A,
): Promise<Record<string, unknown>> {
  const response = makeMessage(socket);
  socket.send(JSON.stringify({ type: "join", roomId, peerId, roomProof }));
  return response;
}

async function turnRequest(
  base: string,
  body: Record<string, unknown>,
  origin = ORIGIN,
  xRealIp?: string,
): Promise<Response> {
  return fetch(`${base}/api/wan/turn-credentials`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, ...(xRealIp ? { "x-real-ip": xRealIp } : {}) },
    body: JSON.stringify(body),
  });
}

it("joins two peers with the same proof and relays SDP only within their room", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);
  const first = await openSocket(endpoint.ws);
  const second = await openSocket(endpoint.ws);

  expect(await sendJoin(first, ROOM_A, "station-1")).toMatchObject({
    type: "joined",
    peers: [],
    relayProtocol: "andirinvox-radio-packet-v1",
    maxPacketBytes: 1200,
  });
  const firstNotice = makeMessage(first);
  expect(await sendJoin(second, ROOM_A, "station-2")).toMatchObject({
    type: "joined",
    peers: ["station-1"],
  });
  expect(await firstNotice).toMatchObject({
    type: "peer-joined",
    peerId: "station-2",
  });

  const relayed = makeMessage(second);
  first.send(
    JSON.stringify({
      type: "offer",
      roomId: ROOM_A,
      to: "station-2",
      payload: { type: "offer", sdp: "v=0\\r\\n" },
    }),
  );
  expect(await relayed).toMatchObject({
    type: "offer",
    roomId: ROOM_A,
    from: "station-1",
    payload: { type: "offer", sdp: "v=0\\r\\n" },
  });

  const rejected = makeMessage(first);
  first.send(
    JSON.stringify({
      type: "offer",
      roomId: ROOM_B,
      to: "station-2",
      payload: { type: "offer", sdp: "v=0\\r\\n" },
    }),
  );
  expect(await rejected).toMatchObject({
    type: "error",
    error: "invalid_route",
  });
  first.close();
  second.close();
});

it("relays opaque binary packets only to joined members of the same room", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);
  const sender = await openSocket(endpoint.ws);
  const recipient = await openSocket(endpoint.ws);
  const otherRoomSender = await openSocket(endpoint.ws);
  const otherRoomRecipient = await openSocket(endpoint.ws);
  const unjoined = await openSocket(endpoint.ws);

  const senderJoin = await sendJoin(sender, ROOM_A, "station-a1");
  const recipientJoin = await sendJoin(recipient, ROOM_A, "station-a2");
  expect(senderJoin).toMatchObject({
    type: "joined",
    relayProtocol: "andirinvox-radio-packet-v1",
    maxPacketBytes: 1200,
  });
  expect(recipientJoin).toMatchObject({
    type: "joined",
    relayProtocol: "andirinvox-radio-packet-v1",
    maxPacketBytes: 1200,
  });
  await sendJoin(otherRoomSender, ROOM_B, "station-b1");
  await sendJoin(otherRoomRecipient, ROOM_B, "station-b2");

  const packet = Buffer.from(
    Array.from({ length: 1200 }, (_, index) => index % 256),
  );
  const receivedPacket = makeBinaryMessage(recipient);
  const noCrossRoomPacket = expectNoMessage(otherRoomRecipient);
  sender.send(packet, { binary: true });
  expect(await receivedPacket).toEqual(packet);
  await noCrossRoomPacket;

  const ownRoomPacket = makeBinaryMessage(otherRoomRecipient);
  const noDeliveryToRoomA = expectNoMessage(recipient);
  otherRoomSender.send(Buffer.from([0, 255, 17, 128]), { binary: true });
  expect(await ownRoomPacket).toEqual(Buffer.from([0, 255, 17, 128]));
  await noDeliveryToRoomA;

  const unjoinedClose = once(unjoined, "close");
  unjoined.send(Buffer.from([1, 2, 3]), { binary: true });
  await unjoinedClose;

  const recipientNoOversize = expectNoBinaryMessage(recipient);
  const senderClose = once(sender, "close");
  sender.send(Buffer.alloc(1201, 7), { binary: true });
  await senderClose;
  await recipientNoOversize;
});

it("requires an active joined peer and matching proof for short-lived TURN credentials", async () => {
  const endpoint = await listen({ ttl: 90 });
  activeServers.push(endpoint.server);

  expect(
    (
      await turnRequest(endpoint.base, {
        roomId: ROOM_A,
        roomProof: PROOF_A,
        peerId: "station-1",
      })
    ).status,
  ).toBe(403);

  const first = await openSocket(endpoint.ws);
  expect(await sendJoin(first, ROOM_A, "station-1")).toMatchObject({
    type: "joined",
  });

  const body = { roomId: ROOM_A, roomProof: PROOF_A, peerId: "station-1" };
  const response = await turnRequest(endpoint.base, body);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const credentials = (await response.json()) as {
    iceServers: Array<{ urls: string[]; username: string; credential: string }>;
    ttlSeconds: number;
  };
  const [expires, roomId, peerId] =
    credentials.iceServers[0].username.split(":");
  expect(roomId).toBe(ROOM_A);
  expect(peerId).toBe("station-1");
  expect(Number(expires)).toBeGreaterThan(Math.floor(Date.now() / 1000));
  expect(credentials.ttlSeconds).toBe(90);
  expect(credentials.iceServers[0].urls).toEqual([TURN_URL]);
  expect(credentials.iceServers[0].credential).toBe(
    createHmac("sha1", SECRET)
      .update(credentials.iceServers[0].username)
      .digest("base64"),
  );
  expect(JSON.stringify(credentials)).not.toContain(PROOF_A);

  expect(
    (await turnRequest(endpoint.base, { ...body, roomProof: PROOF_WRONG }))
      .status,
  ).toBe(403);
  expect(
    (await turnRequest(endpoint.base, { ...body, peerId: "station-2" })).status,
  ).toBe(403);
  first.close();
});

it("does not allow a mismatched proof to join an existing room", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);
  const first = await openSocket(endpoint.ws);
  const second = await openSocket(endpoint.ws);

  expect(await sendJoin(first, ROOM_A, "station-1", PROOF_A)).toMatchObject({
    type: "joined",
  });
  const denied = await sendJoin(second, ROOM_A, "station-2", PROOF_WRONG);
  expect(denied).toMatchObject({ type: "error", error: "invalid_join" });
  await once(second, "close");
  first.close();
});

it("rejects extra fields, raw radio-key fields, and invalid signaling join schemas", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);

  const extra = await turnRequest(endpoint.base, {
    roomId: ROOM_A,
    roomProof: PROOF_A,
    peerId: "station-1",
    channelKey: "raw-radio-key-must-not-be-accepted",
  });
  expect(extra.status).toBe(400);

  const socket = await openSocket(endpoint.ws);
  const response = makeMessage(socket);
  socket.send(
    JSON.stringify({
      type: "join",
      roomId: ROOM_A,
      peerId: "station-1",
      roomProof: PROOF_A,
      radioKey: "raw-radio-key-must-not-be-accepted",
    }),
  );
  expect(await response).toMatchObject({
    type: "error",
    error: "invalid_join",
  });
  await once(socket, "close");
});

it("rejects unlisted origins, missing TURN configuration, and excess requests per IP", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);
  const unlisted = await turnRequest(
    endpoint.base,
    {
      roomId: ROOM_A,
      roomProof: PROOF_A,
      peerId: "station-1",
    },
    "https://attacker.example",
  );
  expect(unlisted.status).toBe(403);

  const socket = new WebSocket(endpoint.ws, {
    headers: { Origin: "https://attacker.example" },
  });
  await expect(once(socket, "open")).rejects.toBeDefined();

  const unconfigured = await listen({ configureTurn: false });
  activeServers.push(unconfigured.server);
  expect(
    (
      await turnRequest(unconfigured.base, {
        roomId: ROOM_A,
        roomProof: PROOF_A,
        peerId: "station-1",
      })
    ).status,
  ).toBe(503);

  const statuses: number[] = [];
  for (let i = 0; i < 31; i += 1) {
    const result = await turnRequest(
      endpoint.base,
      {
        roomId: ROOM_A,
        roomProof: PROOF_A,
        peerId: "station-1",
      },
      ORIGIN,
    );
    statuses.push(result.status);
  }
  expect(statuses.slice(0, 30).every((status) => status !== 429)).toBe(true);
  expect(statuses[30]).toBe(429);
});

it("ignores forged forwarded IPs and separates rate limits only behind a trusted proxy", async () => {
  const direct = await listen();
  activeServers.push(direct.server);
  const body = { roomId: ROOM_A, roomProof: PROOF_A, peerId: "station-1" };
  const forgedStatuses: number[] = [];
  for (let i = 0; i < 31; i += 1) {
    const result = await turnRequest(direct.base, body, ORIGIN, `198.51.100.${i + 1}`);
    forgedStatuses.push(result.status);
  }
  expect(forgedStatuses[30]).toBe(429);

  const proxied = await listen({ trustedProxyAddresses: ["127.0.0.1"] });
  activeServers.push(proxied.server);
  const separateStatuses: number[] = [];
  for (let i = 0; i < 31; i += 1) {
    const sourceIp = i % 2 === 0 ? "198.51.100.10" : "198.51.100.11";
    const result = await turnRequest(proxied.base, body, ORIGIN, sourceIp);
    separateStatuses.push(result.status);
  }
  expect(separateStatuses.every((status) => status !== 429)).toBe(true);
});

it("caps signaling rooms at eight total peers", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);
  const sockets: WebSocket[] = [];
  for (let index = 0; index < 9; index += 1) {
    const socket = await openSocket(endpoint.ws);
    sockets.push(socket);
    const joined = await sendJoin(socket, ROOM_A, `peer-${index}`);
    if (index < 8) expect(joined.type).toBe("joined");
    else expect(joined).toMatchObject({ type: "error", error: "room_full" });
  }
});
