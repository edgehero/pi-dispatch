/**
 * Whether a text is in English, the one language the rules that read a request know (council-request.mjs) and the members are told to expect
 * (issue #1241). Said by what it IS: prose whose words are English ones. Every other text is another language's, whichever that is, and a person's. It asks
 * no model, so no text talks it round.
 *
 * WHAT IS READ is the prose. A token with a sign, a digit or a capital inside it is code, a path, a number or a name, and says nothing of a language; nor do
 * the words many languages write alike and the names of tools (`SHARED`). Words in backticks or in a block of code are read as any other: marks around a
 * sentence do not make it code.
 *
 * IT IS MEASURED (council-language.test.mjs): the titles and bodies of real issues, logs, file lists and code one way, and sentences of other languages the
 * other way. Where it is wrong it is wrong towards a person: names alone, or a trade's own words, may be held to be no English. Few words say little, and a
 * sentence of loan words and names can pass; each member then says the language too (`language`, council-count.mjs).
 */
const set = (text) => new Set(text.trim().split(/\s+/));
/** The small words an English sentence is held together by, and those of them that other languages write too, which say it less loudly. */
const GLUE = set(`
	about after again also and another are be because been before being between both but can could did does during each either every from has how if into it its just less may might more most must my now once only other our
	out same shall she should still than that the their them then there these they this those through until us were what which while who whose why with without would yes you your
`);
const GLUE_ALIKE = set(`
	a all an any as at by do for had have he here i in is me no not of off on or over per so to under up was we when where will
`);
/** The small words that hold other languages together, less the ones English writes too. */
const OTHER = set(`
	aan aber af akan al ale alle als anche anda ao atau att au auch auf aux av avec az bij bir blir bu bude być cada ce ces cette chaque che cho com como con csak cu cuando czy các của da daha dan dans dapat darf dari das
	dass dat de debe dei del della delle dem den dengan der des det deve deze değil di din dit dla doit dos du een egy ei ein eine einem einen el elke eller em en er es essere est esta este estos et ett että faire fazer fra
	från für geen gibi gli ha hacer har her het hogy ich ik ikke il ile ili im ini inte isso ist için ja jak jako je jede jeder jedes jest jij jos kako kan kann każdy ke kein keine không kun la las lassen laten le les lo los
	là ma maar mag mais mas med met mi mit moet może más mı một na naar ne nebo nee nein nel nella nem není nicht nie niet nije noch nog nosotros nous nu nur não o och od oder og ogni olarak ole om ook oraz os ou oui ovat
	para pas pe pela pelo pero peut più pode por pro przez puede può på quando que questa questo qui sans sau se sen ser si sin się ska skal soll sollen som son sono sont su sur são sí să ta tai tak ten tidak til till tämä
	uit um uma un una und une uno untuk vagy van veya você voi voor vous và være wel wenn werden wij wir wird worden wordt ya yang yo za zal zijn zu zullen à är é és être în được že și
`);
/** Words many languages write alike, and names: they count neither way. */
const SHARED = set(`
	ai alpine amazon android angular ansible anthropic api app apple apps archive args argv arm arr async await aws azure babel bad band bash baz best bool branch build cache chat chrome cjs code come commit console const css
	csv ctx curl data datadog date de debian def den des die dist django docker dom door download elif email en env err esbuild eslint etc extends false fin firefox flask fn font foo forgejo format func game gang gcp general
	gitea github gitlab global golang google grafana grand graphql grpc hand hat helm her hier him his hotel html http https human idea idx image implements important information instruction int internet ios issue java
	javascript jest jira job jobs journal json jsx jwt kafka kotlin kubernetes la lag land laravel later lib linux list local log logs macos main mal man men merge met meta microsoft minute mit mjs mocha mode model moment
	mongodb morgen mysql name nginx node non none normal note npm nu null oauth obj online op open openai openrouter opera original page pan park partner pdf person php pi pkg place plan plus png pnpm podman point possible post
	postgres postgresql prettier printf println problem product program project prometheus public pull push pytest python question queue rails rand react real redis regel release repository req res rest ring rollup rose
	route ruby rust safari sale salon sass script sdk sentry server service set simple slack software son sport sql sqlite src ssh ssl standard start station status stop str strand stripe struct student super sur svelte svg
	swift system tag taxi te team telefon ten terraform test tests ticket tls tmp token toml tot total tour tram transport true tsx twilio type typescript ubuntu ultra un uno update upload usd usr valkey van var version via visa vite
	vitest von vscode vue war water webpack website week west wind windows winter wolf worden xml yaml yarn zone
`);
/** Common English words, of requests and of the work on software, in the form they are looked up in (`knows`). */
const ENGLISH = set(`
	abc able abort above absent absolute accept acceptance accepted access accessibility accessory account across act action activate activation active activity actor actual adapter add additional address adjust adjustment
	admin administrator admission admit adopt adoption advice advise advisory affect affected afternoon afterwards against age agent aggregate ago agree agreement ahead aid air alarm album alert algorithm aliases align
	alignment alike alive allocation allow allowance allowlist almost alone along alongside already alternate alternative although always amended amendment amends among amount analytics anchor angry animal animation
	annotation answer anybody anyone anything anyway anywhere apart apartment appear appearance append application applications apply approval approve area aren argument around array arrive arrow article artifact aside ask
	asserted assertion asserts asset assets assign assistance assistant associated assumed assumption asynchronous atomically attach attached attaches attachment attack attempt attention attribute audio audit auth
	authenticate authenticated authentication author authority authorization authorize auto automatic automatically autumn auxiliary availability available avatar average avoid awaiting away axis baby back backend backfill
	background backoff backport backstop backup backward badge bag baked balance ball bank banner bar bare base basic basis basket batch bath battery beat beautiful became become bed began begin begins begun behaves behavior
	behaviour behind believe bell belong below benchmark beneficiary beside better beyond big bill binary bind bird birth bit black blame blank blessed block blocklist blood blow blue blur board boat body boilerplate book
	booking bookmark boolean boot born boss bot bottom bought bound boundary bowl box boy braille brain brand bread breadcrumb break breakfast breakpoint bridge bright bring broad broke broken brother brought brown browser
	bucket budget buffer bug building built bulk bullet bump bundle bundler burn bus business busy button buy buyer buys bypass byte cable cadence calculate calendar call callback calmer came camel camera camp canary cancel
	cancellation candidate cannot canonical cap capability capacity capitalise capitalize capture car card care career carousel carrier carry cart cascade case cash catalog catch category caught cause ceiling celebrate cell
	cent central centre century certain certificate chain chair chance change channel chapter character charge chart cheap check checkbox checklist checkout checksum chief child children chip choice choose chore chose chosen
	ci circle city civil claim clamped class classic classifier clause clean cleanup clear cli click client clipboard clock clone close closed clothes cloud cluster coast codebase coerce coffee cold collaborator collapse
	collect collected collector college collision colon color colour column columns combine combined comma command commas comment commits common community compact company compare comparison compatibility competition compile
	compiler complain complete completeness completion complex component compose composition compress compression computed computer concatenate concern concise concurrency concurrent condensed condition conditional config
	configuration configure confirm confirmation conflict conformance connect connection consider consistent constant constitution constraint construction constructor consumer contact contain content context continuation
	continue continuous contract contributor control convention conversation convert cook cookie cool cools coordinate copy copyright core corner correct corrupt cost couldn council count country couple course cover coverage
	crash create creation credential credit critical cron crop cross crowd cry cue culture cup currency current cursor custom customer customize cut cycle daemon daily damage danger dark dash dashboard database daughter day
	dead deadline deadlock deal dear death debate debounce debt debug decide decimal decision declaration declarative declare decline decode decorator decouple decrease decrypt dedicated deduplicate deep default defect defer
	deferral defined defines definition degree delay delegated delete deliberate deliver delivery denied denormalise depend dependencies dependency depends deploy deployment deprecate deprecated deprecation depth derived
	describe description deserialize design desk desktop destroy destructive destructure detach detail detect detector determinate determine deterministic develop developer development device devices dial dialog diary
	dictionary didn died dies diet diff differ difference different differential digest digit dimension dinner direct direction directory dirt disable disabled disagree disappear discard disclosure disconnect discount
	discovery discuss disease disk dismissed dispatch dispatcher display dispute distance distinct distortion divide doc dock docs doctor document documentation doesn dog doing dollar domain don done dot double doubt down
	downgrade downstream dozen draft drag drain draw drawn dream dress drift drink drive driver drop dropdown dry due duplicate durable duration dust duty dynamic eager earlier early earn earth easily east easy eat economy
	edge edit edition editor education effect effective effort eg egg egress eight elder element eligible else elsewhere embed emit emits emoji employee employer empty enable encode encoding encounter encrypt encryption end
	endpoint energy enforce enforcement engine engineer english enhance enjoy enough ensure enter entire entry enum enumerate envelope environment environmental episode equal equation equipment equivalent erase error escape
	escaped especially establish estate estimate evaluate even evening event ever everyone everything everywhere evidence exact exam example exceed exceeds excellent except exception exchange exciting exclude excluded
	excludes exclusion exclusive excuse executable execute execution exempt exercise exhausted exist exit expand expanded expect expensive experience expert expire expiry explain explanation explicit exponential export
	exposure express expression extend extension extent external extra extract extractor extreme eye facade face fact factory fail failover failure fair faith fake fall fallback familiar family famous far fare farm fashion
	fast fat fault favicon favorite favour fear feat feature february fed fee feed feedback feel feeling female fence fetch few field fifth fight figure file filename fill film filter final finance financial find finding
	fine finger fingerprint finish finite fire firm first fish fit five fix fixture flag flaky flat fleet flight float floor flow flower fly focus fold folder folders follow food foot footer force forecast foreign forest
	forever forge forgive forgotten fork form formal formatter formatting fortune forward found four fourth fragment frame framework fraud free freeze frequency fresh friday friend friendly front frontend frontmatter frozen
	fruit fuel full fully fun function fund funny furniture further future gain gap garden gas gate gates gateway gather gave generate generated generation generator generic gentle get girl git gitignore give given glad
	glass glossary go goal goes going golden gone good goodbye got gracefully gradient gradually grammar grant graph graphics grass great green greet grid ground group grow growth guarantee guard guess guest guide guilty
	gutter habit hadn hair half handle handler handles happen happy hard hardcode hardcoded hardware harness hash hasn hate haven head header headless headline health healthy heap hear heart heartbeat heat heavy height held
	hello help helper hex hi hidden hide hierarchy high highlight hill hint hire history hit hold hole holiday home honest hook hope horizontal horse hospital host hot hotfix hour house household hover however huge humidity
	hundred hungry hurry hurt husband hyphen ice icon id idempotency idempotent identical identifier identity idle ids ie ignore ill illegal illustrate imagine immediately immutable impact implement implementation implicit
	import impossible improve inbox inch include income incomplete incorrect increase increment indeed indent indentation independent index individual industry infinite influence info infrastructure inherit initial inject
	ink inline innocent input insect insecure insert inside insights insist inspect install installation installer instance instant instantiate instead insufficient insurance intact integer integration intended intensity
	intent interact interactive interest internal international interpolate interrupted interval introduce introduction invalid invent inverse invest investigation invisible invitation invite invoice invoices iron island isn
	isolated isolation issuer item iterate iteration iterator itself jam january jitter join judge july june kebab keep kept kernel key keyboard keys keyword kick kill kilometre kind kiss kit kitchen knee knew knife knock
	know knowledge known lab label labour lacks lady laid lake lamp lan landed landing landscape lane language laptop large last late latency latest laugh launch law lawyer layer layout lazily lazy lead leader leaf learn
	lease least leave ledger left leftover legacy legal lend length lens lesson let letter level lever libraries library licence license lid lie life lifecycle lifetime lift light like limit limits line linear link lint
	linter lip listed listener listening listens literal little live ll load loader loading loan locale localhost locate location lock locker lockfile logic logical login logo logout lonely long look lookup loop lose loss
	lost lot loudly love lovely low lowercase luck lunch machine made magazine mail maintainer maintenance make male malformed manage mandate manifest manual manufacturer many map mapping march margin mark markdown market
	markup marry mask mass master match matrix matter max maximum maybe meal mean meant meanwhile measure measurement meat media median meet meeting melt member membership memoize memory mention menu merchant merely merging
	message metadata metal meter method metrics microphone middle middleware midnight migrate migration mile milk million min mind minify minimum minor mint minus mirror mismatch miss mistake mix mobile mock modal modern
	modified modify module monday money monitor monorepo month monthly morning motion motor mount mouse mouth move movie ms much multiple music mutable mutation mutations mute mutex mystery nail named namespace narrow nation
	native natural nature naughty navigate navigation near nearby nearest necessary neck need negative neighbour neither nephew nervous nest nested network neutral never new newline next nice night nightly nine nobody noise
	nonce noon nor normalise normalize north nose nothing notice notification notifications notify notional november nowhere nullable number numeric nurse nut obey object observation observed obtain obvious occasion
	occupancy occur occurrence ocean october odd offer office offline offset often oil ok okay old older omit one onion onto opened operation operator opposite opt optimisation optimise optimization optimize option optional
	orchestrate order ordering orders ordinary organizer origin orphan otherwise ours outage outbox outcome outdated outgoing outlet output outright outside overlap overlay override overview overwrites owe own ownership
	oxygen pack package paginate pagination paid pain paint pair pane panel paper paragraph parallel parallelise parameter params pardon parent parentheses parenthesis parse parser part partial participant particular party
	pass passenger password past paste patch path patient pattern pause pay payload payment peace peak pen pencil pending people percent percentage perfect perform performance perhaps period permanent permission permits
	persist persisted persistent persists persona personal phase phone phonetic photo phrase physical pi pick pickup picnic picture pid piece pill pin pink pipe pipeline pity pixel placeholder placement plain plane plant
	planted plate platform play player playground please pleasure plenty plugin pocket poem poet pointer police policy polite poll polyfill pool poor popular population popup port portfolio position positive pound pour power
	powerful pray precedence precipitation precise predicate predict prefer preferences prefix preflight preload preparation prepare presence present presentation preserve preset press pressure pretty prevent preview
	previous price primary primitive prince print priority prison private prize probabilities probably probe procedure process processor produce production profile profiler profit progress projection promise promotes prompt
	proof properly properties property proposal propose prose protect protected protection protects protocol prototype proud prove proven provenance provide provided provider proxy prune publication publish pulse punch pupil
	purpose put quality quarter queen query quick quiet quit quite quota quotas quote race rail rain raise ran random range rate rather ratio raw re reach reachable read readability readable readiness readme ready reason
	reattach rebase rebased rebate rebuild rebuilt receipt receive recent recipes recognise recognize recommend recommendation recommended recommends reconcile reconciled reconnecting reconnects record recover recovery
	recreated rectangle recurring recursion recursive red redacted redaction redeem redelivery redesign redirect reduce reducer reduction redundant ref refactor refactoring reference refresh refunded refusal refuse
	regenerated regex region register registration registry regression regret regular regulation reinstall reject rejected rejects relational relative relax relay relevant religion reload rely remain remark remembered
	remembers remind remote removal remove rename render renderer renew renewal rent reopen reorder reorganise repair repeat replace replacement replay replica reply repo report reproduce request requests require requirement
	research reservation reserve reset resident residents resolution resolve resource respect respond response responsive restart restore restricted restriction result resume retain retention retest retired retries retry
	return reusable reuses reverse revert review revision revocation revoke rewrite rice rich ride right rise risk river road roadmap rock role roll rollback rollout roof room root rootless rotate rotated rough roughly round
	router routing row royal rubbish rude ruin rule run runner runtime rush sad safe safely safety said sail salad salary sales salt sample sandbox sanitise sanitize sat satellite saturday save saving savings saw say
	scaffold scale scan schedule scheduler schema scheme school science scissors scope scoped score scratch screen screenshot scroll scrubbed sea seal seam search seat second secret secretary section secure securely security
	see seed seen segment select selection selector self sell semantic semver send senior sent sentence sentinel separate september sequence serial serialise serialize serializer series serious servant serve session setting
	settle settlement setup seven several severe sex shadow shake shame shape share sharp sheep sheet shelf shell shift shim shine ship shirt shoe shop short shortcut shorten shot shoulder shouldn shout show shower shown
	shrink shutdown sibling side sidebar sign signal signature signup silence silent similar simpler simplify simply since sing singer single singleton sister sit site situation six sixteen size skew skill skin skip skirt
	sky slash sleep slice slide slip slot slow slug small smart smell smile smooth snapshot snippet snow soap social society sock socket soft soil soldier solid some somebody someone something sometimes somewhere song soon
	sorry sorted sorting sound soup source south space spacing span spare spawn speak spec special specific specify speed spell spelling spells spend spent spinner split spoon spread spreadsheet spring square stable stack
	stage staging stairs stale stall stand standardise standardize star started starter startup state stateless statement static stay stderr stdout steer step stopped storage store story straight stranger strategy stream
	strict string strip structure stub stuck stupid style stylesheet subagent subject submit submodule subquery subscribe subscription subsequent subset substring succeed success successful such suffix suffixes sugar
	suggested suggestion suggests suit suite sum summary summer sun sunday superseded supervisor supply support sure surface surround survives suspend swap sweep sweet swept swim switch sword symbol symlink sync synchronise
	synchronize syntax tab table tabs tail take taken talk tall tap target task taste tax teach teacher teams tear technical telemetry telephone television tell temp temperature template temporarily temporary tenant tenants
	tennis terminal terminate terms terrible text textarea thank thanks theatre theme themselves therefore thick thin thing thinking third thirsty thirty though thousand thousands thread three threshold threw throttle
	throttling throw thrown thursday tick tidy tie tier time timeline timeout timestamp timezone tiny tip tired title today todo together toggle tokenizer told tomorrow tone tongue tonight too took tool toolbar toolchain
	tooling tooltip tooth top touch toward towards tower town toy track tracking trade traditional traffic trailing train transaction transcript transfer transform transformation transient transition translate translation
	trap trash travel treat tree triage trial tried tries trigger trim trip truncate truncated trust truth try tuesday tunnel tuple turn twelve twice twin two typed typically typing typings typo ugly umask unanswered
	unattended unavailable unbounded uncertain unchanged uncle undefined underscore understand understood undo undone uniform unify unique unit university unknown unless unlike unlisted unlock unpin unreachable unread
	unreadable unrelated unset unsure untouched untrusted unused upcoming updated upgrade uploads upper uppercase upstream urgent url usable usage use used user username using usual usually utc utilities utility uuid
	vacation valid validated validates validation validator valley value variable variant various ve vegetable vehicle vendor verb verbatim verbose verdict verification verifier verify versioning vertical very video view
	viewport village violation virtual visible vision visit visitor voice volume vote vs wait waitlist wake walk wall wallet want warm warn warning wash wasn waste watch way weak wear weather web webhook webhooks wednesday
	weekly weigh weight welcome well went weren wet whatever wheel whenever wherever whether whichever white whitespace whoever whole whom wide widen widget width wife wild wildcard win window wine wing wire wise wish
	withdraw withdrawal withdrawn withheld withholds within woman women won wonder wood wooden word work worker workflow workload workspace workspaces worry worse worst worth wouldn wrap wrapper writable write written wrong
	wrote yard year yellow yesterday yet young yourself zero
`);
const ENDS = Object.freeze([["'s", ""], ["s", ""], ["es", ""], ["ies", "y"], ["ed", ""], ["ed", "e"], ["ied", "y"], ["ing", ""], ["ing", "e"], ["ly", ""], ["er", ""], ["er", "e"], ["ers", ""], ["ers", "e"], ["able", ""], ["able", "e"], ["ment", ""], ["ness", ""], ["less", ""], ["est", ""]]);
const STARTS = /^(?:un|re|non|pre|sub|multi|over|auto|inter|mis|dis)(?=[a-z]{4})/;
const english = (word) => ENGLISH.has(word) || GLUE.has(word);
const shared = (word) => SHARED.has(word) || GLUE_ALIKE.has(word);
/** Whether `word` is in a list by `has`, as it stands, without its ending, or without what is put before it. */
function formOf(word, has) {
	return [word, word.replace(STARTS, "")].some((form) => has(form) || ENDS.some(([end, put]) => {
		if (!form.endsWith(end) || form.length - end.length < 3) return false;
		const stem = form.slice(0, -end.length) + put;
		return has(stem) || (put === "" && /([a-z])\1$/.test(stem) && has(stem.slice(0, -1)));
	}));
}

