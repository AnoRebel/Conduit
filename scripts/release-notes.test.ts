import { expect, test } from "bun:test";
import { changelogEntries } from "./release-notes.ts";

const log = `# @conduit/client

## 3.2.4

### Patch Changes

- newer

## 3.2.3

### Minor Changes

- feature

### Patch Changes

- fix one
- @conduit/shared@3.2.3

## 3.2.2

- old
`;

test("takes one version's entries, without sibling version bumps", () => {
	expect(changelogEntries(log, "3.2.3")).toBe(
		"### Minor Changes\n\n- feature\n\n### Patch Changes\n\n- fix one"
	);
	expect(changelogEntries(log, "3.2.4")).toBe("### Patch Changes\n\n- newer");
});

test("is empty for a version with nothing of its own", () => {
	expect(changelogEntries("# x\n\n## 3.2.3\n\nNo changes in this release.\n", "3.2.3")).toBe("");
	expect(
		changelogEntries("# x\n\n## 3.2.3\n\n### Patch Changes\n\n- @conduit/shared@3.2.3\n", "3.2.3")
	).toBe("");
	const bumped =
		"# x\n\n## 3.2.3\n\n### Patch Changes\n\n- Updated dependencies\n  - @conduit/server@3.2.3\n";
	expect(changelogEntries(bumped, "3.2.3")).toBe("");
	expect(changelogEntries(bumped.replace("- Updated", "- a fix\n- Updated"), "3.2.3")).toBe(
		"### Patch Changes\n\n- a fix"
	);
	expect(changelogEntries(log, "9.9.9")).toBe("");
});
