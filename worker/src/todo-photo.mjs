/**
 * The photo in a To do's report (issue #1475, REQ-CONSOLE-SECURITY, DES-TODO-PHOTO): what a file a person hands over must be before
 * it is kept, and what is kept of it. Bytes in, bytes out: no store, no route, no clock.
 *
 * BUILT AGAIN, NOT CLEANED. A camera writes the place, the device and the time into a photo, in more spots than anybody lists, and
 * an editor adds its own. So nothing is taken out by name: the file is read part by part and written anew from the few parts a
 * reader needs to draw it, each held to its form, and whatever else it held is not in what comes out. One hidden fact stays, which
 * way up it goes, since without it a phone's photo lies on its side: it is written anew too, alone. What stands inside the packed picture
 * data itself, and in the tables and colours it is drawn with, is kept as it is: only a reader that decodes it could tell values that draw
 * nothing, and no camera writes there. A table or a colour list no part of the picture is drawn with is left out.
 *
 * WHAT IT IS, ITS BYTES SAY. Its name and what the browser calls it are never asked. JPEG, PNG and WebP, one still picture each;
 * its size in pixels is read from its header, before anybody decodes it, so a small file cannot unpack into a huge one.
 *
 * REJECTED: an image library, which would be a native dependency of every console and worker for three formats' containers; and
 * decoding and encoding it again, which only such a library can and the browser did already (`TODO_PHOTO_MAX_SIDE`).
 */
import { createHash } from "node:crypto";
import { crc32, inflateSync } from "node:zlib";

/** The most bytes a photo has, before and after it is built again. */
export const TODO_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
/** The longest side in pixels: what the form makes a larger one before it sends it (`todo-photo` in the console's script). */
export const TODO_PHOTO_MAX_SIDE = 2048;
/** How long one that was added and not reported is kept, and what all of them together may take of Valkey. */
export const TODO_PHOTO_UNREPORTED_MS = 60 * 60_000;
export const TODO_PHOTOS_TOTAL_MAX = 100 * 1024 * 1024;
/** What a photo may be, by its bytes, and the file name's end each has where a run reads it. */
export const TODO_PHOTO_TYPES = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" });

/** The name a report's photo has beside its run's other inputs, and the path that run reads it at. Its own name was never asked. */
export const todoPhotoName = (type) => `todo-photo.${TODO_PHOTO_TYPES[type]}`;
export const todoPhotoPath = (type) => `/job/${todoPhotoName(type)}`;

/** Why a file is not taken, as a person reads it. Closed: no word of the file is ever in one. */
export const TODO_PHOTO_REFUSALS = Object.freeze({
	"photo-empty": "The file is empty.",
	"photo-too-large": "The photo is larger than 2 MB. Make it smaller, or take a new one, and add it again.",
	"photo-too-wide": "The photo is larger than 2048 pixels on a side. Make it smaller and add it again.",
	"photo-heic": "This is a HEIC photo, which the console does not take. Save it as JPEG and add it again.",
	"photo-type": "This file is no photo the console takes. Add a JPEG, PNG or WebP photo.",
	"photo-moving": "This is a moving picture. Add one still photo.",
	"photo-damaged": "The photo is damaged or cut off. Take it again, or save it again, and add that.",
});

class Refused extends Error {
	constructor(reason) {
		super(reason);
		this.reason = reason;
	}
}
const no = (reason) => {
	throw new Refused(reason);
};
const damaged = () => no("photo-damaged");

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ascii = (bytes, at, length) => bytes.toString("latin1", at, at + length);

/** `{ width, height }` as a header says it, held to the longest side. */
function sized(width, height) {
	if (width < 1 || height < 1) damaged();
	if (width > TODO_PHOTO_MAX_SIDE || height > TODO_PHOTO_MAX_SIDE) no("photo-too-wide");
	return { width, height };
}

/** Which way up an EXIF block says its picture goes, 2 to 8, or null: upright, or a block nobody can read, which then says nothing. */
function orientationOf(tiff) {
	if (tiff.length < 14) return null;
	const order = ascii(tiff, 0, 2);
	if (order !== "II" && order !== "MM") return null;
	const little = order === "II";
	const u16 = (at) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
	const u32 = (at) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
	if (u16(2) !== 42) return null;
	const start = u32(4);
	if (start < 8 || start + 2 > tiff.length) return null;
	const entries = u16(start);
	for (let i = 0; i < entries; i++) {
		const at = start + 2 + i * 12;
		if (at + 12 > tiff.length) return null;
		if (u16(at) !== 0x0112) continue;
		const way = u16(at + 8);
		return u16(at + 2) === 3 && u32(at + 4) === 1 && way >= 2 && way <= 8 ? way : null;
	}
	return null;
}

