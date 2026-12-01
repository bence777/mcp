# Contact Manager

Internal contact management with isolated records, search and status management.

Created with @evolving/sdk defineModule; no core changes. Manifest schemaVersion 1.

## Configuration

See manifest.json configurationSchema and defaultConfiguration. Project configuration and declarative overrides stay local.

## Lifecycle

Register using pnpm module:register modules/examples/contact-manager. Validate the returned checksum. Publishing requires explicit human approval. Install via the registry or MCP. Local JSON view overrides affect only the selected installation.

## Tests

Tests in tests/validation.json are declarative input validation cases. They run without executing module JavaScript.

## Data

The contacts collection is scoped by project and module. Only authenticated administration operations are allowed. The dynamic inbox supports search, status filtering, edits and deletion. Uninstall retains records for subsequent reinstall; no SQL is run.
