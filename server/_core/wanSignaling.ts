import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import { isIP } from "node:net";
import express, { type Express, type Request, type Response } from "express";
import { WebSocket, WebSocketServer } from "ws";

const SIGNAL_PATH = "/api/wan-signaling";
const HTTP_RELAY_PATH = "/api/wan-relay";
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
const MAX_HTTP_BODY_BYTES = 32 * 1024;
const MAX_HTTP_BATCH_PACKETS = 8;
const MAX_HTTP_QUEUE_BYTES = 128 * 1024;
const HTTP_POLL_TIMEOUT_MS = 12_000;
const HTTP_SESSION_TIMEOUT_MS = 45_000;
const HTTP_SESSION_SWEEP_MS = 1_000;
const MAX_HTTP_REQUESTS_PER_SESSION = 120;
const HTTP_REQUEST_WINDOW_MS = 60_000;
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
  transport: "ws";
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

interface HttpQueueItem {
  event: Record<string, unknown> | { type: "packet"; data: Buffer };
  byteLength: number;
}

interface HttpSession {
  transport: "http";
  roomId: string;
  peerId: string;
  /** SHA-256 of the random bearer token; the token itself is returned only once. */
  tokenDigest: Buffer;
  lastActivity: number;
  requestWindowStart: number;
  requestCount: number;
  packetWindowStart: number;
  packetCount: number;
  byteWindowStart: number;
  byteCount: number;
  queue: HttpQueueItem[];
  queuedBytes: number;
  poll?: { response: Response; timer: ReturnType<typeof setTimeout> };
  onQueueOverflow: () => void;
}

type RegistryPeer = PeerSocket | HttpSession;

interface RoomRecord {
  /** SHA-256 of the bearer room proof; the proof itself is never retained. */
  proofDigest: Buffer;
  peers: Map<string, RegistryPeer>;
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
    peer: RegistryPeer,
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

  peers(roomId: string): Map<string, RegistryPeer> | undefined {
    return this.rooms.get(roomId)?.peers;
  }

