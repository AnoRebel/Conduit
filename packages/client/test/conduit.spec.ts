import {
	ConduitErrorType,
	ConnectionType,
	MessageType,
	SerializationType,
	TransportType,
} from "@conduit/shared";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
	type AutoConnection,
	Conduit,
	ConduitError,
	DataConnection,
	LogLevel,
	logger,
	supports,
	util,
} from "../src/index.js";

// Store original globals for restoration after tests
const originalWebSocket = globalThis.WebSocket;
const originalRTCPeerConnection = globalThis.RTCPeerConnection;
const originalRTCSessionDescription = globalThis.RTCSessionDescription;
const originalRTCIceCandidate = globalThis.RTCIceCandidate;
const originalFetch = globalThis.fetch;

// Mock WebSocket
class MockWebSocket {
	static CONNECTING = 0;
	static OPEN = 1;
	static CLOSING = 2;
	static CLOSED = 3;

	readyState = MockWebSocket.CONNECTING;
	onopen: (() => void) | null = null;
	onclose: (() => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	onmessage: ((event: MessageEvent) => void) | null = null;
	binaryType = "arraybuffer";

	constructor(public url: string) {
		// Simulate async connection
		setTimeout(() => {
			this.readyState = MockWebSocket.OPEN;
			this.onopen?.();
		}, 10);
	}

	send = vi.fn();
	close = vi.fn(() => {
		this.readyState = MockWebSocket.CLOSED;
		this.onclose?.();
	});
}

// Mock RTCPeerConnection
class MockRTCPeerConnection {
	localDescription: RTCSessionDescription | null = null;
	remoteDescription: RTCSessionDescription | null = null;
	signalingState = "stable";
	iceConnectionState = "new";
	connectionState = "new";

	onicecandidate: ((event: RTCPeerConnectionIceEvent) => void) | null = null;
	oniceconnectionstatechange: (() => void) | null = null;
	onsignalingstatechange: (() => void) | null = null;
	onnegotiationneeded: (() => void) | null = null;
	ontrack: ((event: RTCTrackEvent) => void) | null = null;
	ondatachannel: ((event: RTCDataChannelEvent) => void) | null = null;

	constructor(public config?: RTCConfiguration) {}

	createDataChannel = vi.fn(() => ({
		label: "test",
		readyState: "connecting",
		binaryType: "arraybuffer",
		onopen: null,
		onclose: null,
		onerror: null,
		onmessage: null,
		send: vi.fn(),
		close: vi.fn(),
	}));

