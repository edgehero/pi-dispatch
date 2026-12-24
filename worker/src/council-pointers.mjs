/**
 * The words by which a text points at something that is not in it (issue #1241): an address, another item, a commit, a linked design, a file that
 * lays down what to do, a paper on somebody's desk. Two ask: the worker, of a request's own text (`pointsElsewhere`, council-request.mjs), which then
 * has no class; and the runner, of the passage a member quotes for what a request leans on (`readLook`, council.mjs), which then was not found.
 *
 * TWO COPIES, BYTE FOR BYTE: `worker/src/council-pointers.mjs` and `image/runner/src/council-pointers.mjs`, held equal by a test, since the image holds no file of
 * the worker. A leaf: it imports nothing.
 */

// What a text uses to name a thing that is not in it. The words are English ones; an address, a number and a commit are the same
// in any language.
const THING = "(?:issue|ticket|task|work item|story|epic|bug|pull request|merge request|pr|mr|discussion|thread|comment|conversation|review|run|commit|branch|release|milestone|design|spec|specification|document|doc|proposal|plan|draft|page|wiki|repo|repository|project|rfc|adr)s?";
/** What a forge or a tracker numbers. `page 2` and `release 2` are a part of the work, and no item. */
export const ITEM = "(?:issue|ticket|task|work item|story|epic|bug|pull request|merge request|pr|mr|discussion|commit|rfc|adr)s?";
/** A text that asks to act on what it names next. */
export const ACT = "(?:do|does|follow|apply|implement|build|make|use|carry out|proceed with|go (?:ahead )?with|stick to|keep to|take|pick|choose|run)";
/** Somebody, who is not whoever uses the product the work is on: "the option the user picked" is about the product. */
const SOMEBODY = "(?!(?:the |a |an |each |every |our |your )?(?:users?|callers?|clients?|visitors?|readers?)\\b)(?:\\S+ ){1,4}?";
/** What only NAMES a thing that is elsewhere: an address, a commit, a key, another item, a place where people talk. In a request each one is a pointer by itself. */
export const NAMES = Object.freeze([
	// An address: one with a scheme, `www.`, or a host with a path behind it.
	/\b[a-z][a-z0-9+.-]{1,20}:\/\//i, /\b(?:www\.|mailto:)/i, /\b(?:[a-z0-9-]+\.)+[a-z]{2,24}\/\S/i,
	// A commit, and a tracker's key. A standard's name (`UTF-8`, `SHA-256`) is no key.
	/\b(?=[a-f]*\d)(?=\d*[a-f])[a-f0-9]{7,40}\b/, /\b(?!(?:UTF|SHA|AES|RSA|MD|CRC|TLS|HTTP|ISO|GPT|BASE|UCS|ASCII|X)-)[A-Z][A-Z0-9]{1,9}-\d+\b/,
	// Another one of what this request is about.
	new RegExp(`\\b(?:another|other|related|parent|child|sibling|blocking|dependent|duplicate|original|upstream|downstream|follow-?up|separate|accepted|approved|agreed|master|tracking) (?:[a-z]+ )?${THING}\\b`, "i"),
	// Where people say such things.
	/\b(?!per call\b)(?:in|on|from|via|per) (?:the |our |my |your |a )?(?:slack|discord|teams|e-?mails?|chat|wiki|notion|confluence|jira|trello|linear|forum|meeting|call|stand-?up)\b/i,
]);
/** What hands a thing on in its own words, or stands for one handed over beside the text. */
export const HANDED = Object.freeze([
	// Something handed over beside the text: said so, or a picture or a file put into it, which no member is shown.
	/!\[[^\]]*\]\(|<(?:img|video|picture|source)\b|\/(?:user-attachments|uploads)\/|\buser-images\./i,
	/\b(?:linked|attached|attachments?|enclosed|screenshots?|mock-?ups?|wireframes?|figma|gists?|pastebin|appendix)\b/i, /\b(?:see|per|follow(?:s|ing)?|behind|under|from|at|in) (?:the|this|that|these|those) (?:links?|urls?|diagrams?|pictures?|images?)\b/i,
	// An earlier one of what this request is about, only where it is handed on: a last run that failed is a fact.
	new RegExp(`\\b(?:as (?:in|on|for|with)|like(?: in)?|from|per|follow|see|what|${ACT}) (?:the|our|my|that|this|your) (?:previous|prior|earlier|last|later) (?:[a-z]+ )?${THING}\\b`, "i"),
	new RegExp(`\\b(?:what|whatever|which) (?:the|this) ${ITEM} (?:refers? to|points? (?:to|at)|links? to|mentions?)\\b`, "i"),
	/\b(?:yesterday|today|(?:mon|tues|wednes|thurs|fri|satur|sun)day|last (?:week|month|sprint|quarter))'s (?:[a-z]+ )?(?:outcomes?|results?|decisions?|plans?|meetings?|calls?|notes?|conclusions?|agreements?|designs?|proposals?)\b/i,
	// A text with a name that lays down how to work, which is not shown here.
	new RegExp(`\\b(?:do|follow|apply|implement|carry out|stick to|keep to|per|according to|as in) (?:the|our|this|that|these|those|your) (?:[a-z]+ ){0,2}(?:runbooks?|playbooks?|handbooks?|guidelines?|style ?guides?|checklists?|instructions?|recipes?|advice|recommendations?|feedback|notes?|memos?|minutes|plan|design|spec|specification|proposal|contract|agreement)\\b`, "i"),
	new RegExp(`\\b${ACT} (?:the |option |alternative )?(?:first|second|third|fourth|fifth|last|next|\\d(?:st|nd|rd|th)?) (?:options?|alternatives?|variants?|proposals?|points?|steps?) (?:of|in|from|on) (?:the|our)\\b`, "i"),
	/\b(?:run|execute) (?:the |our |that )?(?:scripts?|commands?|migrations?|playbooks?|pipelines?) (?:in|from|at|under) /i,
	/\b(?:we|they) (?:have|had|use|used|run|ran|did) (?:it )?(?:in|on|for|at) (?:the )?(?:staging|production|prod|live|other|another)\b/i,
	new RegExp(`\\b${ACT} (?:it )?(?:exactly )?the same (?:thing )?(?:as|like) (?:for|in|with|on|we|they|last)\\b`, "i"),
	// What was said somewhere, unless it was in the item itself, which is classed beside the request.
	new RegExp(`\\b(?:as|like|what|whatever|how|the way|than) (?:it |we |you |they |he |she |i |was |is |were |has |had |been |have )*(?:discussed|agreed|decided|described|explained|mentioned|specified|outlined|planned|proposed|suggested|documented|detailed|laid out|set out)\\b(?! (?:in|by|on|under) (?:the|this) (?:issue|pull request|merge request|work item|ticket)\\b)`, "i"),
	// What somebody asked for somewhere. "What the issue asks" is the item itself,
	// and so is a number, which is judged by itself below.
	new RegExp(`\\b${ACT} (?:exactly |just |only |it |this |that )*(?:what|whatever|the way|the (?:[a-z]+ )?(?:options?|one|changes?|things?|approach|design|version|choice|settings?|plan|solution|idea|fix|text|values?|colou?rs?|names?)) (?:that |which )?(?=${SOMEBODY}\\S)(?!(?:(?:the|this) (?:issue|pull request|merge request|work item|ticket)|(?:issue |pull request |merge request )?\\S*\\d+) (?:asks?|says?|wants?|describes?|needs?|requires?|proposes?|suggests?)\\b)(?:\\S+ ){1,4}?(?:asks?|asked|says?|said|wants?|wanted|wrote|writes|told|requested|needs?|needed|likes?|liked|preferr?e?d?s?|picked|chose|described|suggested|proposed|mentioned|approved|sent|shared|posted|drew|showed|recommended|decided)\\b`, "i"),
	new RegExp(`\\b${ACT} (?:what|whatever|everything)(?:'s| is| was| stands?) (?:in|on|under|behind|at) (?!(?:the|this) (?:issue|pull request|merge request|work item|ticket)\\b)`, "i"),
	// A file named as the one that says what to do. A file the work is about is only a name.
	/\b(?:see|per|follow(?:s|ing)?|according to|as (?:in|per)|written in|described in|documented in|listed in|specified in|detailed in|set out in|laid out in|defined in)\s+(?:the\s+)?(?:file\s+)?[`"']?[\w./-]*\w\.[a-z][a-z0-9]{0,9}\b/i,
]);
/** A file that says something. In a request it is the one to go by; in an issue it is a fact about the file, unless somebody is told to. */
export const FILE_SAYS = /\b[\w./-]*\w\.[a-z][a-z0-9]{0,9}[`"']?\s+(?:says?|asks?|describes?|specif(?:y|ies)|wants?|lists?|proposes?|requires?|states?|recommends?|suggests?|defines?|lays? out|sets? out)\b/i;

/**
 * Where only people keep things, and what no member is ever shown: a paper, a sheet, a picture, a recording, a drive, a mail. Said of the
 * request and of a passage alone: an issue tells of such things all the time and hands nothing on with the word.
 */
const ELSEWHERE = Object.freeze([
	/\bpdfs?\b/i, /\b[\w-]+\.(?:docx?|xlsx?|pptx?|od[tsp]|eml|msg|heic|mp[34]|m4a|mov|avi)\b/i,
	/\b(?:spreadsheets?|workbooks?|power ?points?|slide ?decks?|excel|print-?outs?)\b/i,
	/\b(?:google|shared|network|team) ?(?:drives?|docs?|sheets?|folders?)\b|\b(?:dropbox|sharepoint|onedrive|airtable|miro|whats-?app|telegram|intranet)\b/i,
	/\b(?:in|on|from|per|see|by|under) (?:the|our|my|your|that|this|his|her|their) (?:sheets?|drive|photos?|photographs?|drawings?|sketch(?:es)?|whiteboards?|recordings?|videos?|clips?|scans?|paper|slides?|binder|letter|memo|voice ?mail|inbox)\b/i,
	/\b(?:pictures?|photos?|photographs?|drawings?|sketch(?:es)?|whiteboards?|recordings?|videos?|clips?|scans?|slides?|voice (?:notes?|memos?|messages?)) (?:\S+ )?(?:shows?|says?|lists?|explains?|gives?|has|have|holds?|contains?)\b/i,
	/\b(?:images?|diagrams?|charts?|graphs?|sheets?) (?:\S+ )?(?:shows?|says?|lists?|explains?)\b/i,
	// What somebody sent: by the one word for it, or by somebody who did it.
	/\b(?:e-?mailed|mailed|faxed)\b/i, /\b(?:I|he|she|you|somebody|someone) (?:have |has |had |just |already |also )?(?:sent|forwarded|shared|posted|uploaded|handed|passed)\b/i, /\bsent (?:it |them )?(?:round|around)\b/i,
	// A link to a file beside this one, a reference to a link further down and a footnote.
	/\]\((?!#)[^)\s]/, /\]\[[^\]]*\]|\[\^[^\]]+\]/,
]);

export const POINTERS = Object.freeze([...NAMES, ...HANDED, FILE_SAYS, ...ELSEWHERE]);
/** An item by a number in words, which is somebody's way to write one and is never compared with the item's own. */
export const NUMBERED = new RegExp(`\\b(?:issue|ticket|work item|pull request|merge request|pr|mr|epic)\\s+(?:number\\s+)?(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|fou?r|fif|six|seven|eigh|nine)te+n|twenty|(?:thir|fou?r|fif|six|seven|eigh|nine)ty|hundred)\\b`, "i");
/** Another item by its number: `#45`, `!45`, `other/repo#45`, `AB#45`, `issue 45`. Its own, however it is written, is no pointer. With no `source` nobody knows which is its own, so every one is. */
export function namesAnotherItem(text, source) {
	const own = String(source?.target?.number ?? "");
	const repo = String(source?.repo ?? "").toLowerCase();
	// GitLab and Azure DevOps number their merge and pull requests apart from their issues, under a mark of their own.
	const mark = !["gitlab", "azure"].includes(source?.kind) ? null : source.target?.type === "pull_request" ? "!" : "#";
	for (const [, prefix, sign, number] of text.matchAll(/([\w.-]+(?:\/[\w.-]+)*)?([#!])(\d+)\b/g)) if (number !== own || (mark !== null && sign !== mark) || (prefix && prefix.toLowerCase() !== repo && !(source?.kind === "azure" && prefix.toUpperCase() === "AB"))) return true;
	for (const [, number] of text.matchAll(new RegExp(`\\b${ITEM}\\s+(?:no\\.?|nr\\.?|number)?\\s*(\\d+)\\b`, "gi"))) if (number !== own) return true;
	return NUMBERED.test(text);
}
/** A text as these rules read it: look-alike forms folded, nothing that draws nothing, one space. */
export const plain = (text) => text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ");
/** Whether a text points at something that is not in it. */
export const points = (text, source = null) => { const read = plain(text); return POINTERS.some((re) => re.test(read)) || namesAnotherItem(read, source); };
