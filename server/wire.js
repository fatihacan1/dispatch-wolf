// Frames on a peer connection: [u32 length][u8 kind][payload]
// kind 1: JSON message. kind 2: [u16 header length][JSON header][raw bytes] (file chunks).
export const MAX_FRAME = 4 * 1024 * 1024;

export function encodeJson(msg) {
  const body = Buffer.from(JSON.stringify(msg));
  const out = Buffer.allocUnsafe(5 + body.length);
  out.writeUInt32BE(body.length + 1, 0); out[4] = 1; body.copy(out, 5);
  return out;
}

export function encodeBinary(header, bytes) {
  const h = Buffer.from(JSON.stringify(header));
  const out = Buffer.allocUnsafe(7 + h.length + bytes.length);
  out.writeUInt32BE(3 + h.length + bytes.length, 0); out[4] = 2;
  out.writeUInt16BE(h.length, 5); h.copy(out, 7); bytes.copy(out, 7 + h.length);
  return out;
}

// Calls onFrame(msg, bytes|null) for every complete frame; throws on a broken stream.
export function decoder(onFrame) {
  let buf = Buffer.alloc(0);
  return chunk => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 4) {
      const len = buf.readUInt32BE(0);
      if (len < 1 || len > MAX_FRAME) throw new Error('bad frame length ' + len);
      if (buf.length < 4 + len) break;
      const kind = buf[4];
      const payload = buf.subarray(5, 4 + len);
      buf = buf.subarray(4 + len);
      if (kind === 1) onFrame(JSON.parse(payload.toString()), null);
      else if (kind === 2) {
        const hl = payload.readUInt16BE(0);
        onFrame(JSON.parse(payload.subarray(2, 2 + hl).toString()), Buffer.from(payload.subarray(2 + hl)));
      } else throw new Error('bad frame kind ' + kind);
    }
  };
}
