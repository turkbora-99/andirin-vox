import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import { isIP } from "node:net";
import express, { type Express, type Request, type Response } from "express";
import { WebSocket, WebSocketServer } from "ws";

const SIGNAL_PATH = "/api/wan-signaling";
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_PEERS_PER_ROOM = 8;
const HEARTBEAT_INTERVAL_MS = 30_000;
const HEARTBEAT_TIMEOUT_MS = 75_000;
const IP_WINDOW_MS = 60_000;
const MAX_HANDSHAKES_PER_IP = 20;
const MESSAGE_WINDOW_MS = 10_000;
const MAX_MESSAGES_PER_SOCKET = 60;
const BINARY_PACKET_WINDOW_MS = 10_000;
const MAX_BINARY_PACKETS_PER_SOCKET = 800;
const BINARY_BYTE_WINDOW_MS = 10_000;
const MAX_BINARY_BYTES_PER_SOCKET = 1024 * 1024;
const MAX_BINARY_PACKET_BYTES = 1200;
const MAX_RECIPIENT_BUFFERED_BYTES = 256 * 1024;
const TURN_WINDOW_MS = 60_000;
const MAX_TURN_REQUESTS_PER_IP = 30;
const ROOM_ID_PATTERN = /^[0-9a-f]{64}$/;
const ROOM_PROOF_PATTERN = /^[0-9a-f]{64}$/;

interface RelayMessage {
  type: "offer" | "answer" | "ice";
  roomId: string;
  to: string;
  payload: Record<string, unknown>;
}

interface PeerSocket extends WebSocket {
  roomId?: string;
  peerId?: string;
  isAlive: boolean;
  messageWindowStart: number;
  messageCount: number;
  binaryPacketWindowStart: number;
  binaryPacketCount: number;
  binaryByteWindowStart: number;
  binaryByteCount: number;
}

interface RoomRecord {
  /** SHA-256 of the bearer room proof; the proof itself is never retained. */
  proofDigest: Buffer;
  peers: Map<string, PeerSocket>;
}

interface WindowCounter {
  start: number;
  count: number;
}

export interface WanSignalingOptions {
  allowedOrigins?: string[];
  trustedProxyAddresses?: string[];
  turnSharedSecret?: string;
  turnUrls?: string[];
  turnTtlSeconds?: number;
  now?: () => number;
}

export class WanRoomRegistry {
  private readonly rooms = new Map<string, RoomRecord>();

  join(
    roomId: string,
    peerId: string,
    candidateDigest: Buffer,
    peer: PeerSocket,
  ): { error?: "room_full" | "peer_exists" | "wrong_proof"; peers?: string[] } {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = { proofDigest: Buffer.from(candidateDigest), peers: new Map() };
      this.rooms.set(roomId, room);
    } else if (!timingSafeEqual(room.proofDigest, candidateDigest)) {
      return { error: "wrong_proof" };
    }

    if (room.peers.size >= MAX_PEERS_PER_ROOM) return { error: "room_full" };
    if (room.peers.has(peerId)) return { error: "peer_exists" };

    const existingPeerIds = [...room.peers.keys()];
    room.peers.set(peerId, peer);
    return { peers: existingPeerIds };
  }

  authorizes(roomId: string, peerId: string, candidateDigest: Buffer): boolean {
    const room = this.rooms.get(roomId);
    return Boolean(
      room &&
      room.peers.has(peerId) &&
      timingSafeEqual(room.proofDigest, candidateDigest),
    );
  }

  peers(roomId: string): Map<string, PeerSocket> | undefined {
    return this.rooms.get(roomId)?.peers;
  }

  removePeer(peer: PeerSocket): {
    removed: boolean;
    remaining?: Map<string, PeerSocket>;
  } {
    const { roomId, peerId } = peer;
    if (!roomId || !peerId) return { removed: false };
    const room = this.rooms.get(roomId);
    if (!room || room.peers.get(peerId) !== peer) return { removed: false };

    room.peers.delete(peerId);
    if (room.peers.size === 0) {
      this.rooms.delete(roomId);
      room.proofDigest.fill(0);
      return { removed: true };
    }
    return { removed: true, remaining: room.peers };
  }

  clear(): void {
    for (const room of this.rooms.values()) room.proofDigest.fill(0);
    this.rooms.clear();
  }
}