  removePeer(peer: RegistryPeer): {
    removed: boolean;
    remaining?: Map<string, RegistryPeer>;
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
    for (const room of this.rooms.values()) {
      room.proofDigest.fill(0);
      for (const peer of room.peers.values()) {
        if (peer.transport === "http") {
          peer.tokenDigest.fill(0);
          clearHttpSessionQueue(peer);
          finishHttpPoll(peer, []);
        }
      }
    }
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
  const configured =
    values ?? (process.env.WAN_TRUSTED_PROXY_ADDRESSES ?? "").split(",");
  return new Set(
    configured
      .map((value) => normalizeIp(value))
      .filter((value): value is string => value !== null),
  );
}

function clientIp(
  request: IncomingMessage | Request,
  trustedProxyAddresses: Set<string>,
): string {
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

function clearHttpSessionQueue(session: HttpSession): void {
  for (const item of session.queue) {
    if (item.event.type === "packet" && Buffer.isBuffer(item.event.data)) {
      item.event.data.fill(0);
    }
  }
  session.queue = [];
  session.queuedBytes = 0;
}

function drainHttpSessionQueue(
  session: HttpSession,
): Record<string, unknown>[] {
  const events: Record<string, unknown>[] = [];
  for (const item of session.queue) {
    if (item.event.type === "packet" && Buffer.isBuffer(item.event.data)) {
      events.push({ type: "packet", data: item.event.data.toString("base64") });
      item.event.data.fill(0);
    } else {
      events.push(item.event as Record<string, unknown>);
    }
  }
  session.queue = [];
  session.queuedBytes = 0;
  return events;
}

function finishHttpPoll(
  session: HttpSession,
  events = drainHttpSessionQueue(session),
): void {
  const poll = session.poll;
  if (!poll) return;
  session.poll = undefined;
  clearTimeout(poll.timer);
  if (!poll.response.headersSent && !poll.response.destroyed) {
    poll.response.status(200).json({ events });
  }
}

function enqueueHttpEvent(
  session: HttpSession,
  event: Record<string, unknown> | { type: "packet"; data: Buffer },
  byteLength: number,
): boolean {
  if (session.queuedBytes + byteLength > MAX_HTTP_QUEUE_BYTES) {
    if (event.type === "packet" && Buffer.isBuffer(event.data)) {
      event.data.fill(0);
    }
    session.onQueueOverflow();
    return false;
  }
  session.queue.push({ event, byteLength });
  session.queuedBytes += byteLength;
  if (session.poll) finishHttpPoll(session);
  return true;
}

function sendControlToPeer(
  peer: RegistryPeer,
  message: Record<string, unknown>,
): void {
  if (peer.transport === "ws") {
    sendJson(peer, message);
  } else {
    enqueueHttpEvent(peer, message, Buffer.byteLength(JSON.stringify(message)));
  }
}

function rawDataToBuffer(data: WebSocket.RawData): Buffer {
  if (Buffer.isBuffer(data)) return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (typeof data === "string") return Buffer.from(data);
  return Buffer.concat(data);
}

function sendPacketToPeer(peer: RegistryPeer, packet: Buffer): void {
  if (peer.transport === "ws") {
    if (peer.readyState === WebSocket.OPEN) peer.send(packet, { binary: true });
    return;
  }
  enqueueHttpEvent(
    peer,
    { type: "packet", data: Buffer.from(packet) },
    packet.byteLength,
  );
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
  const trustedProxyAddresses = parseTrustedProxyAddresses(
    options.trustedProxyAddresses,
  );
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

export function registerWanRelayRoute(
  app: Express,
  registry: WanRoomRegistry,
  options: WanSignalingOptions = {},
): () => void {
  const now = options.now ?? Date.now;
  const origins = parseAllowedOrigins(options.allowedOrigins);
  const trustedProxyAddresses = parseTrustedProxyAddresses(
    options.trustedProxyAddresses,
  );
  const joinLimiter = createWindowCounter(
    MAX_HANDSHAKES_PER_IP,
    IP_WINDOW_MS,
    now,
  );
  const sessions = new Set<HttpSession>();

  const removeSession = (session: HttpSession): void => {
    const result = registry.removePeer(session);
    session.tokenDigest.fill(0);
    clearHttpSessionQueue(session);
    finishHttpPoll(session, []);
    sessions.delete(session);
    if (!result.removed || !result.remaining) return;
    const notice = {
      type: "peer-left",
      roomId: session.roomId,
      peerId: session.peerId,
    };
    for (const other of result.remaining.values())
      sendControlToPeer(other, notice);
  };

  const sweepTimer = setInterval(() => {
    const current = now();
    for (const session of sessions) {
      if (current - session.lastActivity >= HTTP_SESSION_TIMEOUT_MS)
        removeSession(session);
    }
    joinLimiter.prune();
  }, HTTP_SESSION_SWEEP_MS);
  sweepTimer.unref();

  app.use(HTTP_RELAY_PATH, (_req: Request, res: Response, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  app.post(
    HTTP_RELAY_PATH,
    express.json({ limit: MAX_HTTP_BODY_BYTES, type: "application/json" }),
    (req: Request, res: Response) => {
      if (!allowedOrigin(req.get("origin"), origins)) {
        res.status(403).json({ error: "origin_not_allowed" });
        return;
      }
      const body = req.body as unknown;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        res.status(400).json({ error: "invalid_request" });
        return;
      }
      const values = body as Record<string, unknown>;
      if (typeof values.type !== "string") {
        if (Object.hasOwn(values, "roomProof")) values.roomProof = "";
        res.status(400).json({ error: "invalid_request" });
        return;
      }

      if (values.type === "join") {
        if (
          !hasExactKeys(values, ["type", "roomId", "peerId", "roomProof"]) ||
          !roomIdIsValid(values.roomId) ||
          !peerIdIsValid(values.peerId) ||
          !roomProofIsValid(values.roomProof)
        ) {
          if (Object.hasOwn(values, "roomProof")) values.roomProof = "";
          res.status(400).json({ error: "invalid_join" });
          return;
        }
        if (!joinLimiter.take(clientIp(req, trustedProxyAddresses))) {
          values.roomProof = "";
          res.status(429).json({ error: "rate_limited" });
          return;
        }

        const roomId = values.roomId;
        const peerId = values.peerId;
        const proofDigest = digestRoomProof(values.roomProof);
        values.roomProof = "";
        const token = randomBytes(32).toString("hex");
        const current = now();
        let session: HttpSession;
        session = {
          transport: "http",
          roomId,
          peerId,
          tokenDigest: createHash("sha256").update(token, "utf8").digest(),
          lastActivity: current,
          requestWindowStart: current,
          requestCount: 0,
          packetWindowStart: current,
          packetCount: 0,
          byteWindowStart: current,
          byteCount: 0,
          queue: [],
          queuedBytes: 0,
          onQueueOverflow: () => removeSession(session),
        };
        const joined = registry.join(roomId, peerId, proofDigest, session);
        proofDigest.fill(0);
        if (joined.error) {
          session.tokenDigest.fill(0);
          res.status(joined.error === "wrong_proof" ? 403 : 409).json({
            error:
              joined.error === "wrong_proof" ? "wrong_proof" : joined.error,
          });
          return;
        }
        sessions.add(session);
        res.status(200).json({
          type: "joined",
          roomId,
          peerId,
          peers: joined.peers ?? [],
          relayProtocol: "andirinvox-radio-packet-v1",
          maxPacketBytes: MAX_BINARY_PACKET_BYTES,
          sessionToken: token,
        });
        const notice = { type: "peer-joined", roomId, peerId };
        for (const other of registry.peers(roomId)?.values() ?? []) {
          if (other !== session) sendControlToPeer(other, notice);
        }
        return;
      }

      const expectedKeys =
        values.type === "send"
          ? ["type", "roomId", "peerId", "packets"]
          : ["type", "roomId", "peerId"];
      if (
        (values.type !== "poll" &&
          values.type !== "send" &&
          values.type !== "leave") ||
        !hasExactKeys(values, expectedKeys) ||
        !roomIdIsValid(values.roomId) ||
        !peerIdIsValid(values.peerId)
      ) {
        res.status(400).json({ error: "invalid_request" });
        return;
      }
      const authorization = req.get("authorization") ?? "";
      const tokenMatch = /^Bearer ([0-9a-f]{64})$/.exec(authorization);
      if (!tokenMatch) {
        res.status(401).json({ error: "invalid_session" });
        return;
      }
      const roomId = values.roomId;
      const peerId = values.peerId;
      const session = registry.peers(roomId)?.get(peerId);
      const candidateTokenDigest = createHash("sha256")
        .update(tokenMatch[1], "utf8")
        .digest();
      const authorized = Boolean(
        session?.transport === "http" &&
        timingSafeEqual(session.tokenDigest, candidateTokenDigest),
      );
      candidateTokenDigest.fill(0);
      if (
        !authorized ||
        session?.transport !== "http" ||
        !sessions.has(session)
      ) {
        res.status(401).json({ error: "invalid_session" });
        return;
      }
      const current = now();
      if (current - session.lastActivity >= HTTP_SESSION_TIMEOUT_MS) {
        removeSession(session);
        res.status(401).json({ error: "session_expired" });
        return;
      }
      if (current - session.requestWindowStart >= HTTP_REQUEST_WINDOW_MS) {
        session.requestWindowStart = current;
        session.requestCount = 0;
      }
      if (++session.requestCount > MAX_HTTP_REQUESTS_PER_SESSION) {
        removeSession(session);
        res.status(429).json({ error: "rate_limited" });
        return;
      }
      session.lastActivity = current;

      if (values.type === "leave") {
        removeSession(session);
        res.status(200).json({ type: "left" });
        return;
      }
      if (values.type === "poll") {
        if (session.poll) {
          res.status(409).json({ error: "poll_already_active" });
          return;
        }
        if (session.queue.length > 0) {
          res.status(200).json({ events: drainHttpSessionQueue(session) });
          return;
        }
        const timer = setTimeout(
          () => finishHttpPoll(session, []),
          HTTP_POLL_TIMEOUT_MS,
        );
        session.poll = { response: res, timer };
        req.once("aborted", () => {
          if (session.poll?.response === res) {
            clearTimeout(session.poll.timer);
            session.poll = undefined;
          }
        });
        res.once("close", () => {
          if (session.poll?.response === res) {
            clearTimeout(session.poll.timer);
            session.poll = undefined;
          }
        });
        return;
      }

      if (
        !Array.isArray(values.packets) ||
        values.packets.length < 1 ||
        values.packets.length > MAX_HTTP_BATCH_PACKETS ||
        values.packets.some((packet) => typeof packet !== "string")
      ) {
        res.status(400).json({ error: "invalid_packets" });
        return;
      }
      const packets: Buffer[] = [];
      let batchBytes = 0;
      for (const encoded of values.packets as string[]) {
        if (
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
            encoded,
          )
        ) {
          for (const prior of packets) prior.fill(0);
          res.status(400).json({ error: "invalid_packets" });
          return;
        }
        const packet = Buffer.from(encoded, "base64");
        if (
          packet.length < 1 ||
          packet.length > MAX_BINARY_PACKET_BYTES ||
          packet.toString("base64") !== encoded
        ) {
          packet.fill(0);
          for (const prior of packets) prior.fill(0);
          res.status(400).json({ error: "invalid_packets" });
          return;
        }
        packets.push(packet);
        batchBytes += packet.byteLength;
      }
      if (current - session.packetWindowStart >= BINARY_PACKET_WINDOW_MS) {
        session.packetWindowStart = current;
        session.packetCount = 0;
      }
      if (current - session.byteWindowStart >= BINARY_BYTE_WINDOW_MS) {
        session.byteWindowStart = current;
        session.byteCount = 0;
      }
      if (
        session.packetCount + packets.length > MAX_BINARY_PACKETS_PER_SOCKET ||
        session.byteCount + batchBytes > MAX_BINARY_BYTES_PER_SOCKET
      ) {
        for (const packet of packets) packet.fill(0);
        removeSession(session);
        res.status(429).json({ error: "rate_limited" });
        return;
      }
      session.packetCount += packets.length;
      session.byteCount += batchBytes;
      for (const packet of packets) {
        for (const recipient of registry.peers(roomId)?.values() ?? []) {
          if (recipient === session) continue;
          if (
            recipient.transport === "ws" &&
            recipient.readyState !== WebSocket.OPEN
          )
            continue;
          if (
            recipient.transport === "ws" &&
            recipient.bufferedAmount + packet.byteLength >
              MAX_RECIPIENT_BUFFERED_BYTES
          ) {
            recipient.close(1013, "slow_consumer");
            continue;
          }
          sendPacketToPeer(recipient, packet);
        }
        packet.fill(0);
      }
      res.status(200).json({ type: "sent", packets: packets.length });
    },
    (
      error: unknown,
      _req: Request,
      res: Response,
      _next: (error?: unknown) => void,
    ) => {
      const status =
        error &&
        typeof error === "object" &&
        "status" in error &&
        typeof error.status === "number"
          ? error.status
          : 400;
      if (!res.headersSent)
        res.status(status).json({
          error: status === 413 ? "request_too_large" : "invalid_json",
        });
    },
  );

  return () => {
    clearInterval(sweepTimer);
    for (const session of [...sessions]) removeSession(session);
    joinLimiter.prune();
  };
}

export function attachWanSignaling(
  server: Server,
  registry: WanRoomRegistry,
  options: WanSignalingOptions = {},
): () => void {
  const now = options.now ?? Date.now;
  const trustedProxyAddresses = parseTrustedProxyAddresses(
    options.trustedProxyAddresses,
  );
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
    const notice = { type: "peer-left", roomId, peerId };
    for (const other of result.remaining.values())
      sendControlToPeer(other, notice);
  };

  wss.on("connection", (socket: WebSocket) => {
    const peer = socket as PeerSocket;
    peer.transport = "ws";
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
        if (
          !peer.roomId ||
          !peer.peerId ||
          registry.peers(peer.roomId)?.get(peer.peerId) !== peer
        ) {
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
          if (recipient === peer) continue;
          if (
            recipient.transport === "ws" &&
            recipient.readyState !== WebSocket.OPEN
          )
            continue;
          if (
            recipient.transport === "ws" &&
            recipient.bufferedAmount + byteLength > MAX_RECIPIENT_BUFFERED_BYTES
          ) {
            recipient.close(1013, "slow_consumer");
            continue;
          }
          if (recipient.transport === "ws") {
            // Forward the raw frame unchanged; binary payloads are never parsed or retained.
            recipient.send(data, { binary: true });
          } else {
            const packet = rawDataToBuffer(data);
            sendPacketToPeer(recipient, packet);
            packet.fill(0);
          }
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
        const notice = {
          type: "peer-joined",
          roomId: message.roomId,
          peerId: message.peerId,
        };
        for (const other of registry.peers(message.roomId)?.values() ?? []) {
          if (other !== peer) sendControlToPeer(other, notice);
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
        recipient.transport !== "ws" ||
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