	createOffer = vi.fn(() => Promise.resolve({ type: "offer", sdp: "test-sdp" }));
	createAnswer = vi.fn(() => Promise.resolve({ type: "answer", sdp: "test-sdp" }));
	setLocalDescription = vi.fn(() => {
		this.localDescription = { type: "offer", sdp: "test-sdp" } as RTCSessionDescription;
		return Promise.resolve();
	});
	setRemoteDescription = vi.fn(() => Promise.resolve());
	addIceCandidate = vi.fn(() => Promise.resolve());
	addTrack = vi.fn();
	getSenders = vi.fn(() => []);
	getStats = vi.fn(() => Promise.resolve(new Map()));
	close = vi.fn(() => {
		this.connectionState = "closed";
	});
}

describe("Conduit", () => {
	beforeEach(() => {
		// Setup mocks via globalThis assignment (bun-compatible)
		globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
		globalThis.RTCPeerConnection = MockRTCPeerConnection as unknown as typeof RTCPeerConnection;
		globalThis.RTCSessionDescription = class {
			constructor(public description: RTCSessionDescriptionInit) {}
		} as unknown as typeof RTCSessionDescription;
		globalThis.RTCIceCandidate = class {
			constructor(public candidate: RTCIceCandidateInit) {}
		} as unknown as typeof RTCIceCandidate;

		// Mock fetch for API calls
		globalThis.fetch = vi.fn(() =>
			Promise.resolve({
				ok: true,
				text: () => Promise.resolve("test-id"),
				json: () => Promise.resolve(["peer1", "peer2"]),
			})
		) as unknown as typeof fetch;

		// Disable logging during tests
		logger.logLevel = LogLevel.Disabled;
	});

	afterEach(() => {
		// Restore original globals (bun-compatible)
		globalThis.WebSocket = originalWebSocket;
		globalThis.RTCPeerConnection = originalRTCPeerConnection;
		globalThis.RTCSessionDescription = originalRTCSessionDescription;
		globalThis.RTCIceCandidate = originalRTCIceCandidate;
		globalThis.fetch = originalFetch;
		vi.clearAllMocks();
	});

	describe("constructor", () => {
		it("should create a conduit with default options", () => {
			const conduit = new Conduit();
			expect(conduit.destroyed).toBe(false);
			expect(conduit.disconnected).toBe(false);
		});

		it("should create a conduit with a custom ID", () => {
			const conduit = new Conduit("my-custom-id");
			expect(conduit.id).toBe("my-custom-id");
		});

		it("should create a conduit with custom options", () => {
			const conduit = new Conduit({
				host: "custom-host.com",
				port: 8080,
				secure: false,
			});
			expect(conduit.options.host).toBe("custom-host.com");
			expect(conduit.options.port).toBe(8080);
			expect(conduit.options.secure).toBe(false);
		});

		it("should accept both ID and options", () => {
			const conduit = new Conduit("my-id", { host: "example.com" });
			expect(conduit.id).toBe("my-id");
			expect(conduit.options.host).toBe("example.com");
		});

		it("should use default cloud host when not specified", () => {
			const conduit = new Conduit();
			expect(conduit.options.host).toBe("conduit.anorebel.net");
			expect(conduit.options.port).toBe(443);
			expect(conduit.options.secure).toBe(true);
		});
	});

	describe("destroy", () => {
		it("should mark conduit as destroyed", () => {
			const conduit = new Conduit("test-conduit");
			conduit.destroy();
			expect(conduit.destroyed).toBe(true);
		});

		it("should emit close event on destroy", () => {
			const conduit = new Conduit("test-conduit");
			const closeHandler = vi.fn();
			conduit.on("close", closeHandler);

			conduit.destroy();

			expect(closeHandler).toHaveBeenCalled();
		});

		it("should not allow connect after destroy", () => {
			const conduit = new Conduit("test-conduit");
			conduit.destroy();

			expect(() => conduit.connect("other-peer")).toThrow();
		});

		it("should not allow call after destroy", () => {
			const conduit = new Conduit("test-conduit");
			conduit.destroy();

			const mockStream = {} as MediaStream;
			expect(() => conduit.call("other-peer", mockStream)).toThrow();
		});
	});

	describe("disconnect/reconnect", () => {
		it("should mark conduit as disconnected", () => {
			const conduit = new Conduit("test-conduit");
			conduit.disconnect();
			expect(conduit.disconnected).toBe(true);
		});

		it("should emit disconnected event", () => {
			const conduit = new Conduit("test-conduit");
			const handler = vi.fn();
			conduit.on("disconnected", handler);

			conduit.disconnect();

			expect(handler).toHaveBeenCalled();
		});

		it("should not disconnect twice", () => {
			const conduit = new Conduit("test-conduit");
			const handler = vi.fn();
			conduit.on("disconnected", handler);

			conduit.disconnect();
			conduit.disconnect();

			expect(handler).toHaveBeenCalledTimes(1);
		});
	});

	describe("connect", () => {
		it("should throw error for empty peer ID", () => {
			const conduit = new Conduit("test-conduit");
			expect(() => conduit.connect("")).toThrow();
		});

		it("should create a data connection", () => {
			const conduit = new Conduit("test-conduit");
			const connection = conduit.connect("other-peer");

			expect(connection).toBeDefined();
			expect(connection.remote).toBe("other-peer");
		});

		it("should accept connection options", () => {
			const conduit = new Conduit("test-conduit");
			const connection = conduit.connect("other-peer", {
				label: "custom-label",
				metadata: { foo: "bar" },
				serialization: SerializationType.JSON,
			});

			expect(connection.label).toBe("custom-label");
			expect(connection.metadata).toEqual({ foo: "bar" });
		});
	});

	describe("connections", () => {
		it("should track connections map", () => {
			const conduit = new Conduit("test-conduit");
			expect(conduit.connections).toBeInstanceOf(Map);
			expect(conduit.connections.size).toBe(0);
		});

		it("should add connections to the map", () => {
			const conduit = new Conduit("test-conduit");
			conduit.connect("other-peer");

			expect(conduit.connections.size).toBe(1);
			expect(conduit.connections.has("other-peer")).toBe(true);
		});
	});

	describe("binary send", () => {
		it("works where SharedArrayBuffer is not defined (no cross-origin isolation)", async () => {
			const original = globalThis.SharedArrayBuffer;
			// @ts-expect-error -- a page without cross-origin isolation has no SharedArrayBuffer
			// biome-ignore lint/performance/noDelete: the name must be absent (a ReferenceError), not undefined
			delete globalThis.SharedArrayBuffer;
			onTestFinished(() => {
				globalThis.SharedArrayBuffer = original;
			});

			const conduit = new Conduit("test-conduit", { transport: TransportType.WebRTC });
			const connection = conduit.connect("other-peer", {
				serialization: SerializationType.Binary,
			}) as unknown as DataConnection;
			// the caller creates its channel once initialized
			await vi.waitFor(() => expect(connection.dataChannel).not.toBeNull());
			const channel = connection.dataChannel as unknown as { onopen: () => void; send: () => void };
			channel.onopen();
			const errors: unknown[] = [];
			connection.on("error", e => errors.push(e));

			await connection.send({ hello: "world" });

			expect(errors).toEqual([]);
			expect(channel.send).toHaveBeenCalledWith(expect.any(ArrayBuffer));
		});
	});

	describe("incoming data connection", () => {
		const offer = {
			type: MessageType.OFFER,
			src: "remote-peer",
			payload: {
				type: ConnectionType.Data,
				connectionId: "dc_test",
				sdp: { type: "offer", sdp: "remote-sdp" },
			},
		};

		for (const transport of [TransportType.WebRTC, TransportType.Auto]) {
			it(`answers the offer and adopts the remote data channel (${transport})`, async () => {
				// `supports` is computed at import, before the RTC mocks exist.
				const { webRTC, data } = supports;
				Object.assign(supports, { webRTC: true, data: true });
				onTestFinished(() => {
					Object.assign(supports, { webRTC, data });
				});
				const conduit = new Conduit("test-conduit", { transport });
				const send = vi.spyOn(conduit.socket, "send").mockImplementation(() => {});
				(conduit as unknown as { _handleMessage(m: unknown): void })._handleMessage(offer);
				await vi.waitFor(() =>
					expect(send).toHaveBeenCalledWith(
						expect.objectContaining({ type: MessageType.ANSWER, dst: "remote-peer" })
					)
				);

				type Data = { peerConnection: MockRTCPeerConnection; dataChannel: unknown };
				const incoming = conduit.connections.get("remote-peer")?.[0] as unknown as Data & {
					activeConnection?: Data;
				};
				const connection = incoming.activeConnection ?? incoming;
				const pc = connection.peerConnection;
				expect(pc.setRemoteDescription).toHaveBeenCalled();
				const channel = pc.createDataChannel();
				pc.ondatachannel?.({ channel } as unknown as RTCDataChannelEvent);
				expect(connection.dataChannel).toBe(channel);
			});
		}

		it("follows the remote to the relay when it falls back first (Auto)", async () => {
			const { webRTC, data } = supports;
			Object.assign(supports, { webRTC: true, data: true });
			onTestFinished(() => {
				Object.assign(supports, { webRTC, data });
			});
			const conduit = new Conduit("test-conduit", { transport: TransportType.Auto });
			vi.spyOn(conduit.socket, "send").mockImplementation(() => {});
			const handle = (m: unknown) =>
				(conduit as unknown as { _handleMessage(m: unknown): void })._handleMessage(m);
			handle(offer);
			const incoming = conduit.connections.get("remote-peer")?.[0] as unknown as AutoConnection;
			await vi.waitFor(() => expect(incoming.activeConnection).toBeInstanceOf(DataConnection));
			const received: unknown[] = [];
			let opens = 0;
			incoming.on("data", d => received.push(d));
			incoming.on("open", () => opens++);

			// The sender's timer fired first: the server forwards its RELAY_OPEN, then its first frame,
			// while this side is still waiting on WebRTC.
			const relay = { src: "remote-peer", dst: "test-conduit" };
			handle({ ...relay, type: MessageType.RELAY_OPEN, payload: { connectionId: "dc_test" } });
			handle({
				...relay,
				type: MessageType.RELAY,
				payload: { connectionId: "dc_test", data: "file-offer" },
			});

			expect(incoming.transport).toBe(TransportType.WebSocket);
			expect(incoming.open).toBe(true);
			expect(received).toEqual(["file-offer"]);

			// The server's acknowledgement of our own RELAY_OPEN must not open the connection again.
			handle({ ...relay, type: MessageType.RELAY_OPEN, payload: { connectionId: "dc_test" } });
			expect(opens).toBe(1);
		});
	});

	describe("rtcConfig", () => {
		const turn = { urls: "turn:turn.example.com:3478", username: "1:p", credential: "c" };
		const open = (conduit: Conduit) =>
			(conduit as unknown as { _handleMessage(m: unknown): void })._handleMessage({
				type: MessageType.OPEN,
				payload: { iceServers: [turn] },
			});

		it("appends server-issued TURN servers to the default STUN servers", () => {
			const conduit = new Conduit("test-conduit");
			expect(conduit.rtcConfig).toBe(util.defaultConfig);
			open(conduit);
			expect(conduit.rtcConfig.iceServers).toEqual([
				...(util.defaultConfig.iceServers ?? []),
				turn,
			]);
		});

		it("leaves explicit iceServers alone", () => {
			const config = { iceServers: [{ urls: "stun:mine.example.com" }] };
			const conduit = new Conduit("test-conduit", { config });
			open(conduit);
			expect(conduit.rtcConfig).toBe(config);
		});
	});
});

describe("ConduitError", () => {
	it("should create error with type and message", () => {
		const error = new ConduitError(ConduitErrorType.Network, "Connection failed");
		expect(error.type).toBe(ConduitErrorType.Network);
		expect(error.message).toBe("Connection failed");
		expect(error.name).toBe("ConduitError");
	});

	it("should be an instance of Error", () => {
		const error = new ConduitError(ConduitErrorType.ServerError, "Server error");
		expect(error).toBeInstanceOf(Error);
	});

	it("should have all error types", () => {
		expect(ConduitErrorType.BrowserIncompatible).toBe("browser-incompatible");
		expect(ConduitErrorType.Disconnected).toBe("disconnected");
		expect(ConduitErrorType.InvalidKey).toBe("invalid-key");
		expect(ConduitErrorType.InvalidID).toBe("invalid-id");
		expect(ConduitErrorType.Network).toBe("network");
		expect(ConduitErrorType.ConduitUnavailable).toBe("conduit-unavailable");
		expect(ConduitErrorType.SslUnavailable).toBe("ssl-unavailable");
		expect(ConduitErrorType.ServerError).toBe("server-error");
		expect(ConduitErrorType.SocketError).toBe("socket-error");
		expect(ConduitErrorType.SocketClosed).toBe("socket-closed");
		expect(ConduitErrorType.UnavailableID).toBe("unavailable-id");
		expect(ConduitErrorType.WebRTC).toBe("webrtc");
	});
});

describe("util", () => {
	it("should validate peer IDs", () => {
		expect(util.validateId("valid-id")).toBe(true);
		expect(util.validateId("valid_id")).toBe(true);
		expect(util.validateId("ValidId123")).toBe(true);
		expect(util.validateId("")).toBe(false); // Empty is invalid (security fix)
		expect(util.validateId("invalid id")).toBe(false); // Spaces not allowed
		expect(util.validateId("invalid.id")).toBe(false); // Dots not allowed
		expect(util.validateId("invalid@id")).toBe(false); // @ not allowed
		expect(util.validateId("invalid#id")).toBe(false); // # not allowed
		// Max length check (64 chars)
		expect(util.validateId("a".repeat(64))).toBe(true);
		expect(util.validateId("a".repeat(65))).toBe(false);
	});

	it("should generate random tokens", () => {
		const token1 = util.randomToken();
		const token2 = util.randomToken();
		expect(token1).not.toBe(token2);
		expect(typeof token1).toBe("string");
		expect(token1.length).toBeGreaterThan(0);
	});

	it("should detect secure connections", () => {
		// In test environment, location might not be defined
		const result = util.isSecure();
		expect(typeof result).toBe("boolean");
	});

	it("should have default config with ICE servers", () => {
		expect(util.defaultConfig).toBeDefined();
		expect(util.defaultConfig.iceServers).toBeDefined();
		expect(Array.isArray(util.defaultConfig.iceServers)).toBe(true);
		expect(util.defaultConfig.iceServers?.length).toBeGreaterThan(0);
	});

	it("should have version info", () => {
		expect(util.version).toBeDefined();
		expect(typeof util.version).toBe("string");
	});

	it("should chunk blobs correctly", () => {
		const data = new Uint8Array(50000).fill(1);
		const blob = new Blob([data]);
		const chunks = util.chunk(blob);

		expect(chunks.length).toBeGreaterThan(1);
		const [firstChunk] = chunks;
		if (!firstChunk) throw new Error("expected at least one chunk");
		expect(firstChunk.__peerData).toBeDefined();
		expect(firstChunk.n).toBe(0);
		expect(firstChunk.total).toBe(chunks.length);
	});
});

describe("supports", () => {
	it("should export browser support info", async () => {
		const { supports } = await import("../src/supports.js");
		expect(typeof supports.browser).toBe("boolean");
		expect(typeof supports.webRTC).toBe("boolean");
		expect(typeof supports.webSocket).toBe("boolean");
	});
});

describe("TransportType", () => {
	it("should have correct transport types", () => {
		expect(TransportType.WebRTC).toBe("webrtc");
		expect(TransportType.WebSocket).toBe("websocket");
		expect(TransportType.Auto).toBe("auto");
	});
});

describe("SerializationType", () => {
	it("should have correct serialization types", () => {
		expect(SerializationType.Binary).toBe("binary");
		expect(SerializationType.BinaryUTF8).toBe("binary-utf8");
		expect(SerializationType.JSON).toBe("json");
		expect(SerializationType.MsgPack).toBe("msgpack");
		expect(SerializationType.None).toBe("raw");
	});
});

describe("MessageType", () => {
	it("should have correct message types", () => {
		expect(MessageType.OPEN).toBe("OPEN");
		expect(MessageType.LEAVE).toBe("LEAVE");
		expect(MessageType.CANDIDATE).toBe("CANDIDATE");
		expect(MessageType.OFFER).toBe("OFFER");
		expect(MessageType.ANSWER).toBe("ANSWER");
		expect(MessageType.EXPIRE).toBe("EXPIRE");
		expect(MessageType.HEARTBEAT).toBe("HEARTBEAT");
		expect(MessageType.ID_TAKEN).toBe("ID-TAKEN");
		expect(MessageType.ERROR).toBe("ERROR");
		expect(MessageType.RELAY).toBe("RELAY");
		expect(MessageType.RELAY_OPEN).toBe("RELAY_OPEN");
		expect(MessageType.RELAY_CLOSE).toBe("RELAY_CLOSE");
	});
});

describe("Logger", () => {
	it("should have log levels", () => {
		expect(LogLevel.Disabled).toBe(0);
		expect(LogLevel.Errors).toBe(1);
		expect(LogLevel.Warnings).toBe(2);
		expect(LogLevel.All).toBe(3);
	});

	it("should allow setting log level", () => {
		logger.logLevel = LogLevel.All;
		expect(logger.logLevel).toBe(LogLevel.All);

		logger.logLevel = LogLevel.Disabled;
		expect(logger.logLevel).toBe(LogLevel.Disabled);
	});
});
