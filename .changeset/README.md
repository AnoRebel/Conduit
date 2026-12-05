# Changesets

Every change that users of Conduit should know about adds a changeset: `bunx changeset`, pick the bump, and describe the change for the changelog. All packages share one version (a `fixed` group), so the largest bump among the pending changesets sets the next release for everything: the JSR packages, the Docker images and the Go client.

Pushing changesets to `main` releases them (see "Releasing" in CONTRIBUTING.md).