/** An EXIF block that says which way up the picture goes and nothing else. */
function exifOf(orientation) {
	const out = Buffer.alloc(26);
	out.write("MM", 0, "latin1");
	out.writeUInt16BE(42, 2);
	out.writeUInt32BE(8, 4);
	out.writeUInt16BE(1, 8);
	out.writeUInt16BE(0x0112, 10);
	out.writeUInt16BE(3, 12);
	out.writeUInt32BE(1, 14);
	out.writeUInt16BE(orientation, 18);
	return out;
}

const EXIF_HEAD = Buffer.from("Exif\0\0", "latin1");
const ADOBE_HEAD = Buffer.from("Adobe", "latin1");

/**
 * The tables of a JPEG's table segment, `[[name, bytes]]`, each by what a scan calls it: quantization `q0` to `q3` (0xdb), Huffman `d0` to
 * `d3` and `a0` to `a3` (0xc4), its restart interval `r` (0xdd). Null where it is not tables from end to end.
 */
function jpegTables(marker, body) {
	if (marker === 0xdd) return body.length === 2 ? [["r", body]] : null;
	const tables = [];
	let at = 0;
	while (at < body.length) {
		const from = at;
		const head = body[at++];
		if (head >> 4 > 1 || (head & 15) > 3) return null;
		if (marker === 0xdb) at += head >> 4 === 1 ? 128 : 64;
		else {
			if (at + 16 > body.length) return null;
			const values = body.subarray(at, at + 16).reduce((sum, n) => sum + n, 0);
			if (values > 256) return null;
			at += 16 + values;
		}
		if (at > body.length) return null;
		tables.push([`${marker === 0xdb ? "q" : head >> 4 === 0 ? "d" : "a"}${head & 15}`, body.subarray(from, at)]);
	}
	return tables.length > 0 ? tables : null;
}

/** The names of the tables a scan is drawn with, by its own header and the quantization each part of the picture has (`quant`), or null where it names a part the picture has not.
 * `whole`: a picture that is not progressive has both Huffman tables in every scan, whatever the scan says of which part it holds. */
function jpegScanTables(body, quant, whole) {
	const count = body[0];
	const [start, end] = [body[1 + count * 2], body[2 + count * 2]];
	const names = new Set(["r"]);
	for (let i = 0; i < count; i++) {
		const [part, tables] = [body[1 + i * 2], body[2 + i * 2]];
		if (!quant.has(part)) return null;
		for (const table of quant.get(part)) names.add(`q${table}`);
		if (whole || start === 0) names.add(`d${tables >> 4}`);
		if (whole || end > 0) names.add(`a${tables & 15}`);
	}
	return names;
}

/** A JPEG segment: its marker, its length and its body. */
function segment(marker, body) {
	const head = Buffer.alloc(4);
	head[0] = 0xff;
	head[1] = marker;
	head.writeUInt16BE(body.length + 2, 2);
	return Buffer.concat([head, body]);
}

/**
 * A JPEG: its tables, its one frame and its scans, up to the end it says itself. Every application segment and comment is left out:
 * the EXIF block (rebuilt with its orientation alone), its thumbnail, XMP, IPTC, the colour profile and a maker's own; and what
 * comes after the end, where phones keep a second picture or a video. Adobe's segment holds how the colours are written, without
 * which some files come out in false colours: it is written anew with that one byte. A table is written right before the first scan
 * that is drawn with it, the last of its name that stood before that scan, so one that draws nothing is not written.
 */
/** The most scans of one JPEG: a progressive photo has about ten, and each one is a pass over the whole picture for whoever draws it. */
const JPEG_SCANS_MAX = 100;

