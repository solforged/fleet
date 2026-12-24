# fnox

> Pure-age secrets manager with Secure Enclave (`age-se`) and 1Password (`op`) providers.
> More information: <https://fnox.jdx.dev>.

- Store a personal API key in `~/.config/fnox/config.toml` encrypted to Secure Enclave:

`fnox set {{SECRET_NAME}} --provider age-se -g`

- Run a command with secrets injected into its environment:

`fnox exec -- {{command}}`

- Verify that all active secrets resolve without printing values:

`fnox check`

- Diagnose configuration, providers, and environment:

`fnox doctor`

- Inspect local secret access audit logs (names and commands only):

`fnox audit`

- Re-encrypt secrets after adding or rotating a recipient key:

`fnox reencrypt -p {{age-se}} -g`

- Run a command behind `fnox` HTTPS header-injection proxy with sandboxed placeholders:

`fnox proxy run --sandbox -- {{command}}`

- Generate a hardware-bound macOS Secure Enclave identity on a new Mac:

`age-plugin-se keygen -o ~/.config/fnox/age-se.txt --access-control=any-biometry-or-passcode && chmod 600 ~/.config/fnox/age-se.txt`
