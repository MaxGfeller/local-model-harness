import type { Project } from "../scenario.js";

const entry = `import { match } from "./path.js";
import { choose } from "./choose.js";

export function run({routes, path, method = "GET"}) {
  const found = routes.map(route => ({route, params:match(route.path, path)}))
    .filter(item => item.params);
  const best = choose(found, method);
  return best ? [best.route.id, best.params] : null;
}`;
const path = `export function match(pattern, path) {
  return path === pattern ? {} : null;
}`;
const choose = `export function choose(found, method) {
  return found.find(({route}) => route.method === method);
}`;
const params = `export function match(pattern, path) {
  const parts = path.split(/[?#]/)[0].split("/");
  const keys = pattern.split("/");
  if (keys.length !== parts.length) return null;
  const result = Object.create(null);
  for (const [i,key] of keys.entries()) {
    if (key.startsWith(":") && parts[i]) {
      try { result[key.slice(1)] = decodeURIComponent(parts[i]); }
      catch { return null; }
    } else if (key !== parts[i]) return null;
  }
  return result;
}`;
const rank = `function rank(path) {
  return path.split("/").map(p => p.startsWith(":") ? "1" : "2").join("");
}
export function choose(found, method) {
  const candidates = found.filter(({route}) => route.method === method);
  candidates.sort((a,b) => rank(b.route.path).localeCompare(rank(a.route.path)));
  return candidates[0];
}`;
const wild = params
  .replace(
    "  if (keys.length",
    `  const tail = keys.at(-1);
  const star = tail.startsWith("*");
  if (star && parts.length >= keys.length - 1) {
    parts.splice(keys.length-1, Infinity, parts.slice(keys.length-1).join("/"));
  }
  if (keys.length`,
  )
  .replace(
    'key.startsWith(":") && parts[i]',
    '(key.startsWith(":") && parts[i]) || key.startsWith("*")',
  );
const rankedWild = rank
  .replace('p.startsWith(":")', 'p.startsWith("*") ? "0" : p.startsWith(":")')
  .replace('.join("");', '.join("") + "3";');
const methods = rankedWild.replace(
  "  return candidates[0];",
  `  if (!candidates.length && method === "HEAD") return choose(found,"GET");
  return candidates[0];`,
);
const route = (id: string, path: string, method = "GET") => ({ id, path, method });
const user = route("user", "/users/:id");
const fixed = route("new", "/users/new");
const files = route("files", "/users/*rest");
export const router: Project = {
  name: "router",
  starter: {
    "README.md":
      "HTTP router. Synchronous ES modules, no dependencies. run({routes, path, method}) returns [routeId, params] or null. Methods are uppercase. Routes have id, method and path.",
    "index.js": entry,
    "path.js": path,
    "choose.js": choose,
  },
  regression: [
    ["literal", { routes: [fixed], path: "/users/new" }, ["new", {}]],
    ["method mismatch", { routes: [fixed], path: "/users/new", method: "POST" }, null],
  ],
  stages: [
    {
      id: "params",
      request:
        "Match :name placeholders to one nonempty path segment each. Ignore query and fragment. Percent-decode captures once after splitting, rejecting malformed encodings. Treat even __proto__ as a regular parameter name.",
      solution: { "path.js": params },
      checks: [
        ["encoded slash", { routes: [user], path: "/users/a%2Fb?q=12" }, ["user", { id: "a/b" }]],
        ["empty", { routes: [user], path: "/users/" }, null],
        ["malformed", { routes: [user], path: "/users/%ZZ" }, null],
        [
          "safe names",
          { routes: [route("p", "/:__proto__/:x")], path: "/a/b#c" },
          ["p", { ["__proto__"]: "a", x: "b" }],
        ],
      ],
    },
    {
      id: "specificity",
      request:
        "Rank matching routes by segment specificity from left to right. At the first difference a literal beats a parameter. Keep declaration order for ties.",
      solution: { "choose.js": rank },
      checks: [
        ["fixed wins", { routes: [user, fixed], path: fixed.path }, ["new", {}]],
        [
          "left beats right",
          { routes: [route("a", "/:x/new"), user], path: fixed.path },
          ["user", { id: "new" }],
        ],
        [
          "stable",
          { routes: [user, route("second", "/users/:slug")], path: "/users/j" },
          ["user", { id: "j" }],
        ],
      ],
    },
    {
      id: "wildcard",
      request:
        "Support terminal *name capturing zero or more remaining segments joined by slash, decoded once. A wildcard loses to a parameter, literal, or exact end at that position. Keep existing specificity rules.",
      solution: { "path.js": wild, "choose.js": rankedWild },
      checks: [
        ["zero", { routes: [files], path: "/users" }, ["files", { rest: "" }]],
        ["deep", { routes: [files], path: "/users/a%20b/c?x" }, ["files", { rest: "a b/c" }]],
        ["exact end", { routes: [files, route("root", "/users")], path: "/users" }, ["root", {}]],
        ["parameter wins", { routes: [files, user], path: "/users/x" }, ["user", { id: "x" }]],
      ],
    },
    {
      id: "head",
      request:
        "For HEAD only, fall back to the best GET match if there is no explicit matching HEAD route. Explicit HEAD wins even when less specific.",
      solution: { "choose.js": methods },
      checks: [
        ["fallback", { routes: [user, fixed], path: fixed.path, method: "HEAD" }, ["new", {}]],
        [
          "explicit",
          { routes: [fixed, route("h", "/*tail", "HEAD")], path: fixed.path, method: "HEAD" },
          ["h", { tail: "users/new" }],
        ],
      ],
    },
    {
      id: "diagnostics",
      request:
        "Add an opt-in explain flag to run. For unmatched requests in explain mode return {status:404} if no path matched or {status:405,allow:[...]} if only the method was wrong. Include all matching methods, deduplicated and sorted, with implicit HEAD for GET. Automatic OPTIONS in explain mode returns {status:204,allow:[...]} when the path matches but no explicit OPTIONS matches. Don't add implicit OPTIONS to allow. Keep all successful routes and legacy behavior unchanged.",
      solution: {
        "index.js": entry.replace("routes, path, method", "routes, path, explain, method").replace(
          "  return best",
          `  if (explain && !best) {
    if (!found.length) return {status:404};
    const allowed = new Set(found.map(x => x.route.method));
    if (allowed.has("GET")) allowed.add("HEAD");
    return {status:method === "OPTIONS" ? 204 : 405, allow:[...allowed].sort()};
  }
  return best`,
        ),
      },
      checks: [
        ["missing", { routes: [fixed], path: "/missing", explain: true }, { status: 404 }],
        [
          "allowed",
          {
            routes: [user, fixed, route("p", "/*all", "POST")],
            path: fixed.path,
            method: "PATCH",
            explain: true,
          },
          { status: 405, allow: ["GET", "HEAD", "POST"] },
        ],
        [
          "automatic",
          { routes: [files], path: "/users", method: "OPTIONS", explain: true },
          { status: 204, allow: ["GET", "HEAD"] },
        ],
        [
          "override",
          {
            routes: [files, route("o", "/users", "OPTIONS")],
            path: "/users",
            method: "OPTIONS",
            explain: true,
          },
          ["o", {}],
        ],
      ],
    },
  ],
};
