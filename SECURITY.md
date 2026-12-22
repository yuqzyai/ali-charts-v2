# Security

Ali Charts reads **public market data only**. It needs no exchange account, no API key and no wallet, and it never places orders.

- No secrets are stored in this repository. Optional settings live in a local `.env` (git-ignored); `.env.example` lists the names only.
- The relay in `tools/ali/server.mjs` forwards requests only to an allow-list of exchange hosts and binds to `127.0.0.1` by default.
  Expose it beyond your machine only behind something you control (for example a private VPN).
- This repository was published with a fresh history and scanned with gitleaks and trufflehog before release.

If you find a security problem, please open a GitHub issue without exploit details and ask for a private contact, or use GitHub's
private vulnerability reporting if it is enabled on this repository.
