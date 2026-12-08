#!/usr/bin/env bash
set -euo pipefail

is_private_path() {
  case "$1" in
    ../*|*/../*|*/..) return 0 ;;
    .env.example|.claude/skills/*) return 1 ;;
    src/content|src/content/*|media|media/*|public/images|public/images/*|public/videos|public/videos/*|sitemap|sitemap/*|ops|ops/*|uploads|uploads/*|scripts/vps-agent.py|scripts/test/vps-agent.test.py|scripts/build-view.mjs|.github/workflows/content-deploy.yml|.content.git|.content.git/*|.claude|.claude/*|.codex|.codex/*|.env|.env.*|.dev.vars) return 0 ;;
    *) return 1 ;;
  esac
}

if [ "${1:-}" = "--check-private-paths" ]; then
  shift
  found=""
  if [ "${1:-}" = "-z" ]; then
    while IFS= read -r -d '' path; do
      if is_private_path "$path"; then found+="$path"$'\n'; fi
    done
  else
    for path in "$@"; do
      if is_private_path "$path"; then found+="$path"$'\n'; fi
    done
  fi
  if [ -n "$found" ]; then
    echo "Refusing: private paths found:" >&2
    printf '%s' "$found" | sed 's/^/  /' >&2
    exit 1
  fi
  exit 0
fi

if [ "${1:-}" = "--schema-migration" ]; then
  echo "Refusing: schema migrations use coordinated engine and private-content commits; this helper cannot stage content." >&2
  exit 1
fi

message="${1:-}"
if [ -z "$message" ]; then
  echo "usage: bun run commit:engine \"commit message\" path [path ...]" >&2
  exit 1
fi
shift
paths=("$@")

if [ ${#paths[@]} -eq 0 ]; then
  echo "usage: bun run commit:engine \"message\" path [path ...]" >&2
  echo "Explicit paths are required; the helper never sweeps the worktree." >&2
  exit 1
fi

cd "$(git rev-parse --show-toplevel)"

branch="$(git symbolic-ref --short -q HEAD || true)"
if [ "$branch" = "main" ]; then
  echo "Refusing: commit to a dedicated task branch, not 'main'." >&2
  exit 1
fi
if echo "$branch" | grep -Eq '^(claude|codex|cursor|gemini)/'; then
  echo "Refusing: branch '$branch' uses a tool prefix. Rename to <type>/<purpose>." >&2
  exit 1
fi

if ! git diff --cached --quiet; then
  echo "Refusing: the index already contains staged changes. Commit only the explicit paths from this session." >&2
  git diff --cached --name-only | sed 's/^/  staged: /' >&2
  exit 1
fi

for path in "${paths[@]}"; do
  case "$path" in
    -*) echo "Refusing: path '$path' begins with '-'; use a path beginning with './' instead." >&2; exit 1 ;;
  esac
  if is_private_path "$path"; then
    echo "Refusing: '$path' is private content or operations material." >&2
    echo "Use the private content repository for content and schema migrations." >&2
    exit 1
  fi
done

git add -- "${paths[@]}"

staged_private=""
while IFS= read -r -d '' path; do
  if is_private_path "$path"; then staged_private+="$path"$'\n'; fi
done < <(git diff --cached --name-only -z)
if [ -n "$staged_private" ]; then
  echo "Refusing: private paths entered the staged diff:" >&2
  printf '%s\n' "$staged_private" | sed 's/^/  /' >&2
  exit 1
fi

if git diff --cached --quiet; then
  echo "No engine changes to commit." >&2
  exit 1
fi

if [ -x ./node_modules/.bin/oxlint ]; then
  lint_files=()
  while IFS= read -r -d '' path; do
    case "$path" in
      *.js|*.mjs|*.ts|*.tsx)
        if [ -f "$path" ]; then lint_files+=("$path"); fi
        ;;
    esac
  done < <(git diff --cached --name-only --diff-filter=ACMR -z)
  if [ ${#lint_files[@]} -gt 0 ]; then
    ./node_modules/.bin/oxlint --deny-warnings "${lint_files[@]}"
  fi
fi

staged="$(git diff --cached --name-only)"
echo "Staged (engine):"
printf '%s\n' "$staged" | sed 's/^/  /'

echo
git commit -m "$message"
