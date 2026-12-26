import path from "node:path";
import { checkAsarEntries, readAsarEntries } from "./asar-inventory.mjs";

const archive = path.join("dist", "package", "linux-unpacked", "resources", "app.asar");
const problems = checkAsarEntries(readAsarEntries(archive));

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.info("Packaged application inventory verified.");
}
