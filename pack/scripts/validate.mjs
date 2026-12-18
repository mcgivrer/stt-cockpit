#!/usr/bin/env node
// Valide le pack : fiches YAML contre persona.schema.json, cohérence entre fiches,
// et exemples JSON contre les schémas plan, report, run-ended et release-manifest.
// Usage : npm install && npm run validate

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import YAML from "yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
for (const f of readdirSync(join(root, "schemas"))) ajv.addSchema(readJson(`schemas/${f}`));

const EFFORT = ["low", "medium", "high", "xhigh", "max"];
const errors = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);
const fmt = (errs) => errs.map((e) => `${e.instancePath || "/"} ${e.message}`).join(" ; ");

// 1. Fiches de personas
const personaValidate = ajv.getSchema("https://stt.local/schemas/persona.schema.json");
const personas = readdirSync(join(root, "personas"))
  .filter((f) => f.endsWith(".yaml"))
  .map((f) => ({ file: `personas/${f}`, data: YAML.parse(readFileSync(join(root, "personas", f), "utf8")) }));

const ids = new Set();
const mentions = new Map();
const norm = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

for (const { file, data: p } of personas) {
  if (!personaValidate(p)) { fail(file, fmt(personaValidate.errors)); continue; }
  if (`personas/${p.id}.yaml` !== file) fail(file, `le nom de fichier doit être ${p.id}.yaml`);
  if (ids.has(p.id)) fail(file, `id en double : ${p.id}`);
  ids.add(p.id);
  for (const m of [p.name, p.id, ...(p.aliases ?? [])].map(norm)) {
    if (mentions.has(m) && mentions.get(m) !== p.id) fail(file, `mention @${m} déjà prise par ${mentions.get(m)}`);
    mentions.set(m, p.id);
  }
  const [lo, hi] = p.effort_bounds.map((e) => EFFORT.indexOf(e));
  if (lo > hi) fail(file, "effort_bounds : le minimum dépasse le maximum");
  const e = EFFORT.indexOf(p.effort);
  if (e < lo || e > hi) fail(file, `effort ${p.effort} hors des bornes ${p.effort_bounds.join("–")}`);
  if (!existsSync(join(root, p.prompt))) fail(file, `prompt introuvable : ${p.prompt}`);
  if (p.cross_review && p.cross_review.provider === p.cross_review.when_author_provider)
    fail(file, "cross_review doit basculer sur un autre fournisseur");
}
for (const { file, data: p } of personas) {
  if (p.review_by && !ids.has(p.review_by)) fail(file, `review_by inconnu : ${p.review_by}`);
  if (p.review_by === p.id) fail(file, "une persona ne peut pas se relire elle-même");
}
if (!existsSync(join(root, "prompts/_commun.md"))) fail("prompts", "_commun.md manquant");

// Réserve de prénoms : pas de doublon une fois casse et accents ignorés
const prenoms = YAML.parse(readFileSync(join(root, "config/prenoms.yaml"), "utf8")).prenoms ?? [];
const seen = new Set();
for (const p of prenoms) {
  const k = norm(p);
  if (seen.has(k)) fail("config/prenoms.yaml", `prénom en double : ${p}`);
  seen.add(k);
}
const free = prenoms.filter((p) => !mentions.has(norm(p)));
if (free.length < 4) fail("config/prenoms.yaml", "moins de 4 prénoms libres pour la proposition");

// 2. Exemples contre leurs schémas
const examples = [
  ["examples/plan.example.json", "plan.schema.json"],
  ["examples/report.example.json", "report.schema.json"],
  ["examples/run-ended.example.json", "run-ended.schema.json"],
  ["examples/release-manifest.example.json", "release-manifest.schema.json"],
];
for (const [file, schema] of examples) {
  const v = ajv.getSchema(`https://stt.local/schemas/${schema}`);
  const data = readJson(file);
  if (!v(data)) fail(file, fmt(v.errors));
  if (schema === "plan.schema.json") {
    const taskIds = new Set(data.tasks.map((t) => t.id));
    for (const t of data.tasks) {
      if (!ids.has(t.assignee)) fail(file, `${t.id} : persona inconnue ${t.assignee}`);
      for (const d of t.depends_on) if (!taskIds.has(d)) fail(file, `${t.id} dépend de ${d}, absente du plan`);
    }
  }
}

if (errors.length) {
  console.error(`✗ ${errors.length} erreur(s)\n` + errors.map((e) => `  - ${e}`).join("\n"));
  process.exit(1);
}
console.log(`✓ ${personas.length} personas, ${examples.length} exemples et ${prenoms.length} prénoms valides (${free.length} libres)`);
