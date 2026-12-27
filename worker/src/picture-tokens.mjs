/**
 * How many input tokens the pictures in a request can cost, for whoever bounds a call before it is sent: the run's own meter
 * (usage-meter.mjs in the job image) and the model relay on the worker's machine (model-relay-cap.mjs, issue #1311).
 *
 * TWO COPIES, BYTE FOR BYTE: `image/runner/src/picture-tokens.mjs` and `worker/src/picture-tokens.mjs`, held equal by a test, since the
 * image holds no file of the worker: a picture the meter let through must not be refused by the relay. A leaf: it imports nothing.
 */

/** pi's default image resize box (pi-coding-agent utils/image-resize-core.js, pinned by needle). */
export const IMAGE_RESIZE_MAX = Object.freeze({ width: 2000, height: 2000 });
/**
 * Input tokens one image can cost in pi's resize box (2000 x 2000), per api. Provider billing rules, not pi facts,
 * so each is stated with its arithmetic, for the family each api natively serves:
 *   - the openai apis (completions, responses, azure, codex, decisions): gpt-4o-mini's high-detail tiles, base 2,833 plus
 *     5,667 per 512 px tile. Inside a 2000 box the most tiles is 4 x 2 = 8 (a 2000 x 750 image: no side over
 *     2048, the shortest side under 768 so not scaled), so 2,833 + 8 x 5,667 = 48,169. gpt-4o's 85 + 170 per tile
 *     and the 32 px patch counts (2000 x 2000 is 3,969 patches) are below it;
 *   - mistral-conversations: Pixtral's 16 px patches plus one break token per row, unscaled at 2000:
 *     125 x 125 + 125 = 15,750;
 *   - every other priced api: Anthropic's w x h / 750 = 2000 x 2000 / 750 = 5,334 (Claude direct and on Bedrock;
 *     Gemini's 768 px tiles at 258 each, 9 x 258 = 2,322, are below it).
 * The ceiling is the larger of the api's and the model FAMILY's (familyImageCeiling): a gateway serves one
 * family over another family's api (vercel-ai-gateway's gpt-4o-mini on anthropic-messages, Bedrock's Pixtral on
 * bedrock-converse-stream), and the family decides how its images are billed.
 * A model that declares a larger resize box scales the ceiling by the area ratio.
 */
export const IMAGE_TOKEN_CEILINGS = Object.freeze({
	"openai-completions": 48_169,
	"openai-responses": 48_169,
	"azure-openai-responses": 48_169,
	"openai-codex-responses": 48_169,
	// OpenAI's Decisions classifier (pi 1.1.0) sends a classify call's images as they are, without pi's resize; the
	// tile count is still bounded by OpenAI's own downscale, which is what 48,169 is derived from.
	"openai-decisions": 48_169,
	"mistral-conversations": 15_750,
	default: 5_334,
});

/** The family ceiling a model id implies, by name: OpenAI's (48,169) or Mistral's (15,750), else 0. */
/** Any `gpt-` id (gpt-4o, gpt-4.1, gpt-5...), or an o-series id (`o1`, `o3-mini`, `openai/o4-mini`). */
const OPENAI_FAMILY = /gpt-|(?:^|[/:.])o\d/i;
const MISTRAL_FAMILY = /pixtral|mistral|ministral|magistral|devstral|codestral/i;
function familyImageCeiling(id) {
	if (typeof id !== "string") return 0;
	if (OPENAI_FAMILY.test(id)) return IMAGE_TOKEN_CEILINGS["openai-completions"];
	if (MISTRAL_FAMILY.test(id)) return IMAGE_TOKEN_CEILINGS["mistral-conversations"];
	return 0;
}

/** How much of a picture is read to find its size: past a camera's own blocks, each at most 64 KB, and no further. */
const PICTURE_HEAD_BYTES = 256 * 1024;

/** The size in pixels a JPEG, PNG or WebP gives itself, `{ width, height }`, or null for anything else or a header cut off. */
function pixelsOf(head) {
	const ascii = (at, length) => head.toString("latin1", at, at + length);
	const size = (width, height) => (width > 0 && height > 0 ? { width, height } : null);
	try {
		if (head.readUInt32BE(0) === 0x89504e47 && ascii(12, 4) === "IHDR") return size(head.readUInt32BE(16), head.readUInt32BE(20));
		if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
			const kind = ascii(12, 4);
			if (kind === "VP8X") return size(head.readUIntLE(24, 3) + 1, head.readUIntLE(27, 3) + 1);
			if (kind === "VP8 ") return size(head.readUInt16LE(26) & 0x3fff, head.readUInt16LE(28) & 0x3fff);
			if (kind !== "VP8L") return null;
			const bits = head.readUInt32LE(21);
			return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
		}
		if (head.readUInt16BE(0) !== 0xffd8) return null;
		for (let at = 2; ; at += 2 + head.readUInt16BE(at + 2)) {
			while (head[at] === 0xff && head[at + 1] === 0xff) at++;
			const marker = head[at + 1];
			if (head[at] !== 0xff || marker < 0xc0 || marker === 0xda || (marker >= 0xd0 && marker <= 0xd9)) return null;
			if (marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return size(head.readUInt16BE(at + 7), head.readUInt16BE(at + 5));
		}
	} catch {
		// Read past what there is: it does not say its size.
		return null;
	}
}

