import { join } from "node:path";
import { fileHost, gate } from "../../src/cli/gate";

const [command, ...args] = process.argv.slice(2);
if (command === "gate") {
	// Report ownership depends on the real scope, independent of the host's workload.
	const host = { ...fileHost(join(process.cwd(), ".git", "test-admissions")), load: () => 0, memory: () => Infinity };
	process.exitCode = await gate(args, { host });
} else {
	// The scope re-executes this entry point to start the real report lock keeper.
	await import("../../src/cli/bin");
}