function jpegOf(bytes) {
	const parts = [];
	// The tables read and not written yet, by name, and which quantization each part of the picture has.
	const tables = new Map();
	const quant = new Map();
	let whole = true;
	let size = null;
	let orientation = null;
	let adobe = null;
	let scans = 0;
	let at = 2;
	for (;;) {
		if (at + 1 >= bytes.length || bytes[at] !== 0xff) damaged();
		// Any number of 0xff may stand before a marker.
		while (at + 1 < bytes.length && bytes[at + 1] === 0xff) at++;
		if (at + 1 >= bytes.length) damaged();
		const marker = bytes[at + 1];
		at += 2;
		if (marker === 0xd9) break;
		if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8)) damaged();
		if (at + 2 > bytes.length) damaged();
		const length = bytes.readUInt16BE(at);
		if (length < 2 || at + length > bytes.length) damaged();
		const body = bytes.subarray(at + 2, at + length);
		at += length;
		if (marker === 0xe1 && body.subarray(0, 6).equals(EXIF_HEAD)) {
			orientation ??= orientationOf(body.subarray(6));
			continue;
		}
		if (marker === 0xee && body.length >= 12 && body.subarray(0, 5).equals(ADOBE_HEAD)) {
			adobe ??= body[11];
			continue;
		}
		if (marker >= 0xe0) continue;
		const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
		if (frame) {
			// Baseline, extended and progressive, which is what a camera and a browser write and what every reader draws.
			if (marker > 0xc2 || size !== null || body.length < 6 || body.length !== 6 + body[5] * 3) damaged();
			size = sized(body.readUInt16BE(3), body.readUInt16BE(1));
			if (body[5] !== 1 && body[5] !== 3 && body[5] !== 4) damaged();
			for (let i = 6; i < body.length; i += 3) quant.set(body[i], [...(quant.get(body[i]) ?? []), body[i + 2]]);
			whole = marker !== 0xc2;
			parts.push(segment(marker, body));
			continue;
		}
		if (marker === 0xda) {
			if (size === null || body.length < 1 || body.length !== 4 + body[0] * 2) damaged();
			for (const name of jpegScanTables(body, quant, whole) ?? damaged()) {
				if (!tables.has(name)) continue;
				parts.push(segment({ q: 0xdb, r: 0xdd }[name[0]] ?? 0xc4, tables.get(name)));
				tables.delete(name);
			}
			// Its picture data, up to the next marker that is no restart and no escaped 0xff.
			const from = at;
			while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0 && bytes[at + 1] !== 0xff && !(bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7))) at++;
			if (at + 1 >= bytes.length || at === from) damaged();
			parts.push(segment(marker, body), bytes.subarray(from, at));
			if (++scans > JPEG_SCANS_MAX) damaged();
			continue;
		}
		// Its tables (Huffman, quantization) and its restart interval. Anything else is no part of a photo anybody here reads.
		if (marker !== 0xc4 && marker !== 0xdb && marker !== 0xdd) damaged();
		for (const [name, table] of jpegTables(marker, body) ?? damaged()) tables.set(name, table);
	}
	if (size === null || scans === 0) damaged();
	const head = [Buffer.from([0xff, 0xd8])];
	if (adobe !== null && adobe <= 2) head.push(segment(0xee, Buffer.concat([ADOBE_HEAD, Buffer.from([0, 100, 0, 0, 0, 0, adobe])])));
	if (orientation !== null) head.push(segment(0xe1, Buffer.concat([EXIF_HEAD, exifOf(orientation)])));
	return { type: "image/jpeg", ...size, bytes: Buffer.concat([...head, ...parts, Buffer.from([0xff, 0xd9])]) };
}

function pngChunk(type, body) {
	const out = Buffer.alloc(body.length + 12);
	out.writeUInt32BE(body.length, 0);
	out.write(type, 4, "latin1");
	body.copy(out, 8);
	out.writeUInt32BE(crc32(out.subarray(4, body.length + 8)), body.length + 8);
	return out;
}

/** The bytes a PNG's lines take once unpacked, from its header: one filter byte a line, over the seven passes of an interlaced one. */
function pngLinesBytes({ width, height, bits, interlaced }) {
	const pass = (w, h) => (w === 0 || h === 0 ? 0 : h * (1 + Math.ceil((w * bits) / 8)));
	if (!interlaced) return pass(width, height);
	const step = (size, start, by) => Math.max(0, Math.ceil((size - start) / by));
	return [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]].reduce((sum, [x, y, dx, dy]) => sum + pass(step(width, x, dx), step(height, y, dy)), 0);
}

/** The depths each of PNG's colour types may have, and its channels. */
const PNG_COLOURS = Object.freeze({ 0: [[1, 2, 4, 8, 16], 1], 2: [[8, 16], 3], 3: [[1, 2, 4, 8], 1], 4: [[8, 16], 2], 6: [[8, 16], 4] });