/**
 * The picture an image block carries in the request itself, `{ width, height, length }`: its size by its own header and how
 * many bytes of the serialised request it takes. Null for one that is a link, or whose size nobody can read here. The forms
 * are those the pinned pi-ai writes: base64 beside its type, as a data URL, and Bedrock's bytes.
 */
function pictureOf(block) {
	const raw = block.image?.source?.bytes;
	if (raw instanceof Uint8Array) {
		const pixels = pixelsOf(Buffer.from(raw.buffer, raw.byteOffset, Math.min(raw.byteLength, PICTURE_HEAD_BYTES)));
		return pixels === null ? null : { ...pixels, length: JSON.stringify(raw).length };
	}
	const url = [block.image_url?.url, block.image_url, block.imageUrl?.url, block.imageUrl].find((value) => typeof value === "string");
	const data = url === undefined ? [block.data, block.source?.data, block.inlineData?.data].find((value) => typeof value === "string") : /^data:image\/[a-z0-9.+-]+;base64,/i.test(url) ? url.slice(url.indexOf(",") + 1) : undefined;
	if (data === undefined) return null;
	const pixels = pixelsOf(Buffer.from(data.slice(0, Math.ceil(PICTURE_HEAD_BYTES / 3) * 4), "base64"));
	// Base64 stands in JSON as it is; what is none counts as what it takes there.
	return pixels === null || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(data) ? null : { ...pixels, length: data.length };
}

/**
 * Where the pinned pi-ai puts what a message or a tool's result holds, in its own context and in each request it writes: `content` (nearly all),
 * `parts` (Google), `output` (Responses), `result` (Google's interactions). Only there does an image count by its pixels.
 */
const IMAGE_HOLDER_KEYS = Object.freeze(["content", "parts", "output", "result"]);
/** What stays text for good: a call's arguments under each name they have (`input` beside a call's `name` too), a tool's declaration, and what a result keeps for the console. */
const IMAGE_TEXT_KEYS = Object.freeze(["arguments", "args", "tools", "details", "response"]);

/**
 * Input tokens an image costs beyond its own bytes (PR #534's review). Providers bill an image by its PIXELS,
 * not by its base64 length: a 2000 x 2000 one-bit PNG is 756 bytes and about 1,590 Anthropic tokens. So each
 * image block in the request counts at least a per-image ceiling: the larger of its api's (IMAGE_TOKEN_CEILINGS) and
 * its model family's, for pi's 2000 x 2000 resize box, scaled up for a model that declares a larger box. And one whose
 * own header says it fits in that box (`pictureOf`) counts no more than it (issue #1475): the ceiling is what its
 * pixels can cost, and a phone's photo is 500 KB, which read as a token a byte is more than most caps hold. Any other
 * image, one too large, in a form nobody read here, or where a provider reads text (a tool call's arguments), still counts
 * its bytes where they are more.
 * Limits, named in DES-DOLLAR-RESERVE-AND-SETTLE: an image an extension adds without pi's resize can be larger
 * than the box, and the ceilings are provider billing rules for the families catalogued today.
 */
export function imageAllowance(model, context) {
	const resize = model?.inputLimits?.images?.resize;
	const width = Number.isFinite(resize?.maxWidth) && resize.maxWidth > 0 ? Math.max(resize.maxWidth, IMAGE_RESIZE_MAX.width) : IMAGE_RESIZE_MAX.width;
	const height = Number.isFinite(resize?.maxHeight) && resize.maxHeight > 0 ? Math.max(resize.maxHeight, IMAGE_RESIZE_MAX.height) : IMAGE_RESIZE_MAX.height;
	const perApi = Math.max(IMAGE_TOKEN_CEILINGS[model?.api] ?? IMAGE_TOKEN_CEILINGS.default, familyImageCeiling(model?.id));
	const ceiling = Math.ceil((perApi * width * height) / (IMAGE_RESIZE_MAX.width * IMAGE_RESIZE_MAX.height));
	let extra = 0;
	// Every occurrence counts, shared references included: JSON.stringify sends a block once per reference, and a
	// cycle has already made the context unboundable before this runs.
	// `seen` whether a provider reads an image here as one: null not yet, true in what a message or a tool's result holds, and false for good
	// in what a tool was called with or is declared by, which a provider bills as text whatever it looks like.
	const walk = (value, seen = null) => {
		if (value === null || typeof value !== "object") return;
		if (Array.isArray(value)) {
			for (const item of value) walk(item, seen);
			return;
		}
		if (["image", "image_url", "input_image"].includes(value.type) || value.image?.source || value.inlineData?.mimeType?.startsWith("image/")) {
			const size = Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
			const picture = seen === true && size > ceiling ? pictureOf(value) : null;
			const fits = picture !== null && picture.width <= width && picture.height <= height;
			// What the block holds beside its picture (a name, a cache mark) stays counted as the text it is.
			extra += fits ? Math.min(0, ceiling - picture.length) : Math.max(0, ceiling - size);
			return;
		}
		for (const [key, item] of Object.entries(value)) {
			const text = seen === false || IMAGE_TEXT_KEYS.includes(key) || (key === "input" && typeof value.name === "string");
			walk(item, text ? false : IMAGE_HOLDER_KEYS.includes(key) ? true : seen);
		}
	};
	walk(context);
	return extra;
}
