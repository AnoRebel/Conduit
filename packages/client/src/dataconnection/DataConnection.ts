import {
	ConnectionType,
	MessageType,
	SerializationType,
	type ServerMessage,
} from "@conduit/shared";
import { EventEmitter } from "eventemitter3";
import type { BaseConnectionOptions } from "../baseconnection.js";
import type { Conduit } from "../conduit.js";
import { logger } from "../logger.js";
import { type NegotiableConnection, Negotiator } from "../negotiator.js";

/** Events emitted by a {@link DataConnection}. */
export interface DataConnectionEvents {
	/** Fired when the WebRTC data channel is open and ready. */
	open: () => void;
	/** Fired when data is received from the remote peer. */
	data: (data: unknown) => void;
	/** Fired when the data channel is closed. */
	close: () => void;
	/** Fired when an error occurs on the data channel. */
	error: (error: Error) => void;
	/** Fired when the ICE connection state changes. */
	iceStateChanged: (state: RTCIceConnectionState) => void;
}

/** Options for creating a {@link DataConnection}. */
export interface DataConnectionOptions extends BaseConnectionOptions {
	/** Serialization format for data sent over this connection. */
	serialization?: SerializationType;
	/** Whether the data channel should guarantee ordered delivery. */
	reliable?: boolean;
	/** Maximum buffer size in bytes (default: 64 KB). Messages are dropped if exceeded. */
	maxBufferSize?: number;
}

// Default maximum buffer size (64KB)
const DEFAULT_MAX_BUFFER_SIZE = 64 * 1024;

/**
 * A WebRTC data channel connection to a remote peer.
 * Supports binary, JSON, and raw serialization modes.
 */
