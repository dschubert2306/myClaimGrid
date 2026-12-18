#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { person as personSchema, todayIso, type Person } from "@claimgrid/shared";
import { z } from "zod";
import { createDocumentClient, loadPersons, loadProviders, seed, writePlan } from "./dynamo";
import { buildPlan } from "./plan";
import { renderReport } from "./report";
import { StructureError } from "./types";
import { readWorkbookFile } from "./workbook";

const USAGE = `Usage:
  claimgrid-import import <workbook.xlsx> [--persons persons.json] [--table NAME] [--report-dir DIR] [--write]
  claimgrid-import seed --persons persons.json --table NAME [--write]

Dry run is the default. --write is required to change anything. All paths must be outside the repository.`;

class UsageError extends Error {}

function findRepoRoot(start: string): string | undefined {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Real data must never end up in the repository (CLAUDE.md, hard rules for data). */
function assertOutsideRepo(path: string, label: string): string {
  const absolute = resolve(path);
  const real = existsSync(absolute) ? realpathSync(absolute) : absolute;
  const root = findRepoRoot(process.cwd());
  if (root) {
    const rel = relative(realpathSync(root), real);
    if (rel === "" || (!rel.startsWith("..") && !rel.startsWith("/"))) {
      throw new UsageError(`${label} must be outside the repository`);
    }
  }
  return absolute;
}

async function readPersons(path: string): Promise<Person[]> {
  const file = assertOutsideRepo(path, "persons file");
  return z.array(personSchema).parse(JSON.parse(await readFile(file, "utf8")));
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      persons: { type: "string" },
      table: { type: "string" },
      "report-dir": { type: "string" },
      write: { type: "boolean", default: false },
      today: { type: "string" },
    },
  });
  const [command, workbookPath] = positionals;
  const write = values.write;
  const table = values.table;

  if (command === "seed") {
    if (!values.persons || !table) throw new UsageError("seed needs --persons and --table");
    const persons = await readPersons(values.persons);
    if (!write) {
      console.log(`dry run: would seed ${persons.length} persons and default settings`);
      return 0;
    }
    const result = await seed(createDocumentClient(), table, persons);
    console.log(`seeded persons=${result.persons} settingsCreated=${result.settingsCreated}`);
    return 0;
  }

  if (command !== "import" || !workbookPath) throw new UsageError("missing command");
  if (write && !table) throw new UsageError("--write needs --table");
  const workbook = assertOutsideRepo(workbookPath, "workbook");
  const reportDir = values["report-dir"]
    ? assertOutsideRepo(values["report-dir"], "report directory")
    : undefined;

  const doc = table ? createDocumentClient() : undefined;
  const persons = values.persons
    ? await readPersons(values.persons)
    : doc && table
      ? await loadPersons(doc, table)
      : undefined;
  if (!persons || persons.length === 0)
    throw new UsageError("no persons: pass --persons or --table with seeded persons");

  const now = new Date();
  const today = values.today ?? todayIso(now);
  const plan = buildPlan({
    sheets: await readWorkbookFile(workbook),
    persons,
    existingProviders: doc && table ? await loadProviders(doc, table) : [],
    today,
    now: now.toISOString(),
  });
  const runId = now.toISOString().replaceAll(/[:.]/g, "-");
  const mode = write ? "write" : "dry-run";

  const s = plan.summary;
  console.log(
    `${mode}: rowsRead=${s.rowsRead} imported=${s.imported} skipped=${s.skipped} flagged=${s.flagged} ` +
      `newProviders=${s.newProviders} duplicates=${s.possibleDuplicates} amountColumn=${s.amountColumnRows}`,
  );

  if (reportDir) {
    await mkdir(reportDir, { recursive: true });
    const file = join(reportDir, `import-report-${runId}.md`);
    await writeFile(file, renderReport(plan, { runId, mode }), "utf8");
    console.log(`report written: ${file}`);
  }

  if (write && doc && table) {
    const result = await writePlan(doc, table, plan, runId);
    console.log(
      `written: claims=${result.claimsWritten} (existing ${result.claimsExisting}) ` +
        `providers=${result.providersWritten} (existing ${result.providersExisting}) reportItems=${result.reportItemsWritten}`,
    );
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    // Never print messages from parsing or AWS errors: they can contain cell values.
    if (error instanceof StructureError) {
      console.error(`structure error: ${error.code}`);
      process.exitCode = 1;
    } else if (error instanceof UsageError) {
      console.error(`${error.message}\n\n${USAGE}`);
      process.exitCode = 2;
    } else {
      console.error(`failed: ${error instanceof Error ? error.name : "unknown"}`);
      process.exitCode = 3;
    }
  },
);
