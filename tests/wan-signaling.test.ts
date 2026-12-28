import express from "express";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHmac } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import WebSocket from "ws";
import {
  attachWanSignaling,
  registerWanRelayRoute,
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

function expectNoBinaryMessage(
  socket: WebSocket,
  milliseconds = 75,
): Promise<void> {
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

async function listen(
  options: {
    ttl?: number;
    configureTurn?: boolean;
    trustedProxyAddresses?: string[];
    now?: () => number;
  } = {},
) {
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
  const closeRelayRoute = registerWanRelayRoute(app, registry, {
    allowedOrigins: [ORIGIN],
    trustedProxyAddresses: options.trustedProxyAddresses,
    now: options.now,
  });
  server.once("close", closeRelayRoute);
  const cleanup = attachWanSignaling(server, registry, {
    allowedOrigins: [ORIGIN],
    trustedProxyAddresses: options.trustedProxyAddresses,
    now: options.now,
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
    headers: {
      "content-type": "application/json",
      origin,
      ...(xRealIp ? { "x-real-ip": xRealIp } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function relayRequest(
  base: string,
  body: Record<string, unknown>,
  token?: string,
  origin?: string,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(`${base}/api/wan-relay`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(origin ? { origin } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
}

async function httpJoin(
  base: string,
  roomId: string,
  peerId: string,
  roomProof = PROOF_A,
  origin?: string,
): Promise<{ response: Response; body: Record<string, unknown> }> {
  const response = await relayRequest(
    base,
    { type: "join", roomId, peerId, roomProof },
    undefined,
    origin,
  );
  return { response, body: (await response.json()) as Record<string, unknown> };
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
    const result = await turnRequest(
      direct.base,
      body,
      ORIGIN,
      `198.51.100.${i + 1}`,
    );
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

it("relays byte-identical packets both ways between WSS and HTTP and shares peer events", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);
  const httpPeer = await httpJoin(endpoint.base, ROOM_A, "http-peer");
  expect(httpPeer.response.status).toBe(200);
  expect(httpPeer.response.headers.get("cache-control")).toBe("no-store");
  expect(httpPeer.body).toMatchObject({
    type: "joined",
    peers: [],
    relayProtocol: "andirinvox-radio-packet-v1",
    maxPacketBytes: 1200,
  });
  const token = httpPeer.body.sessionToken as string;
  expect(token).toMatch(/^[0-9a-f]{64}$/);

  const socket = await openSocket(endpoint.ws);
  expect(await sendJoin(socket, ROOM_A, "ws-peer")).toMatchObject({
    type: "joined",
    peers: ["http-peer"],
  });
  const joinedNotice = await relayRequest(
    endpoint.base,
    { type: "poll", roomId: ROOM_A, peerId: "http-peer" },
    token,
  );
  expect(await joinedNotice.json()).toEqual({
    events: [{ type: "peer-joined", roomId: ROOM_A, peerId: "ws-peer" }],
  });

  const packetFromWs = Buffer.from(
    Array.from({ length: 1200 }, (_, i) => (i * 17) % 256),
  );
  const pendingPacket = relayRequest(
    endpoint.base,
    { type: "poll", roomId: ROOM_A, peerId: "http-peer" },
    token,
  );
  socket.send(packetFromWs, { binary: true });
  const wsDelivery = await pendingPacket;
  expect(wsDelivery.headers.get("cache-control")).toBe("no-store");
  expect(await wsDelivery.json()).toEqual({
    events: [{ type: "packet", data: packetFromWs.toString("base64") }],
  });

  const packetFromHttp = Buffer.from([0, 255, 17, 128, 42]);
  const wsPacket = makeBinaryMessage(socket);
  const sent = await relayRequest(
    endpoint.base,
    {
      type: "send",
      roomId: ROOM_A,
      peerId: "http-peer",
      packets: [packetFromHttp.toString("base64")],
    },
    token,
  );
  expect(sent.status).toBe(200);
  expect(sent.headers.get("cache-control")).toBe("no-store");
  expect(await wsPacket).toEqual(packetFromHttp);
});

it("shares room proof and token validation, isolates rooms, and enforces Origin only when present", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);
  const first = await httpJoin(endpoint.base, ROOM_A, "http-a");
  expect(first.response.status).toBe(200);
  const token = first.body.sessionToken as string;
  expect(
    (await httpJoin(endpoint.base, ROOM_A, "wrong-proof", PROOF_WRONG)).response
      .status,
  ).toBe(403);
  expect(
    (
      await relayRequest(
        endpoint.base,
        { type: "poll", roomId: ROOM_A, peerId: "http-a" },
        "0".repeat(64),
      )
    ).status,
  ).toBe(401);
  expect(
    (
      await httpJoin(
        endpoint.base,
        ROOM_A,
        "origin-denied",
        PROOF_A,
        "https://attacker.example",
      )
    ).response.status,
  ).toBe(403);
  const otherRoom = await httpJoin(endpoint.base, ROOM_B, "http-b");
  expect(otherRoom.response.status).toBe(200);

  const unrelatedPollController = new AbortController();
  const unrelatedPoll = relayRequest(
    endpoint.base,
    { type: "poll", roomId: ROOM_B, peerId: "http-b" },
    otherRoom.body.sessionToken as string,
    undefined,
    unrelatedPollController.signal,
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  const overlappingPoll = await relayRequest(
    endpoint.base,
    { type: "poll", roomId: ROOM_B, peerId: "http-b" },
    otherRoom.body.sessionToken as string,
  );
  expect(overlappingPoll.status).toBe(409);
  expect(overlappingPoll.headers.get("cache-control")).toBe("no-store");
  const send = await relayRequest(
    endpoint.base,
    {
      type: "send",
      roomId: ROOM_A,
      peerId: "http-a",
      packets: [Buffer.from([1, 2, 3]).toString("base64")],
    },
    token,
  );
  expect(send.status).toBe(200);
  unrelatedPollController.abort();
  await expect(unrelatedPoll).rejects.toBeDefined();
  const peerInOtherRoom = await openSocket(endpoint.ws);
  expect((await sendJoin(peerInOtherRoom, ROOM_B, "ws-b")).type).toBe("joined");
  const resumedPoll = await relayRequest(
    endpoint.base,
    { type: "poll", roomId: ROOM_B, peerId: "http-b" },
    otherRoom.body.sessionToken as string,
  );
  expect(await resumedPoll.json()).toEqual({
    events: [{ type: "peer-joined", roomId: ROOM_B, peerId: "ws-b" }],
  });
  const stillActive = await relayRequest(
    endpoint.base,
    {
      type: "send",
      roomId: ROOM_A,
      peerId: "http-a",
      packets: [Buffer.from([4]).toString("base64")],
    },
    token,
  );
  expect(stillActive.status).toBe(200);
});

it("rejects invalid and oversized HTTP packet batches and route bodies", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);
  const joined = await httpJoin(endpoint.base, ROOM_A, "http-peer");
  const token = joined.body.sessionToken as string;
  const send = (packets: unknown[]) =>
    relayRequest(
      endpoint.base,
      { type: "send", roomId: ROOM_A, peerId: "http-peer", packets },
      token,
    );
  expect((await send(["%%%"])).status).toBe(400);
  expect((await send([Buffer.alloc(1201).toString("base64")])).status).toBe(
    400,
  );
  expect(
    (
      await send(
        Array.from({ length: 9 }, () => Buffer.from([1]).toString("base64")),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await relayRequest(
        endpoint.base,
        { type: "poll", roomId: ROOM_A, peerId: "http-peer", extra: true },
        token,
      )
    ).status,
  ).toBe(400);
  const oversized = await fetch(`${endpoint.base}/api/wan-relay`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "join",
      roomId: ROOM_A,
      peerId: "huge",
      roomProof: PROOF_A,
      extra: "x".repeat(40_000),
    }),
  });
  expect(oversized.status).toBe(413);
  expect(oversized.headers.get("cache-control")).toBe("no-store");
});

it("caps mixed-transport room membership at eight peers", async () => {
  const endpoint = await listen();
  activeServers.push(endpoint.server);
  for (let index = 0; index < 4; index += 1) {
    const result = await httpJoin(endpoint.base, ROOM_A, `http-${index}`);
    expect(result.response.status).toBe(200);
  }
  const sockets: WebSocket[] = [];
  for (let index = 0; index < 4; index += 1) {
    const socket = await openSocket(endpoint.ws);
    sockets.push(socket);
    expect((await sendJoin(socket, ROOM_A, `ws-${index}`)).type).toBe("joined");
  }
  const full = await httpJoin(endpoint.base, ROOM_A, "ninth-peer");
  expect(full.response.status).toBe(409);
  expect(full.body).toMatchObject({ error: "room_full" });
});

it("clears session membership on leave and expiry and removes slow HTTP queues", async () => {
  let clock = 1_000_000;
  const endpoint = await listen({ now: () => clock });
  activeServers.push(endpoint.server);
  const watcher = await openSocket(endpoint.ws);
  expect((await sendJoin(watcher, ROOM_A, "watcher")).type).toBe("joined");

  const leaveJoin = await httpJoin(endpoint.base, ROOM_A, "leaver");
  const leaveToken = leaveJoin.body.sessionToken as string;
  expect(await makeMessage(watcher)).toMatchObject({
    type: "peer-joined",
    peerId: "leaver",
  });
  const leftNotice = makeMessage(watcher);
  const leave = await relayRequest(
    endpoint.base,
    { type: "leave", roomId: ROOM_A, peerId: "leaver" },
    leaveToken,
  );
  expect(leave.status).toBe(200);
  expect(leave.headers.get("cache-control")).toBe("no-store");
  expect(await leftNotice).toMatchObject({
    type: "peer-left",
    peerId: "leaver",
  });
  expect(
    (
      await relayRequest(
        endpoint.base,
        { type: "poll", roomId: ROOM_A, peerId: "leaver" },
        leaveToken,
      )
    ).status,
  ).toBe(401);

  const expiring = await httpJoin(endpoint.base, ROOM_A, "expiring");
  expect(await makeMessage(watcher)).toMatchObject({
    type: "peer-joined",
    peerId: "expiring",
  });
  const expiryNotice = makeMessage(watcher);
  clock += 46_000;
  const expired = await relayRequest(
    endpoint.base,
    { type: "poll", roomId: ROOM_A, peerId: "expiring" },
    expiring.body.sessionToken as string,
  );
  expect(expired.status).toBe(401);
  expect(await expiryNotice).toMatchObject({
    type: "peer-left",
    peerId: "expiring",
  });

  // Use a fresh clock window: the non-polling recipient's bounded queue overflows and
  // is removed rather than retaining offline packets.
  clock += 60_000;
  const slowJoinedNotice = makeMessage(watcher);
  const slow = await httpJoin(endpoint.base, ROOM_A, "slow");
  const slowToken = slow.body.sessionToken as string;
  expect(await slowJoinedNotice).toMatchObject({
    type: "peer-joined",
    peerId: "slow",
  });
  const slowLeft = makeMessage(watcher);
  const payload = Buffer.alloc(1200, 9);
  for (let index = 0; index < 112; index += 1)
    watcher.send(payload, { binary: true });
  expect(await slowLeft).toMatchObject({ type: "peer-left", peerId: "slow" });
  expect(
    (
      await relayRequest(
        endpoint.base,
        { type: "poll", roomId: ROOM_A, peerId: "slow" },
        slowToken,
      )
    ).status,
  ).toBe(401);
  const replacement = await httpJoin(endpoint.base, ROOM_A, "slow");
  expect(replacement.response.status).toBe(200);
});
