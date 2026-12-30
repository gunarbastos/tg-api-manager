// A private TCP tunnel over the VM's existing authenticated transfer share.
// Only the guest listens. Both ends are restricted to one loopback port.
import {
  closeSync,
  existsSync,
  linkSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, connect, type Socket } from "node:net";
import { join } from "node:path";
import { once } from "node:events";

function existsError(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}

export async function relay(
  dir: string,
  port: number,
  guest: boolean,
  fail: (error: Error) => void,
) {
  const input = join(dir, guest ? "response-" : "request-");
  const output = join(dir, guest ? "request-" : "response-");
  const sockets = new Map<number, Socket>();
  const pending: string[] = [];
  let tx = 0,
    rx = 0,
    serial = 0;
  let closed = false;

  // One atomically published file per chunk. A four-byte connection ID
  // multiplexes sockets. An empty payload closes the corresponding stream.
  function send(id: number, data: Buffer) {
    const target = output + String(tx++);
    const packet = Buffer.allocUnsafe(data.length + 4);
    packet.writeUInt32LE(id);
    data.copy(packet, 4);
    writeFileSync(target + ".part", packet);
    if (guest) renameSync(target + ".part", target);
    else pending.push(target);
  }

  function guarded(fn: () => void) {
    if (closed) return;
    try {
      fn();
    } catch (error) {
      close();
      fail(error instanceof Error ? error : Error("Windows relay failed"));
    }
  }

  function track(socket: Socket, id: number) {
    sockets.set(id, socket);
    socket.on("data", (bytes: Buffer) => {
      guarded(() => {
        send(id, bytes);
      });
    });
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      if (sockets.delete(id))
        guarded(() => {
          send(id, Buffer.alloc(0));
        });
    });
  }

  function pump() {
    // Windows caches negative SMB lookups for seconds. A CREATE_NEW probe
    // goes to the server. The host uses an exclusive link so it can never
    // replace a guest probe while the guest is removing it.
    while (pending[0]) {
      const name = pending[0];
      try {
        linkSync(name + ".part", name);
      } catch (error) {
        if (existsError(error)) break;
        throw error;
      }
      unlinkSync(name + ".part");
      pending.shift();
    }
    const name = input + String(rx);
    if (guest) {
      try {
        closeSync(openSync(name, "wx"));
        unlinkSync(name);
        return;
      } catch (error) {
        if (!existsError(error)) throw error;
      }
    } else if (!existsSync(name)) return;
    // The guest can briefly see its deleted probe or an SMB sharing violation.
    // Retry the same packet without advancing the sequence.
    try {
      renameSync(name, name + ".read");
    } catch (error) {
      if (
        guest &&
        error instanceof Error &&
        "code" in error &&
        ["ENOENT", "EPERM", "EBUSY"].includes(String(error.code))
      )
        return;
      throw error;
    }
    const bytes = readFileSync(name + ".read");
    unlinkSync(name + ".read");
    if (guest && bytes.length === 0) return; // A stale empty SMB probe.
    rx++;
    const id = bytes.readUInt32LE();
    if (bytes.length === 4) {
      sockets.get(id)?.end();
      sockets.delete(id);
      return;
    }
    if (!guest && !sockets.has(id)) {
      track(connect(port, "127.0.0.1"), id);
    }
    sockets.get(id)?.write(bytes.subarray(4));
  }

  const server = guest
    ? createServer((socket) => {
        track(socket, ++serial);
      })
    : undefined;
  if (server) {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    server.on("error", fail);
  }
  const timer = setInterval(() => {
    guarded(pump);
  }, 5);
  function close() {
    closed = true;
    clearInterval(timer);
    server?.close();
    for (const socket of sockets.values()) socket.destroy();
    sockets.clear();
  }
  return close;
}