/**
 * A PNG: its header, its palette, its transparency, how light it is meant to be and its picture. Every text, time, profile, EXIF
 * block and maker's own chunk is left out, and so is what stands after its picture inside the packed data or after its end. The
 * picture is unpacked once, to the size its header gives and no byte further, so a cut-off one is told from a whole one here.
 */
function pngOf(bytes) {
	let at = PNG_SIGNATURE.length;
	let header = null;
	let ended = false;
	let orientation = null;
	const before = new Map();
	const packed = [];
	while (at < bytes.length) {
		if (at + 12 > bytes.length) damaged();
		const length = bytes.readUInt32BE(at);
		if (length > bytes.length - at - 12) damaged();
		const type = ascii(bytes, at + 4, 4);
		const body = bytes.subarray(at + 8, at + 8 + length);
		if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes.subarray(at + 4, at + 8 + length)) !== bytes.readUInt32BE(at + 8 + length)) damaged();
		at += length + 12;
		if (header === null) {
			if (type !== "IHDR" || length !== 13) damaged();
			const [depths, channels] = PNG_COLOURS[body[9]] ?? damaged();
			if (!depths.includes(body[8]) || body[10] !== 0 || body[11] !== 0 || body[12] > 1) damaged();
			header = { ...sized(body.readUInt32BE(0), body.readUInt32BE(4)), colour: body[9], bits: body[8] * channels, interlaced: body[12] === 1, body };
		} else if (type === "IEND") {
			ended = true;
			break;
		} else if (type === "IDAT") packed.push(body);
		else if (type === "acTL") no("photo-moving");
		else if (type === "eXIf") orientation ??= orientationOf(body);
		else if (type === "PLTE") {
			if (packed.length > 0 || before.has(type) || length === 0 || length > 768 || length % 3 !== 0) damaged();
			before.set(type, body);
		} else if (type === "tRNS") {
			// One value a palette entry at most, else one colour, by its colour type; a picture with its own transparency has none.
			const fits = header.colour === 3 ? length >= 1 && length <= (before.get("PLTE")?.length ?? 0) / 3 : length === { 0: 2, 2: 6 }[header.colour];
			if (packed.length > 0 || !fits) damaged();
			before.set(type, body);
		} else if ((type === "gAMA" && length === 4) || (type === "sRGB" && length === 1)) before.set(type, body);
		// A chunk a reader must know to draw it (its first letter a capital) and that is none of the above.
		else if (/^[A-Z]/.test(type)) damaged();
	}
	if (header === null || !ended || packed.length === 0 || (header.colour === 3 && !before.has("PLTE"))) damaged();
	const data = Buffer.concat(packed);
	const lines = pngLinesBytes(header);
	let used;
	try {
		const { buffer, engine } = inflateSync(data, { info: true, maxOutputLength: lines });
		if (buffer.length !== lines) damaged();
		used = engine.bytesWritten;
	} catch {
		damaged();
	}
	const { width, height } = header;
	const out = [PNG_SIGNATURE, pngChunk("IHDR", header.body)];
	// The colours of any other kind of picture are a hint for screens with few of them, which draws nothing here.
	if (header.colour !== 3) before.delete("PLTE");
	for (const type of ["gAMA", "sRGB", "PLTE", "tRNS"]) if (before.has(type)) out.push(pngChunk(type, before.get(type)));
	if (orientation !== null) out.push(pngChunk("eXIf", exifOf(orientation)));
	out.push(pngChunk("IDAT", data.subarray(0, used)), pngChunk("IEND", Buffer.alloc(0)));
	return { type: "image/png", width, height, bytes: Buffer.concat(out) };
}

function webpChunk(type, body) {
	const out = Buffer.alloc(8 + body.length + (body.length % 2));
	out.write(type, 0, "latin1");
	out.writeUInt32LE(body.length, 4);
	body.copy(out, 8);
	return out;
}

/** The size a WebP's picture data gives itself, lossy (`VP8 `) or lossless (`VP8L`). */
function webpSize(type, body) {
	if (type === "VP8 ") {
		// A key frame, its start code, and the partition its header promises inside it.
		if (body.length < 10 || (body[0] & 1) !== 0 || body.readUIntBE(3, 3) !== 0x9d012a || (body.readUIntLE(0, 3) >> 5) + 10 > body.length) damaged();
		return sized(body.readUInt16LE(6) & 0x3fff, body.readUInt16LE(8) & 0x3fff);
	}
	if (body.length < 5 || body[0] !== 0x2f) damaged();
	const bits = body.readUInt32LE(1);
	if (bits >>> 29 !== 0) damaged();
	return { ...sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1), alpha: ((bits >>> 28) & 1) === 1 };
}

