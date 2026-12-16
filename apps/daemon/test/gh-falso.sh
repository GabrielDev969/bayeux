#!/bin/sh
# gh falso dos testes da v0.15 (BAYEUX_GH_REAL): registra o que o daemon passou ao gh "real" (argv, cwd,
# GH_CONFIG_DIR e o que há nele, o GH_TOKEN, as variáveis GH_*/GITHUB_* e o GIT_DIR/teto do git) numa linha JSON de
# <GH_CONFIG_DIR>/../gh-falso.jsonl e imprime o mesmo JSON ("13" no argv: sai com 1). Nunca fala com o GitHub.
exec node -e '
const fs = require("node:fs");
const path = require("node:path");
const env = process.env;
const dir = env.GH_CONFIG_DIR || "";
let arquivos = null;
let modoConfig = null;
let configYml = null;
let modoConfigYml = null;
try {
  arquivos = fs.readdirSync(dir);
  modoConfig = (fs.statSync(dir).mode & 0o777).toString(8);
  configYml = fs.readFileSync(path.join(dir, "config.yml"), "utf8");
  modoConfigYml = (fs.statSync(path.join(dir, "config.yml")).mode & 0o777).toString(8);
} catch {}
const registro = {
  argv: process.argv.slice(1),
  cwd: process.cwd(),
  GH_CONFIG_DIR: dir || null,
  arquivosNoConfig: arquivos,
  modoConfig,
  configYml,
  modoConfigYml,
  semPager: Object.fromEntries(["GH_PAGER", "PAGER", "GH_BROWSER", "BROWSER", "GH_EDITOR", "EDITOR"].map((k) => [k, env[k] ?? null])),
  GH_TOKEN: env.GH_TOKEN ?? null,
  variaveis: Object.keys(env).filter((k) => /^(GH_|GITHUB_)/i.test(k)).sort(),
  GIT_DIR: env.GIT_DIR ?? null,
  GIT_CEILING_DIRECTORIES: env.GIT_CEILING_DIRECTORIES ?? null,
};
if (dir) fs.appendFileSync(path.join(dir, "..", "gh-falso.jsonl"), JSON.stringify(registro) + "\n");
process.stdout.write(JSON.stringify(registro));
// "issue view 13" simula uma falha do gh.
if (process.argv.slice(1).includes("13")) { process.stderr.write("falhou\n"); process.exitCode = 1; }
' -- "$@"
