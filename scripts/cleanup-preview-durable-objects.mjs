const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const apply = process.env.APPLY === "true";
const limit = Number.parseInt(process.env.LIMIT || "0", 10) || Infinity;
const productionScript = "thelibrary";
const keepBranches = (process.env.KEEP_BRANCHES || "")
  .split(/\s+/)
  .filter(Boolean)
  .map(slug);

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

async function call(path, init = {}) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.success === false) {
    const codes = (body.errors || []).map((error) => `${error.code} ${error.message}`).join("; ");
    throw new Error(`${init.method || "GET"} ${path.split("?")[0]} failed (${response.status}) ${codes}`);
  }
  return body;
}

async function listNamespaces() {
  const all = [];
  for (let page = 1; page < 100; page += 1) {
    const body = await call(`/workers/durable_objects/namespaces?per_page=1000&page=${page}`);
    const batch = body.result || [];
    all.push(...batch);
    const info = body.result_info || {};
    if (batch.length === 0 || !info.total_pages || page >= info.total_pages) break;
  }
  return all;
}

function isPreview(namespace) {
  const script = namespace.script || "";
  const name = namespace.name || "";
  if (script === productionScript) return false;
  return script.startsWith(`${productionScript}-`) || script.startsWith(`${productionScript}_`) || name.startsWith(`${productionScript}_`);
}

function isKept(namespace) {
  const haystack = slug(`${namespace.script || ""} ${namespace.name || ""}`);
  return keepBranches.some((branch) => branch && haystack.includes(branch));
}

const namespaces = await listNamespaces();
const production = namespaces.filter((namespace) => namespace.script === productionScript);
const previews = namespaces.filter(isPreview);
const kept = previews.filter(isKept);
const stale = previews.filter((namespace) => !isKept(namespace));
const others = namespaces.length - production.length - previews.length;

console.log(`Namespaces on the account: ${namespaces.length}`);
console.log(`Live site (never touched): ${production.length}`);
for (const namespace of production) console.log(`  keep  ${namespace.name} (${namespace.class})`);
console.log(`Other Workers (never touched): ${others}`);
console.log(`Preview namespaces: ${previews.length}; kept for open pull requests: ${kept.length}; stale: ${stale.length}`);
for (const namespace of kept) console.log(`  keep  ${namespace.name} [${namespace.script}]`);

const targets = stale.slice(0, limit);
let deleted = 0;
let failed = 0;
for (const namespace of targets) {
  if (!apply) {
    console.log(`  would delete  ${namespace.name} [${namespace.script}]`);
    continue;
  }
  try {
    await call(`/workers/durable_objects/namespaces/${namespace.id}`, { method: "DELETE" });
    deleted += 1;
    console.log(`  deleted  ${namespace.name}`);
  } catch (error) {
    failed += 1;
    console.log(`  failed  ${namespace.name}: ${error.message}`);
  }
}
console.log(apply ? `Deleted ${deleted}, failed ${failed}.` : `Dry run: ${targets.length} would be deleted. Run again with apply to delete.`);
if (apply && failed > 0 && deleted === 0) process.exit(1);
