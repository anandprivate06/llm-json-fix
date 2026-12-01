import { readFile } from "node:fs/promises";
import { formatIssues, JsonRepairError } from "./errors.js";
import { repairJson } from "./repair.js";
import { type JsonSchema, validate } from "./schema.js";
import { parsePartialJson } from "./stream.js";

export interface CliIO {
  readStdin: () => Promise<string>;
  readFile: (path: string) => Promise<string>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export const HELP = `Usage: llm-json-fix [file] [options]

Repairs broken JSON from an LLM and prints it as valid JSON.
Reads from stdin when no file is given.

Options:
  --schema <file>   Validate the repaired JSON against a JSON Schema file
  --compact         Print compact JSON (default: 2-space indent)
  --repairs         Print the list of repairs to stderr
  --partial         Best-effort parse of incomplete (streaming) JSON
  --max-length <n>  Reject input longer than n characters (default 10000000)
  -h, --help        Show this help
  -v, --version     Show the version

Exit codes: 0 ok, 1 could not repair / bad usage, 2 schema validation failed.
`;

interface Args {
  file?: string;
  schema?: string;
  compact: boolean;
  repairs: boolean;
  partial: boolean;
  maxLength?: number;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    compact: false,
    repairs: false,
    partial: false,
    help: false,
    version: false,
  };
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k] as string;
    const next = (): string => {
      const v = argv[++k];
      if (v === undefined) throw new Error(`Missing value for ${a}`);
      return v;
    };
    if (a === "--schema") args.schema = next();
    else if (a === "--compact") args.compact = true;
    else if (a === "--repairs") args.repairs = true;
    else if (a === "--partial") args.partial = true;
    else if (a === "--max-length") {
      const n = Number(next());
      if (!Number.isInteger(n) || n <= 0)
        throw new Error("--max-length must be a positive integer");
      args.maxLength = n;
    } else if (a === "-h" || a === "--help") args.help = true;
    else if (a === "-v" || a === "--version") args.version = true;
    else if (a.startsWith("-") && a !== "-") throw new Error(`Unknown option ${a}`);
    else if (args.file === undefined) args.file = a;
    else throw new Error(`Unexpected argument ${a}`);
  }
  return args;
}

/** Runs the CLI and returns the exit code. */
export async function runCli(argv: string[], io: CliIO, version = "0.0.0"): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    io.stderr(`llm-json-fix: ${(err as Error).message}\n\n${HELP}`);
    return 1;
  }
  if (args.help) {
    io.stdout(HELP);
    return 0;
  }
  if (args.version) {
    io.stdout(`${version}\n`);
    return 0;
  }

  const input =
    args.file && args.file !== "-" ? await io.readFile(args.file) : await io.readStdin();
  const indent = args.compact ? undefined : 2;

  let value: unknown;
  if (args.partial) {
    const r = parsePartialJson(input);
    if (r.value === undefined) {
      io.stderr("llm-json-fix: no JSON value found yet\n");
      return 1;
    }
    value = r.value;
    if (args.repairs) io.stderr(`complete: ${r.complete}\n`);
  } else {
    try {
      const r = repairJson(input, args.maxLength ? { maxLength: args.maxLength } : {});
      value = r.value;
      if (args.repairs) {
        io.stderr(
          r.repairs.length
            ? `${r.repairs.map((x) => `repaired: ${x}`).join("\n")}\n`
            : "no repairs needed\n",
        );
      }
    } catch (err) {
      if (err instanceof JsonRepairError) {
        io.stderr(`llm-json-fix: ${err.message}\n`);
        return 1;
      }
      throw err;
    }
  }

  if (args.schema) {
    let schema: JsonSchema;
    try {
      schema = JSON.parse(await io.readFile(args.schema)) as JsonSchema;
    } catch (err) {
      io.stderr(`llm-json-fix: cannot read schema ${args.schema}: ${(err as Error).message}\n`);
      return 1;
    }
    const v = validate(value, schema);
    if (!v.ok) {
      io.stderr(`llm-json-fix: schema validation failed:\n${formatIssues(v.errors)}\n`);
      return 2;
    }
  }

  io.stdout(`${JSON.stringify(value, null, indent)}\n`);
  return 0;
}

export function nodeIO(): CliIO {
  return {
    readStdin: async () => {
      const chunks: Buffer[] = [];
      for await (const c of process.stdin) chunks.push(c as Buffer);
      return Buffer.concat(chunks).toString("utf8");
    },
    readFile: (path) => readFile(path, "utf8"),
    stdout: (t) => process.stdout.write(t),
    stderr: (t) => process.stderr.write(t),
  };
}
