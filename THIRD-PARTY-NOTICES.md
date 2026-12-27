# Third-party notices

Mailox itself is licensed under the Apache License, Version 2.0
(see [LICENSE](LICENSE)). It depends on third-party open-source
components that remain under their own licenses:

- **Rust crates** (Axum, Tokio, sqlx, rustls, and the rest of
  `Cargo.lock`): mostly MIT and/or Apache-2.0, plus BSD/ISC/Zlib/MPL
  and similar permissive licenses. The exact per-crate license texts
  ship with each crate; `deny.toml` records the allowed set and
  `cargo deny check licenses` verifies it.
- **Web panel dependencies** (`web/package.json`: React, Vite,
  Tailwind CSS, lucide-react, …): MIT/ISC-style licenses, texts in
  each package under `node_modules`.
- **Inter and JetBrains Mono fonts**: loaded at runtime from Google
  Fonts, not bundled or redistributed in this repository. Inter is
  licensed under the SIL Open Font License 1.1
  (<https://openfontlicense.org>); JetBrains Mono under the SIL Open
  Font License 1.1 as well. If you self-host the font files, include
  their OFL license text alongside them.

No other third-party code or assets are vendored in this repository.