function roomIdIsValid(value: unknown): value is string {
  return typeof value === "string" && ROOM_ID_PATTERN.test(value);
}

function roomProofIsValid(value: unknown): value is string {
  return typeof value === "string" && ROOM_PROOF_PATTERN.test(value);
}

function peerIdIsValid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Buffer.byteLength(value, "utf8") >= 1 &&
    Buffer.byteLength(value, "utf8") <= 32 &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, i) => key === expected[i])
  );
}

function allowedOrigin(
  origin: string | undefined,
  origins: Set<string>,
): boolean {
  // Native clients commonly omit Origin. If provided, it must exactly match the allowlist.
  if (!origin) return true;
  return origins.has(origin);
}

function normalizeIp(value: string | undefined): string | null {
  if (!value) return null;
  const candidate = value.trim().replace(/^\[|\]$/g, "");
  if (candidate.startsWith("::ffff:") && isIP(candidate) === 6) {
    const mapped = candidate.slice("::ffff:".length);
    return isIP(mapped) === 4 ? mapped : null;
  }
  return isIP(candidate) ? candidate.toLowerCase() : null;
}

function parseTrustedProxyAddresses(values: string[] | undefined): Set<string> {
  const configured = values ?? (process.env.WAN_TRUSTED_PROXY_ADDRESSES ?? "").split(",");
  return new Set(configured.map((value) => normalizeIp(value)).filter((value): value is string => value !== null));
}

function clientIp(request: IncomingMessage | Request, trustedProxyAddresses: Set<string>): string {
  const socketIp = normalizeIp(request.socket.remoteAddress);
  if (socketIp && trustedProxyAddresses.has(socketIp)) {
    const forwarded = request.headers["x-real-ip"];
    if (typeof forwarded === "string" && !forwarded.includes(",")) {
      return normalizeIp(forwarded) ?? socketIp;
    }
  }
  // Ignore forwarded values unless the connection itself comes from an exact trusted proxy address.
  return socketIp ?? "unknown";
}

function createWindowCounter(max: number, windowMs: number, now: () => number) {
  const entries = new Map<string, WindowCounter>();
  return {
    take(key: string): boolean {
      const current = now();
      let entry = entries.get(key);
      if (!entry || current - entry.start >= windowMs) {
        entry = { start: current, count: 0 };
        entries.set(key, entry);
      }
      if (entry.count >= max) return false;
      entry.count += 1;
      return true;
    },
    prune(): void {
      const current = now();
      for (const [key, entry] of entries) {
        if (current - entry.start >= windowMs) entries.delete(key);
      }
    },
  };
}

function writeUpgradeError(
  socket: import("node:stream").Duplex,
  status: number,
  message: string,
): void {
  const phrase =
    status === 403
      ? "Forbidden"
      : status === 429
        ? "Too Many Requests"
        : "Not Found";
  socket.write(
    `HTTP/1.1 ${status} ${phrase}\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(message)}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${message}`,
  );
  socket.destroy();
}

function sendJson(socket: WebSocket, data: Record<string, unknown>): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
}

function validSdpPayload(
  type: "offer" | "answer",
  payload: unknown,
): payload is Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return false;
  const value = payload as Record<string, unknown>;
  return (
    hasExactKeys(value, ["type", "sdp"]) &&
    value.type === type &&
    typeof value.sdp === "string" &&
    value.sdp.length > 0 &&
    Buffer.byteLength(value.sdp, "utf8") <= 60 * 1024
  );
}

function validIcePayload(payload: unknown): payload is Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return false;
  const value = payload as Record<string, unknown>;
  const allowedKeys = new Set([
    "candidate",
    "sdpMid",
    "sdpMLineIndex",
    "usernameFragment",
  ]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false;
  if (
    typeof value.candidate !== "string" ||
    Buffer.byteLength(value.candidate, "utf8") > 4096
  )
    return false;
  if (
    value.sdpMid !== undefined &&
    value.sdpMid !== null &&
    typeof value.sdpMid !== "string"
  )
    return false;
  if (
    value.sdpMLineIndex !== undefined &&
    value.sdpMLineIndex !== null &&
    !Number.isInteger(value.sdpMLineIndex)
  )
    return false;
  if (
    value.usernameFragment !== undefined &&
    value.usernameFragment !== null &&
    typeof value.usernameFragment !== "string"
  )
    return false;
  return true;
}

