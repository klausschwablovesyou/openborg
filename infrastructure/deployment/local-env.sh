# Only the CLI sources this file.
initialize_local_env() (
  if [[ -e .env || -L .env ]]; then return; fi
  umask 077
  local config owner runtime_owner runtime_run vault postgres
  config=$(mktemp .openborg-env.XXXXXX)
  trap 'rm -f -- "$config"' EXIT
  owner=$(openssl rand -hex 18)
  runtime_owner=$(openssl rand -hex 32)
  runtime_run=$(openssl rand -hex 32)
  vault=$(openssl rand -hex 32)
  postgres=$(openssl rand -hex 24)
  {
    printf 'OPENBORG_PASSWORD=%s\n' "$owner"
    printf 'RUNTIME_OWNER_TOKEN=%s\n' "$runtime_owner"
    printf 'RUNTIME_RUN_TOKEN=%s\n' "$runtime_run"
    printf 'OPENBORG_VAULT_KEY=%s\n' "$vault"
    printf 'POSTGRES_PASSWORD=%s\n' "$postgres"
    printf 'ANTHROPIC_API_KEY=\nOPENAI_API_KEY=\nXAI_API_KEY=\nGEMINI_API_KEY=\nOPENROUTER_API_KEY=\n'
  } > "$config"
  if ! ln "$config" .env; then
    [[ -f .env ]] || return 1
  fi
)