const APART = /[\s;,|"“”«»]+/;
const HYPHENS = /[-‐-―/]/;
const WORD = /^\p{L}[\p{L}\p{M}]*(?:'\p{L}+)*$/u;
/** A locale's code, `de_DE`: the name of a language, and no word of it. */
const LOCALE = /^[a-z]{2}[_-][A-Z]{2}$/;
/**
 * The words of `text` that are prose, in lower case, each with whether it stood alone. A token with a sign, a digit or a capital inside is code, and a part of
 * a word with a hyphen in it says nothing of what holds the sentence together: `DES-MODEL-ROLES` is no French. Words run together by a sign, or by
 * more than one hyphen, are code too, unless two of them hold another language together.
 */
function proseOf(text) {
	const words = [];
	for (const token of text.split(APART)) {
		const bare = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").replace(/[’‘]/g, "'");
		if (LOCALE.test(bare)) continue;
		const parts = bare.split(HYPHENS);
		if (parts.length > 2 || /[^\p{L}\p{M}'‐-―/-]/u.test(bare)) {
			const held = bare.toLowerCase().split(/[^\p{L}\p{M}']+/u).filter((part) => part.length > 1 && OTHER.has(part));
			if (held.length > 1) words.push(...held.map((word) => ({ word, alone: true })));
		} else for (const part of parts) if (WORD.test(part) && !/\p{Ll}\p{Lu}/u.test(part) && (part.length > 1 || part === "a" || part === "I")) words.push({ word: part.toLowerCase(), alone: parts.length === 1 });
	}
	return words;
}
/** A word English shortens, and one that other languages join to the next: `don't`, and `l'issue`. */
const SHORTENED = /^(?:[a-z]+n't|(?:i|you|he|she|it|we|they|that|there|what|who|let|here|where|how)'(?:s|re|ve|ll|d|m))$/;
const ELIDED = /^(?:[cdjlmnst]|qu|un|dell|nell|all|sull|dall|quell|quest|lorsqu|jusqu|puisqu)'/;
const FOREIGN_LETTER = /[^a-z']/;
const BORROWED = /^(?:café|naïve|résumé|façade)s?$/;
/** How one run of words reads: `{ glue, other, known, odd }`, `odd` the words nobody here knows. */
function read(words) {
	const n = { glue: 0, other: 0, known: 0, odd: 0 };
	for (const { word, alone } of words) {
		const short = SHORTENED.test(word);
		if (short || (alone && (GLUE.has(word) || GLUE_ALIKE.has(word)))) n.glue++;
		if ((alone && OTHER.has(word)) || ELIDED.test(word) || (FOREIGN_LETTER.test(word) && !BORROWED.test(word))) n.other++;
		else if (short || formOf(word, english)) n.known++;
		else if (formOf(word, shared)) continue;
		else n.odd++;
	}
	return n;
}
const SENTENCE = /[\n\r]+|(?<=[.!?:;])\s+/;
/** The word lists and patterns as one text, for the digest that holds them to the rules' version. */
export const ENGLISH_RULE = [GLUE, GLUE_ALIKE, OTHER, SHARED, ENGLISH].map((list) => [...list].sort().join(" ")).concat([ENDS.join(), STARTS, SHORTENED, ELIDED, BORROWED, LOCALE].map(String)).join("\n");
/** How many words of `text` stand in it as English prose: a word written as code is none. */
export const englishWordsIn = (text) => { const n = read(proseOf(text.normalize("NFKC").replace(/\p{Cf}/gu, ""))); return n.glue + n.known; };
/** Whether `text` is English prose, or no prose at all. */
export function readsEnglish(given) {
	const text = given.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/(?<!\p{L})μ(?=[a-z]?(?!\p{L}))/gu, "u");
	// Letters of another script, or one of them inside a Latin word, which is a look-alike. The micro sign of a unit (`µs`) is neither.
	if ((text.match(/(?!\p{Script=Latin})\p{L}/gu) ?? []).length >= 2 || /\p{Script=Latin}(?!\p{Script=Latin})\p{L}|(?!\p{Script=Latin})\p{L}\p{Script=Latin}/u.test(text)) return false;
	const whole = read(proseOf(text));
	if (whole.other * 3 > whole.glue || whole.odd * 2 > whole.known + 1) return false;
	// And each sentence of its own, so that one of another language does not pass among English ones.
	return text.split(SENTENCE).map(proseOf).every((words) => {
		const n = read(words);
		return n.other <= Math.max(1, n.glue) && !(n.other > 0 && n.glue === 0) && !(n.odd >= 3 && n.odd > 2 * n.known);
	});
}