function readJsonObject(
  data: WebSocket.RawData,
): Record<string, unknown> | null {
  const text =
    typeof data === "string"
      ? data
      : Buffer.isBuffer(data)
        ? data.toString("utf8")
        : data instanceof ArrayBuffer
          ? Buffer.from(data).toString("utf8")
          : Buffer.concat(data).toString("utf8");
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function rawDataByteLength(data: WebSocket.RawData): number {
  return typeof data === "string"
    ? Buffer.byteLength(data, "utf8")
    : Buffer.isBuffer(data)
      ? data.byteLength
      : data instanceof ArrayBuffer
        ? data.byteLength
        : data.reduce((total, chunk) => total + chunk.byteLength, 0);
}

function parseAllowedOrigins(origins: string[] | undefined): Set<string> {
  return new Set(
    (origins ?? []).map((origin) => origin.trim()).filter(Boolean),
  );
}

function digestRoomProof(proof: string): Buffer {
  return createHash("sha256").update(proof, "utf8").digest();
}

export function registerWanTurnCredentialsRoute(
  app: Express,
  registry: WanRoomRegistry,
  options: WanSignalingOptions = {},
): void {
  const now = options.now ?? Date.now;
  const trustedProxyAddresses = parseTrustedProxyAddresses(options.trustedProxyAddresses);
  const limiter = createWindowCounter(
    MAX_TURN_REQUESTS_PER_IP,
    TURN_WINDOW_MS,
    now,
  );
  const pruneTimer = setInterval(() => limiter.prune(), TURN_WINDOW_MS);
  pruneTimer.unref();
  const origins = parseAllowedOrigins(options.allowedOrigins);
  const secret =
    options.turnSharedSecret ?? process.env.TURN_SHARED_SECRET ?? "";
  const urls =
    options.turnUrls ??
    (process.env.TURN_URLS ?? "")
      .split(",")
      .map((url) => url.trim())
      .filter(Boolean);
  const configuredTtl =
    options.turnTtlSeconds ?? Number(process.env.TURN_TTL_SECONDS ?? "600");
  const validTtl =
    Number.isInteger(configuredTtl) &&
    configuredTtl >= 60 &&
    configuredTtl <= 3600;

  app.post(
    "/api/wan/turn-credentials",
    express.json({ limit: "2kb", type: "application/json" }),
    (req: Request, res: Response) => {
      res.setHeader("Cache-Control", "no-store");
      if (!allowedOrigin(req.get("origin"), origins)) {
        res.status(403).json({ error: "origin_not_allowed" });
        return;
      }
      if (!limiter.take(clientIp(req, trustedProxyAddresses))) {
        res.status(429).json({ error: "rate_limited" });
        return;
      }
      if (!secret || urls.length === 0 || !validTtl) {
        res.status(503).json({ error: "turn_not_configured" });
        return;
      }
      const body = req.body as unknown;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        res.status(400).json({ error: "invalid_request" });
        return;
      }
      const values = body as Record<string, unknown>;
      if (
        !hasExactKeys(values, ["roomId", "roomProof", "peerId"]) ||
        !roomIdIsValid(values.roomId) ||
        !roomProofIsValid(values.roomProof) ||
        !peerIdIsValid(values.peerId)
      ) {
        if (Object.hasOwn(values, "roomProof")) values.roomProof = "";
        res.status(400).json({ error: "invalid_request" });
        return;
      }

      const proofDigest = digestRoomProof(values.roomProof);
      values.roomProof = "";
      const authorized = registry.authorizes(
        values.roomId,
        values.peerId,
        proofDigest,
      );
      proofDigest.fill(0);
      if (!authorized) {
        res.status(403).json({ error: "room_not_authorized" });
        return;
      }

      const username = `${Math.floor(now() / 1000) + configuredTtl}:${values.roomId}:${values.peerId}`;
      const password = createHmac("sha1", secret)
        .update(username)
        .digest("base64");
      res.status(200).json({
        iceServers: [{ urls, username, credential: password }],
        ttlSeconds: configuredTtl,
      });
    },
  );
}

