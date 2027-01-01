import { Command } from "commander";
import { readFile } from "node:fs/promises";
import { initDevice, openDevice } from "./host-device.ts";
import { runHostConnector } from "./host-connector.ts";
import { loadLocalRuntimes } from "./local-runtimes.ts";

export async function hostConnectorCli(args: string[]) {
  const program = new Command().name("minu-crew-hosted connect");
  program.command("init").requiredOption("--data-dir <path>").requiredOption("--origin <url>")
    .requiredOption("--cwd <path>").requiredOption("--adapter <name>").requiredOption("--label <name>")
    .action(async options => {
      const request = await initDevice(options.dataDir, options.origin, options.cwd, options.adapter, options.label);
      process.stdout.write(JSON.stringify(request) + "\n");
    });
  program.command("prove").requiredOption("--data-dir <path>").requiredOption("--challenge <file>")
    .action(async options => {
      const device = await openDevice(options.dataDir);
      const request = await device.prove(JSON.parse(await readFile(options.challenge, "utf8")));
      process.stdout.write(JSON.stringify(request) + "\n");
    });
  program.command("policy").requiredOption("--data-dir <path>")
    .action(async options => {
      const device = await openDevice(options.dataDir);
      process.stdout.write(JSON.stringify(device.policy()) + "\n");
    });
  program.command("run").requiredOption("--data-dir <path>").requiredOption("--assignment <file>")
    .option("--allow-full-access", "allow this approved assignment to use the service user's file and command access")
    .action(async options => {
      if (!options.allowFullAccess) throw new Error();
      const device = await openDevice(options.dataDir);
      const assignment = JSON.parse(await readFile(options.assignment, "utf8"));
      const runtime = (await loadLocalRuntimes())[device.adapter];
      const stop = new AbortController();
      const abort = () => stop.abort();
      process.once("SIGINT", abort); process.once("SIGTERM", abort);
      try {
        await runHostConnector(device, assignment, runtime, { signal: stop.signal,
          onState: state => process.stderr.write("Crew connector " + state + "\n") });
      } finally { process.off("SIGINT", abort); process.off("SIGTERM", abort); }
    });
  try { await program.parseAsync(args, { from: "user" }); }
  catch {
    process.stderr.write("Crew connector unavailable. Check the private directory, device approval, local Runtime and explicit --allow-full-access for run.\n");
    process.exitCode = 1;
  }
}