export class DataConnection
	extends EventEmitter<DataConnectionEvents>
	implements NegotiableConnection
{
	/** Connection type discriminator, always `ConnectionType.Data`. */
	readonly type = ConnectionType.Data;
	/** The remote peer ID this connection is with. */
	readonly remote: string;
	/** The {@link Conduit} instance that owns this connection. */
	readonly provider: Conduit;
	/** Unique identifier for this specific data connection. */
	readonly connectionId: string;
	/** Human-readable label for the data channel. */
	readonly label: string;
	/** Arbitrary metadata associated with this connection. */
	readonly metadata: unknown;
	/** The serialization format used for encoding/decoding data. */
	readonly serialization: SerializationType;
	/** Whether the data channel guarantees ordered, reliable delivery. */
	readonly reliable: boolean;
	/** Configuration options for this data connection. */
	readonly options: DataConnectionOptions;

	/** Whether the data channel is currently open. */
	protected _open = false;
	/** The underlying RTCPeerConnection instance. */
	protected _peerConnection: RTCPeerConnection | null = null;
	/** The underlying RTCDataChannel instance. */
	private _dataChannel: RTCDataChannel | null = null;
	/** WebRTC negotiation helper. */
	private _negotiator: Negotiator;
	/** Outgoing message buffer used before the channel opens. */
	private _buffer: unknown[] = [];
	/** Current estimated size of the outgoing buffer in bytes. */
	private _bufferSize = 0;
	/** Maximum allowed buffer size in bytes. */
	private _maxBufferSize: number;
	/** Partially received chunked transfers keyed by chunk ID. */
	private _chunkedData: Map<number, { total: number; chunks: Blob[] }> = new Map();

	constructor(remoteId: string, provider: Conduit, options: DataConnectionOptions = {}) {
		super();

		this.remote = remoteId;
		this.provider = provider;
		this.options = options;
		this.connectionId = options.connectionId || `dc_${Math.random().toString(36).slice(2)}`;
		this.label = options.label || this.connectionId;
		this.metadata = options.metadata;
		this.serialization = options.serialization || SerializationType.Binary;
		this.reliable = options.reliable !== false;
		this._maxBufferSize = options.maxBufferSize ?? DEFAULT_MAX_BUFFER_SIZE;

		this._negotiator = new Negotiator(this);
	}

	/**
	 * Set the RTCPeerConnection instance (called by Negotiator)
	 */
	setPeerConnection(pc: RTCPeerConnection): void {
		this._peerConnection = pc;
		// The answering side gets its channel from the remote's createDataChannel.
		pc.ondatachannel = event => this._setupDataChannel(event.channel);
	}

	/** Whether the data channel is currently open and ready. */
	get open(): boolean {
		return this._open;
	}

	/** The underlying `RTCPeerConnection`, or `null` before initialization. */
	get peerConnection(): RTCPeerConnection | null {
		return this._peerConnection;
	}

	/** The underlying `RTCDataChannel`, or `null` before initialization. */
	get dataChannel(): RTCDataChannel | null {
		return this._dataChannel;
	}

	/** Current size of the outgoing message buffer in bytes. */
	get bufferSize(): number {
		return this._bufferSize;
	}

	/** Initialize the WebRTC connection and data channel. */
	async initialize(originator: boolean): Promise<void> {
		await this._negotiator.startConnection({ originator });

		if (originator && this._peerConnection) {
			this._setupDataChannel(
				this._peerConnection.createDataChannel(this.label, {
					ordered: this.reliable,
				})
			);
		}
	}

	/** Configure event handlers on the given data channel. */
	private _setupDataChannel(dataChannel: RTCDataChannel): void {
		this._dataChannel = dataChannel;
		dataChannel.binaryType = "arraybuffer";

		dataChannel.onopen = () => {
			logger.log("Data channel opened:", this.label);
			this._open = true;
			this._drainBuffer();
			this.emit("open");
		};

		dataChannel.onclose = () => {
			logger.log("Data channel closed:", this.label);
			this._open = false;
			this.emit("close");
		};

		dataChannel.onerror = event => {
			logger.error("Data channel error:", event);
			this.emit("error", new Error("Data channel error"));
		};

		dataChannel.onmessage = event => {
			this._handleDataMessage(event.data);
		};
	}

	/** Deserialize and process an incoming data channel message. */
	private async _handleDataMessage(data: ArrayBuffer | string): Promise<void> {
		let deserializedData: unknown;

		try {
			if (this.serialization === SerializationType.None) {
				deserializedData = data;
			} else if (this.serialization === SerializationType.JSON) {
				const text = typeof data === "string" ? data : new TextDecoder().decode(data);
				deserializedData = JSON.parse(text);
			} else if (this.serialization === SerializationType.Binary) {
				// Use BinaryPack for binary serialization
				const binaryPack = await import("peerjs-js-binarypack");
				const buffer = typeof data === "string" ? new TextEncoder().encode(data).buffer : data;
				deserializedData = binaryPack.unpack(buffer);
			} else {
				deserializedData = data;
			}

			// Handle chunked data
			if (this._isChunkedData(deserializedData)) {
				this._handleChunk(deserializedData);
				return;
			}

			this.emit("data", deserializedData);
		} catch (error) {
			logger.error("Error deserializing data:", error);
			this.emit("error", new Error(`Failed to deserialize data: ${error}`));
		}
	}

	/** Type guard for chunked transfer metadata. */
	private _isChunkedData(
		data: unknown
	): data is { __peerData: number; n: number; total: number; data: Blob } {
		return (
			typeof data === "object" &&
			data !== null &&
			"__peerData" in data &&
			"n" in data &&
			"total" in data
		);
	}

	/** Accumulate a single chunk; emit the reassembled blob when all chunks arrive. */
	private _handleChunk(chunk: { __peerData: number; n: number; total: number; data: Blob }): void {
		const { __peerData: id, n, total, data } = chunk;

		let chunkedData = this._chunkedData.get(id);
		if (!chunkedData) {
			chunkedData = { total, chunks: new Array(total) };
			this._chunkedData.set(id, chunkedData);
		}

		chunkedData.chunks[n] = data;

		// Check if all chunks received
		const receivedCount = chunkedData.chunks.filter(Boolean).length;
		if (receivedCount === total) {
			const blob = new Blob(chunkedData.chunks);
			this._chunkedData.delete(id);
			this.emit("data", blob);
		}
	}

	/** Send data to the remote peer over the data channel. Buffers if not yet open. */
	async send(data: unknown): Promise<void> {
		if (!this._open) {
			// Estimate size for buffer limit check
			const estimatedSize = this._estimateSize(data);
			if (this._bufferSize + estimatedSize > this._maxBufferSize) {
				logger.warn("Buffer size limit exceeded, dropping message");
				this.emit("error", new Error("Buffer size limit exceeded"));
				return;
			}
			this._buffer.push(data);
			this._bufferSize += estimatedSize;
			return;
		}

		if (!this._dataChannel) {
			logger.error("Data channel not initialized");
			return;
		}

		try {
			let serializedData: ArrayBuffer | string;

			if (this.serialization === SerializationType.None) {
				serializedData = data as ArrayBuffer | string;
			} else if (this.serialization === SerializationType.JSON) {
				serializedData = JSON.stringify(data);
			} else if (this.serialization === SerializationType.Binary) {
				const binaryPack = await import("peerjs-js-binarypack");
				const packed = await binaryPack.pack(data as import("peerjs-js-binarypack").Packable);
				// Copy a SharedArrayBuffer into an ArrayBuffer. The name exists only on cross-origin
				// isolated pages; elsewhere a bare `instanceof` throws a ReferenceError.
				if (typeof SharedArrayBuffer !== "undefined" && packed instanceof SharedArrayBuffer) {
					const temp = new Uint8Array(packed);
					const buffer = new ArrayBuffer(temp.length);
					new Uint8Array(buffer).set(temp);
					serializedData = buffer;
				} else {
					serializedData = packed as ArrayBuffer;
				}
			} else {
				serializedData = data as ArrayBuffer | string;
			}

			this._dataChannel.send(serializedData as ArrayBuffer);
		} catch (error) {
			logger.error("Error sending data:", error);
			this.emit("error", new Error(`Failed to send data: ${error}`));
		}
	}

	/** Send all buffered messages now that the channel is open. */
	private _drainBuffer(): void {
		if (!this._open || this._buffer.length === 0) {
			return;
		}

		for (const data of this._buffer) {
			this.send(data);
		}
		this._buffer = [];
		this._bufferSize = 0;
	}

	/** Handle an incoming signaling message (offer, answer, or ICE candidate). */
	handleMessage(message: ServerMessage): void {
		const payload = message.payload as {
			sdp?: RTCSessionDescriptionInit;
			candidate?: RTCIceCandidateInit;
		};

		switch (message.type) {
			case MessageType.OFFER:
				if (payload?.sdp) {
					this._negotiator.handleOffer(payload.sdp);
				}
				break;
			case MessageType.ANSWER:
				if (payload?.sdp) {
					this._negotiator.handleAnswer(payload.sdp);
				}
				break;
			case MessageType.CANDIDATE:
				if (payload?.candidate) {
					this._negotiator.handleCandidate(payload.candidate);
				}
				break;
		}
	}

	/** Assign an existing RTCDataChannel to this connection (used for incoming connections). */
	setDataChannel(dataChannel: RTCDataChannel): void {
		this._setupDataChannel(dataChannel);
	}

	/** Estimate the byte size of arbitrary data for buffer-limit checking. */
	private _estimateSize(data: unknown): number {
		if (data === null || data === undefined) {
			return 0;
		}
		if (typeof data === "string") {
			return data.length * 2; // UTF-16 estimate
		}
		if (data instanceof ArrayBuffer) {
			return data.byteLength;
		}
		if (data instanceof Blob) {
			return data.size;
		}
		if (typeof data === "object") {
			try {
				return JSON.stringify(data).length * 2;
			} catch {
				return 1024; // Default estimate for non-serializable objects
			}
		}
		return 8; // Default for primitives
	}

	/** Close the data channel and peer connection, releasing all resources. */
	close(): void {
		if (this._dataChannel) {
			this._dataChannel.close();
			this._dataChannel = null;
		}

		if (this._peerConnection) {
			this._peerConnection.close();
			this._peerConnection = null;
		}

		this._negotiator.cleanup();
		this._open = false;
		this._buffer = [];
		this._bufferSize = 0;
		this._chunkedData.clear();

		this.emit("close");
	}
}
