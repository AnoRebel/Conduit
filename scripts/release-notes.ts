/**
 * Writes the GitHub release notes for a version from the packages' changelogs
 * (written by `changeset version`), followed by the install instructions.
 *
 * Usage: bun run scripts/release-notes.ts 3.2.3 > RELEASE_NOTES.md
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const PACKAGES = ["client", "server", "admin", "admin-ui", "shared"];

/** The entries of one version's changelog section, without the version bumps of sibling packages. */
export function changelogEntries(changelog: string, version: string): string {
	const lines = changelog.split("\n");
	const start = lines.indexOf(`## ${version}`);
	if (start === -1) return "";
	const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
	const section = lines.slice(start + 1, end === -1 ? undefined : end);
	// Every package lists the others' bumps ("- Updated dependencies", then "  - @conduit/shared@3.2.3"):
	// noise in one shared release
	const kept = section.filter(
		line => line !== "- Updated dependencies" && !/^\s*- @conduit\/[\w-]+@\S+$/.test(line)
	);
	if (!kept.some(line => line.startsWith("- "))) return "";
	// Drop a heading whose entries were all bumps
	return kept
		.filter(
			(line, i) =>
				!line.startsWith("### ") ||
				kept
					.slice(i + 1)
					.find(l => l.trim())
					?.startsWith("- ")
		)
		.join("\n")
		.trim();
}

function notes(version: string): string {
	const sections = PACKAGES.flatMap(pkg => {
		const file = join(ROOT, "packages", pkg, "CHANGELOG.md");
		const entries = existsSync(file) ? changelogEntries(readFileSync(file, "utf8"), version) : "";
		return entries ? [`## @conduit/${pkg}\n\n${entries.replaceAll(/^### /gm, "#### ")}`] : [];
	});
	const image = (name: string) => `docker pull ghcr.io/anorebel/conduit/${name}:${version}`;
	return `${sections.join("\n\n") || "No user-facing changes."}

## Installation

### JSR

\`\`\`bash
bunx jsr add @conduit/client@${version}
bunx jsr add @conduit/server@${version}
# or
npx jsr add @conduit/client@${version}
deno add jsr:@conduit/client@${version}
\`\`\`

### Go

\`\`\`bash
go get github.com/AnoRebel/Conduit/packages/go-client@v${version}
\`\`\`

### Docker

\`\`\`bash
${["server", "server-admin", "admin-ui", "all-in-one"].map(image).join("\n")}
\`\`\`
`;
}

if (import.meta.main) {
	const version = process.argv[2];
	if (!version) {
		console.error("Usage: bun run scripts/release-notes.ts <version>");
		process.exit(1);
	}
	process.stdout.write(notes(version));
}