/** A WebP: its picture, its transparency, and the header it needs for those two. Its EXIF, XMP and colour profile, and any chunk of a maker's own, are left out. */
function webpOf(bytes) {
	const end = 8 + bytes.readUInt32LE(4);
	if (end > bytes.length || end < 20) damaged();
	let at = 12;
	let canvas = null;
	let picture = null;
	let alpha = null;
	let orientation = null;
	while (at < end) {
		if (at + 8 > end) damaged();
		const type = ascii(bytes, at, 4);
		const length = bytes.readUInt32LE(at + 4);
		if (length > end - at - 8) damaged();
		const body = bytes.subarray(at + 8, at + 8 + length);
		at += 8 + length + (length % 2);
		if (type === "VP8X") {
			if (canvas !== null || picture !== null || length !== 10) damaged();
			if ((body[0] & 0x02) !== 0) no("photo-moving");
			canvas = sized(body.readUIntLE(4, 3) + 1, body.readUIntLE(7, 3) + 1);
		} else if (type === "ANIM" || type === "ANMF") no("photo-moving");
		else if (type === "ALPH") {
			if (alpha !== null || picture !== null || length < 2) damaged();
			alpha = body;
		} else if (type === "VP8 " || type === "VP8L") {
			if (picture !== null) damaged();
			picture = { type, body, size: webpSize(type, body) };
		} else if (type === "EXIF") orientation ??= orientationOf(body.subarray(0, 6).equals(EXIF_HEAD) ? body.subarray(6) : body);
	}
	if (picture === null) damaged();
	const { width, height } = picture.size;
	if (canvas !== null && (canvas.width !== width || canvas.height !== height)) damaged();
	const lossy = picture.type === "VP8 ";
	const chunks = [];
	if ((lossy && alpha !== null) || orientation !== null) {
		const head = Buffer.alloc(10);
		head[0] = ((lossy ? alpha !== null : picture.size.alpha) ? 0x10 : 0) | (orientation !== null ? 0x08 : 0);
		head.writeUIntLE(width - 1, 4, 3);
		head.writeUIntLE(height - 1, 7, 3);
		chunks.push(webpChunk("VP8X", head));
	}
	if (lossy && alpha !== null) chunks.push(webpChunk("ALPH", alpha));
	chunks.push(webpChunk(picture.type, picture.body));
	if (orientation !== null) chunks.push(webpChunk("EXIF", exifOf(orientation)));
	const body = Buffer.concat(chunks);
	const head = Buffer.alloc(12);
	head.write("RIFF", 0, "latin1");
	head.writeUInt32LE(4 + body.length, 4);
	head.write("WEBP", 8, "latin1");
	return { type: "image/webp", width, height, bytes: Buffer.concat([head, body]) };
}

/** The first brands of a HEIC or AVIF file, which a phone writes and few browsers draw. */
const HEIF_BRANDS = Object.freeze(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1", "avif", "avis"]);

/**
 * The photo as it is kept: `{ ok: true, photo: { type, width, height, bytes, digest } }`, `digest` the sha256 of the bytes that are
 * kept, or `{ refused }`, a key of `TODO_PHOTO_REFUSALS`. Nothing of a refused file is in the answer.
 */
export function readTodoPhoto(input) {
	const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input ?? []);
	if (bytes.length === 0) return { refused: "photo-empty" };
	if (bytes.length > TODO_PHOTO_MAX_BYTES) return { refused: "photo-too-large" };
	try {
		let photo;
		if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) photo = jpegOf(bytes);
		else if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) photo = pngOf(bytes);
		else if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") photo = webpOf(bytes);
		else return { refused: bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp" && HEIF_BRANDS.includes(ascii(bytes, 8, 4)) ? "photo-heic" : "photo-type" };
		// Written anew a file can be a little larger, where its tables shared a segment.
		if (photo.bytes.length > TODO_PHOTO_MAX_BYTES) return { refused: "photo-too-large" };
		return { ok: true, photo: { ...photo, digest: createHash("sha256").update(photo.bytes).digest("hex") } };
	} catch (error) {
		// A read past the end is a file that ends too soon; a refusal says its own reason.
		if (error instanceof Refused) return { refused: error.reason };
		if (error instanceof RangeError) return { refused: "photo-damaged" };
		throw error;
	}
}
