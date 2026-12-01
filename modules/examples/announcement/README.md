# Announcement

A simple reusable notice authored with the public SDK.

Created with @evolving/sdk defineModule; no core changes. Manifest schemaVersion 1.

## Configuration

See manifest.json configurationSchema and defaultConfiguration. Project configuration and declarative overrides stay local.

## Lifecycle

Register using pnpm module:register modules/examples/announcement. Validate the returned checksum. Publishing requires explicit human approval. Install via the registry or MCP. Local JSON view overrides affect only the selected installation.

## Tests

Tests in tests/validation.json are declarative input validation cases. They run without executing module JavaScript.
