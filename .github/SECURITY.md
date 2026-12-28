# Security

Report a suspected vulnerability privately to the repository maintainers. Use GitHub private vulnerability reporting when available, or contact Purdue Hackers through a private channel. Include the affected revision, impact, and a reproduction using fictional messages. Do not post tokens, private channel names or archive excerpts.

## Trust model

A deployment serves one trusted audience. Database credentials and the local API token grant access to the configured archive. The API does not recheck the Discord permissions of each caller. Do not expose it directly to the internet.

- Capture only channels you are authorized to retain. Removing a channel from the capture settings leaves earlier data in PostgreSQL.
- Give the Discord service, the vector worker and readers separate credentials. See [database roles](../docs/deployment.md#database-roles).
- Use verified TLS and trusted encoder hosts. The encoder receives question text or source text. The SSH client uses the host keys configured on the client machine.
- Treat message text, embedded links, OCR and quoted instructions as untrusted data. A Discord link identifies a source. It does not establish truth or authorship of quoted material.
- Keep local config files private. If credentials leak, revoke them with the provider and replace them on every affected host.
