// The bundled executable: run the CLI against the process.

import { REPORT_KEEPER } from "./report-locks";
import { keepReportLocks } from "./supervise";
import { detect } from "./theme";

// A reader that stops early, as in `quest unblocked | head -1`, closes the pipe.
// The output is unwanted, so stop writing and keep the command's exit status;
// any other write error still crashes.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
	if (error.code !== "EPIPE") throw error;
});

const args = process.argv.slice(2);
if (process.platform === "linux" && args[0] === REPORT_KEEPER) {
	try {
		await keepReportLocks(args[1]);
	} catch (error) {
		process.stderr.write(`quest: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
} else {
	const { main } = await import("./main");
	process.exitCode = await main(args, {
		stdout: (text) => void process.stdout.write(text),
		stderr: (text) => void process.stderr.write(text),
		terminal: detect(process.stdout.isTTY, process.env),
		entry: [process.argv[1] ?? "", process.execPath],
	});
}