export function attachWanSignaling(
  server: Server,
  registry: WanRoomRegistry,
  options: WanSignalingOptions = {},
): () => void {
  const now = options.now ?? Date.now;
  const trustedProxyAddresses = parseTrustedProxyAddresses(options.trustedProxyAddresses);
  const origins = parseAllowedOrigins(options.allowedOrigins);
  const handshakeLimiter = createWindowCounter(
    MAX_HANDSHAKES_PER_IP,
    IP_WINDOW_MS,
    now,
  );
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
  });
  const pruneTimer = setInterval(() => handshakeLimiter.prune(), IP_WINDOW_MS);
  pruneTimer.unref();

  const handleUpgrade = (
    request: IncomingMessage,
    socket: import("node:stream").Duplex,
    head: Buffer,
  ) => {
    let pathname: string;
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      writeUpgradeError(socket, 404, "not_found");
      return;
    }
    if (pathname !== SIGNAL_PATH) {
      writeUpgradeError(socket, 404, "not_found");
      return;
    }
    if (!allowedOrigin(request.headers.origin, origins)) {
      writeUpgradeError(socket, 403, "origin_not_allowed");
      return;
    }
    if (!handshakeLimiter.take(clientIp(request, trustedProxyAddresses))) {
      writeUpgradeError(socket, 429, "rate_limited");
      return;
    }
    wss.handleUpgrade(request, socket, head, (webSocket) => {
      wss.emit("connection", webSocket, request);
    });
  };

  const removePeer = (peer: PeerSocket) => {
    const { roomId, peerId } = peer;
    if (!roomId || !peerId) return;
    const result = registry.removePeer(peer);
    if (!result.removed || !result.remaining) return;
    const notice = JSON.stringify({ type: "peer-left", roomId, peerId });
    for (const other of result.remaining.values()) {
      if (other.readyState === WebSocket.OPEN) other.send(notice);
    }
  };

  wss.on("connection", (socket: WebSocket) => {
    const peer = socket as PeerSocket;
    peer.isAlive = true;
    peer.messageWindowStart = now();
    peer.messageCount = 0;
    peer.binaryPacketWindowStart = now();
    peer.binaryPacketCount = 0;
    peer.binaryByteWindowStart = now();
    peer.binaryByteCount = 0;
    peer.on("pong", () => {
      peer.isAlive = true;
    });
    peer.on("message", (data, isBinary) => {
      const byteLength = rawDataByteLength(data);
      if (isBinary) {
        if (!peer.roomId || !peer.peerId || registry.peers(peer.roomId)?.get(peer.peerId) !== peer) {
          peer.close(1008, "join_required");
          return;
        }
        if (byteLength < 1) {
          peer.close(1008, "invalid_packet");
          return;
        }
        if (byteLength > MAX_BINARY_PACKET_BYTES) {
          peer.close(1009, "packet_too_large");
          return;
        }

        const current = now();
        if (current - peer.binaryPacketWindowStart >= BINARY_PACKET_WINDOW_MS) {
          peer.binaryPacketWindowStart = current;
          peer.binaryPacketCount = 0;
        }
        if (current - peer.binaryByteWindowStart >= BINARY_BYTE_WINDOW_MS) {
          peer.binaryByteWindowStart = current;
          peer.binaryByteCount = 0;
        }
        if (
          peer.binaryPacketCount >= MAX_BINARY_PACKETS_PER_SOCKET ||
          peer.binaryByteCount + byteLength > MAX_BINARY_BYTES_PER_SOCKET
        ) {
          peer.close(1008, "rate_limited");
          return;
        }
        peer.binaryPacketCount += 1;
        peer.binaryByteCount += byteLength;

        for (const recipient of registry.peers(peer.roomId)?.values() ?? []) {
          if (recipient === peer || recipient.readyState !== WebSocket.OPEN) continue;
          if (recipient.bufferedAmount + byteLength > MAX_RECIPIENT_BUFFERED_BYTES) {
            recipient.close(1013, "slow_consumer");
            continue;
          }
          // Forward the raw frame unchanged; binary payloads are never parsed or retained.
          recipient.send(data, { binary: true });
        }
        return;
      }
      if (byteLength > MAX_MESSAGE_BYTES) {
        peer.close(1003, "text_json_only");
        return;
      }
      const current = now();
      if (current - peer.messageWindowStart >= MESSAGE_WINDOW_MS) {
        peer.messageWindowStart = current;
        peer.messageCount = 0;
      }
      peer.messageCount += 1;
      if (peer.messageCount > MAX_MESSAGES_PER_SOCKET) {
        peer.close(1008, "rate_limited");
        return;
      }
      const message = readJsonObject(data);
      if (!message || typeof message.type !== "string") {
        if (message && Object.hasOwn(message, "roomProof"))
          message.roomProof = "";
        sendJson(peer, { type: "error", error: "invalid_message" });
        return;
      }
      if (message.type === "join") {
        if (
          peer.roomId ||
          !hasExactKeys(message, ["type", "roomId", "peerId", "roomProof"]) ||
          !roomIdIsValid(message.roomId) ||
          !roomProofIsValid(message.roomProof) ||
          !peerIdIsValid(message.peerId)
        ) {
          if (Object.hasOwn(message, "roomProof")) message.roomProof = "";
          sendJson(peer, { type: "error", error: "invalid_join" });
          peer.close(1008, "invalid_join");
          return;
        }

        const proofDigest = digestRoomProof(message.roomProof);
        message.roomProof = "";
        const joined = registry.join(
          message.roomId,
          message.peerId,
          proofDigest,
          peer,
        );
        proofDigest.fill(0);
        if (joined.error) {
          sendJson(peer, {
            type: "error",
            error:
              joined.error === "wrong_proof" ? "invalid_join" : joined.error,
          });
          peer.close(1008, "join_denied");
          return;
        }

        peer.roomId = message.roomId;
        peer.peerId = message.peerId;
        sendJson(peer, {
          type: "joined",
          roomId: message.roomId,
          peerId: message.peerId,
          peers: joined.peers ?? [],
          relayProtocol: "andirinvox-radio-packet-v1",
          maxPacketBytes: MAX_BINARY_PACKET_BYTES,
        });
        const notice = JSON.stringify({
          type: "peer-joined",
          roomId: message.roomId,
          peerId: message.peerId,
        });
        for (const other of registry.peers(message.roomId)?.values() ?? []) {
          if (other !== peer && other.readyState === WebSocket.OPEN)
            other.send(notice);
        }
        return;
      }

      if (!peer.roomId) {
        sendJson(peer, { type: "error", error: "invalid_join" });
        peer.close(1008, "join_required");
        return;
      }

      if (
        message.type !== "offer" &&
        message.type !== "answer" &&
        message.type !== "ice"
      ) {
        sendJson(peer, { type: "error", error: "unsupported_message" });
        return;
      }
      const relay = message as unknown as RelayMessage;
      if (
        !peer.roomId ||
        !peer.peerId ||
        !hasExactKeys(message, ["type", "roomId", "to", "payload"]) ||
        relay.roomId !== peer.roomId ||
        !peerIdIsValid(relay.to)
      ) {
        sendJson(peer, { type: "error", error: "invalid_route" });
        return;
      }
      const payloadIsValid =
        relay.type === "ice"
          ? validIcePayload(relay.payload)
          : validSdpPayload(relay.type, relay.payload);
      if (!payloadIsValid) {
        sendJson(peer, { type: "error", error: "invalid_payload" });
        return;
      }
      const recipient = registry.peers(peer.roomId)?.get(relay.to);
      if (
        !recipient ||
        recipient === peer ||
        recipient.readyState !== WebSocket.OPEN
      ) {
        sendJson(peer, { type: "error", error: "peer_unavailable" });
        return;
      }
      // Relay only the validated SDP/ICE payload to a member of this same room; never persist it.
      sendJson(recipient, {
        type: relay.type,
        roomId: peer.roomId,
        from: peer.peerId,
        payload: relay.payload,
      });
    });
    peer.on("close", () => removePeer(peer));
    peer.on("error", () => removePeer(peer));
  });

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      const peer = socket as PeerSocket;
      if (!peer.isAlive) {
        peer.terminate();
        continue;
      }
      peer.isAlive = false;
      peer.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  server.on("upgrade", handleUpgrade);
  return () => {
    clearInterval(heartbeat);
    clearInterval(pruneTimer);
    server.off("upgrade", handleUpgrade);
    for (const socket of wss.clients) socket.close(1001, "server_shutdown");
    wss.close();
    registry.clear();
  };
}
