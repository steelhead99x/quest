// Linux scopes receive report locks after the scope launcher has exec'd the handshake shell.
// SCM_RIGHTS passes the same open file descriptions, preserving flock across hosts on shared mounts.
import { FFIType, dlopen, ptr, read } from "bun:ffi";
import { closeSync } from "node:fs";

export const REPORT_LOCK_COUNT = "_QUEST_REPORT_LOCK_COUNT";
export const REPORT_KEEPER = "_quest-report-keeper";
export const REPORT_SOCKET = 6;

const SOL_SOCKET = 1;
const SCM_RIGHTS = 1;
const SCM_MAX_FD = 253;
const IOV_OFFSET = 56;
const CONTROL_OFFSET = IOV_OFFSET + 16;

function load() {
	const message = { args: [FFIType.i32, FFIType.ptr, FFIType.i32], returns: FFIType.i64 };
	return dlopen("libc.so.6", {
		socketpair: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
		sendmsg: message,
		recvmsg: message,
		__errno_location: { args: [], returns: FFIType.ptr },
	}).symbols;
}

let native: ReturnType<typeof load> | undefined;

/** A private stream socket whose endpoints are closed on exec unless explicitly inherited. */
export function reportSockets(): [number, number] {
	native ??= load();
	const endpoints = new Int32Array(2);
	// AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC
	if (native.socketpair(1, 1 | 0o2000000, 0, ptr(endpoints)) !== 0) fail("socketpair");
	return [endpoints[0], endpoints[1]];
}

function fail(operation: string): never {
	throw new Error(
		`cannot transfer report locks: ${operation} failed with errno ${read.i32(native!.__errno_location(), 0)}`,
	);
}

/** Linux x64 and arm64 use the same little-endian LP64 layout for these structures. */
function packet(count: number) {
	const controlSize = 16 + 8 * Math.ceil(count / 2);
	const payloadOffset = CONTROL_OFFSET + controlSize;
	// Keep the msghdr, iovec, control message and payload in one allocation.
	const message = Buffer.alloc(payloadOffset + 1);
	const address = BigInt(ptr(message));
	message.writeBigUInt64LE(address + BigInt(IOV_OFFSET), 16); // msg_iov
	message.writeBigUInt64LE(1n, 24); // msg_iovlen
	message.writeBigUInt64LE(address + BigInt(CONTROL_OFFSET), 32); // msg_control
	message.writeBigUInt64LE(BigInt(controlSize), 40); // msg_controllen
	message.writeBigUInt64LE(address + BigInt(payloadOffset), IOV_OFFSET); // iov_base
	message.writeBigUInt64LE(1n, IOV_OFFSET + 8); // iov_len
	return message;
}

export function sendReportLocks(socket: number, descriptors: number[]): void {
	native ??= load();
	const message = packet(descriptors.length);
	message.writeBigUInt64LE(BigInt(16 + 4 * descriptors.length), CONTROL_OFFSET); // cmsg_len
	message.writeInt32LE(SOL_SOCKET, CONTROL_OFFSET + 8); // cmsg_level
	message.writeInt32LE(SCM_RIGHTS, CONTROL_OFFSET + 12); // cmsg_type
	for (const [index, fd] of descriptors.entries()) message.writeInt32LE(fd, CONTROL_OFFSET + 16 + 4 * index);
	const sent = Number(native.sendmsg(socket, ptr(message), 0x4000)); // MSG_NOSIGNAL
	if (sent !== 1) fail("sendmsg");
}

/** Receive a complete descriptor bundle, or fail before telling the gate its task may start. */
export function receiveReportLocks(socket: number, count: number): number[] {
	native ??= load();
	const message = packet(count);
	const received = Number(native.recvmsg(socket, ptr(message), 0x40000000)); // MSG_CMSG_CLOEXEC
	if (received < 0) fail("recvmsg");
	if (
		received !== 1 ||
		(message.readInt32LE(48) & 8) !== 0 || // MSG_CTRUNC
		message.readBigUInt64LE(CONTROL_OFFSET) !== BigInt(16 + 4 * count) ||
		message.readInt32LE(CONTROL_OFFSET + 8) !== SOL_SOCKET ||
		message.readInt32LE(CONTROL_OFFSET + 12) !== SCM_RIGHTS
	)
		throw new Error("incomplete scoped report lock handoff");
	return Array.from({ length: count }, (_, index) => message.readInt32LE(CONTROL_OFFSET + 16 + 4 * index));
}

export function reportLockCount(value: string): number {
	const count = Number(value);
	if (!Number.isInteger(count) || count < 1 || count > SCM_MAX_FD)
		throw new Error("invalid scoped report lock count");
	return count;
}

export function closeReportLocks(descriptors: number[]): void {
	for (const fd of descriptors) closeSync(fd);
}
