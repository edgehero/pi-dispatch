import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";

/**
 * A forge's clone URL on loopback: git's own `http-backend` over the repositories under `root`, for the reads that fetch with
 * the real git. `token` makes it ask for a password and take only that one; `filter: false` is a server that does not know
 * partial clones, and sends every file. `answer(req, res)` may take a request first and return true. `requests` keeps what
 * was asked, with the password each brought.
 */
export async function serveGit(root, { token = null, filter = true, answer = null } = {}) {
	const backend = join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "git-http-backend");
	const requests = [];
	const server = createServer((req, res) => {
		const password = /^Basic /.test(req.headers.authorization ?? "") ? Buffer.from(req.headers.authorization.slice(6), "base64").toString().split(":").slice(1).join(":") : null;
		requests.push({ method: req.method, url: req.url, password });
		if (answer?.(req, res) === true) return;
		if (token !== null && password !== token) {
			res.writeHead(password === null ? 401 : 403, { "www-authenticate": 'Basic realm="git"' });
			res.end();
			return;
		}
		const url = new URL(req.url, "http://x");
		const child = spawn(backend, [], {
			env: {
				PATH: process.env.PATH, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "uploadpack.allowFilter", GIT_CONFIG_VALUE_0: String(filter), GIT_CONFIG_KEY_1: "uploadpack.allowAnySHA1InWant", GIT_CONFIG_VALUE_1: "true", GIT_CONFIG_KEY_2: "safe.directory", GIT_CONFIG_VALUE_2: "*",
				REQUEST_METHOD: req.method, PATH_INFO: decodeURIComponent(url.pathname), QUERY_STRING: url.search.slice(1), CONTENT_TYPE: req.headers["content-type"] ?? "", REMOTE_ADDR: "127.0.0.1", REMOTE_USER: "t",
				...(req.headers["content-length"] ? { CONTENT_LENGTH: req.headers["content-length"] } : {}), ...(req.headers["content-encoding"] ? { HTTP_CONTENT_ENCODING: req.headers["content-encoding"] } : {}), ...(req.headers["git-protocol"] ? { GIT_PROTOCOL: req.headers["git-protocol"] } : {}),
			},
			stdio: ["pipe", "pipe", "ignore"],
		});
		req.pipe(child.stdin).on("error", () => {});
		let head = Buffer.alloc(0);
		let sent = false;
		child.stdout.on("data", (chunk) => {
			if (sent) return void res.write(chunk);
			head = Buffer.concat([head, chunk]);
			const end = head.indexOf("\r\n\r\n");
			if (end === -1) return;
			const headers = Object.fromEntries(head.subarray(0, end).toString().split("\r\n").map((line) => [line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 1).trim()]));
			const { status, ...rest } = headers;
			res.writeHead(status ? Number.parseInt(status, 10) : 200, rest);
			res.write(head.subarray(end + 4));
			sent = true;
		});
		child.on("close", () => res.end());
		res.on("close", () => child.kill());
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { url: (name) => `http://127.0.0.1:${server.address().port}/${name}`, requests, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}
