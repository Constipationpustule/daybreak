// The binary form of the browser's protocol (CBOR). The browser speaks it itself: to write a long answer out as text takes
// it as long again as to find the answer, and nothing in its windows moves meanwhile.
const FALSE = 0xf4, TRUE = 0xf5, NULL = 0xf6, DOUBLE = 0xfb, LIST = 0x9f, OBJECT = 0xbf, END = 0xff;
/** The first three bits of all others. */
const NUMBER = 0, NEGATIVE = 1, UTF16 = 2, UTF8 = 3;
/** Lists and objects say first how many bytes they take: three bytes that announce it, and four with the number. */
const SIZED = [0xd8, 0x18, 0x5a], HEAD = 7;
/** Announces bytes that are no text, such as a picture. Written as text they are base64. */
const BYTES = 0xd6;

/** How many bytes a message takes that begins with `head`, or undefined as long as too few are there to say. */
export const sizeOf = (head) => head.length < HEAD ? undefined : HEAD + head.readUInt32BE(3);

/** Reads a message, leaving out the members named in `without` wherever they are: to pass over one takes no time. */
export function decode(bytes, without = new Set()) {
  let at = 0;
  const count = () => {
    const info = bytes[at++] & 31;
    if (info < 24) return info;
    const size = 1 << (info - 24);
    at += size;
    return size === 8 ? Number(bytes.readBigUInt64BE(at - 8)) : bytes.readUIntBE(at - size, size);
  };
  const text = (encoding) => {
    const length = count();
    return bytes.toString(encoding, at, at += length);
  };
  // The same few names come thousands of times. Each is made into text once, and found again byte by byte.
  const names = { next: [] };
  const name = () => {
    if (bytes[at] >> 5 === UTF16) return text("utf16le");
    const length = count(), start = at;
    let known = names;
    while (at < start + length) known = known.next[bytes[at++]] ??= { next: [] };
    return known.text ??= bytes.toString("utf8", start, at);
  };
  const skip = () => {
    const kind = bytes[at] >> 5;
    if (bytes[at] === SIZED[0]) at += HEAD + bytes.readUInt32BE(at + 3);
    else if (kind === UTF8 || kind === UTF16) {
      const length = count();
      at += length;
    } else read();
  };
  function read() {
    if (bytes[at] === SIZED[0]) at += HEAD;
    const first = bytes[at], kind = first >> 5;
    if (kind === UTF8) return text("utf8");
    if (kind === UTF16) return text("utf16le");
    if (kind === NUMBER) return count();
    if (kind === NEGATIVE) return -1 - count();
    at++;
    if (first === OBJECT) {
      const object = {};
      while (bytes[at] !== END) {
        const member = name();
        if (without.has(member)) skip();
        else if (member !== "__proto__") object[member] = read();
        else {Object.defineProperty(object, member, {
            value: read(),
            configurable: true,
            enumerable: true,
            writable: true,
          });}
      }
      at++;
      return object;
    }
    if (first === LIST) {
      const list = [];
      while (bytes[at] !== END) list.push(read());
      at++;
      return list;
    }
    if (first === DOUBLE) {
      const number = bytes.readDoubleBE(at);
      at += 8;
      return Number.isFinite(number) ? number : null;
    }
    if (first === BYTES) return text("base64");
    if (first === TRUE || first === FALSE) return first === TRUE;
    if (first === NULL) return null;
    throw new Error(`Not a message: byte ${first} at ${at - 1}`);
  }
  return read();
}

const head = (kind, count) => {
  const bytes = Buffer.alloc(count < 24 ? 1 : 5, kind << 5 | (count < 24 ? count : 26));
  if (count >= 24) bytes.writeUInt32BE(count, 1);
  return bytes;
};

/** Writes what JSON can hold. */
export function encode(value) {
  if (value === null) return Buffer.of(NULL);
  if (typeof value === "boolean") return Buffer.of(value ? TRUE : FALSE);
  if (typeof value === "string") {
    // Half of a pair of UTF-16 units, as a script may cut one, has no form in UTF-8.
    const whole = value.isWellFormed(), bytes = Buffer.from(value, whole ? "utf8" : "utf16le");
    return Buffer.concat([head(whole ? UTF8 : UTF16, bytes.length), bytes]);
  }
  if (typeof value === "number") {
    if (value === (value | 0) && !Object.is(value, -0)) {
      return value < 0 ? head(NEGATIVE, -1 - value) : head(NUMBER, value);
    }
    const bytes = Buffer.alloc(9, DOUBLE);
    bytes.writeDoubleBE(value, 1);
    return bytes;
  }
  const parts = Array.isArray(value)
    ? value.map((item) => encode(item ?? null))
    : Object.entries(value).flatMap(([name, member]) => member === undefined ? [] : [encode(name), encode(member)]);
  const body = Buffer.concat([Buffer.of(Array.isArray(value) ? LIST : OBJECT), ...parts, Buffer.of(END)]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([Buffer.from(SIZED), size, body]);
}
