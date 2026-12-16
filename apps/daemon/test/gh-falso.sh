#!/bin/sh
# gh falso dos testes da v0.15 (BAYEUX_GH_REAL): registra o que o daemon passou ao gh "real" (argv, cwd,
# GH_CONFIG_DIR, as variáveis GH_*/GITHUB_* do ambiente, se o hosts.yml da pasta tem token e as permissões dele) numa linha JSON de
# <GH_CONFIG_DIR>/../gh-falso.jsonl e imprime o mesmo JSON. Nunca fala com o GitHub.
exec node -e '
const fs = require("node:fs");
const path = require("node:path");
const env = process.env;
const dir = env.GH_CONFIG_DIR || "";
let hosts = "";
let modoHosts = null;
let modoPasta = null;
try {
  hosts = fs.readFileSync(path.join(dir, "hosts.yml"), "utf8");
  modoHosts = (fs.statSync(path.join(dir, "hosts.yml")).mode & 0o777).toString(8);
  modoPasta = (fs.statSync(dir).mode & 0o777).toString(8);
} catch {}
const registro = {
  argv: process.argv.slice(1),
  cwd: process.cwd(),
  GH_CONFIG_DIR: dir || null,
  GH_TOKEN: env.GH_TOKEN ? "definido" : "vazio",
  variaveis: Object.keys(env).filter((k) => /^(GH_|GITHUB_)/i.test(k)).sort(),
  tokenNoHosts: /oauth_token: \S+/.test(hosts),
  modoHosts,
  modoPasta,
};
if (dir) fs.appendFileSync(path.join(dir, "..", "gh-falso.jsonl"), JSON.stringify(registro) + "\n");
process.stdout.write(JSON.stringify(registro));
' -- "$@"
