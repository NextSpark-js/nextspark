#!/bin/bash

# =============================================================================
# Local Package Test Setup Script
# =============================================================================
# Creates a test project using LOCAL .tgz packages for testing before npm publish.
#
# IMPORTANT: This script uses LOCAL packages exclusively, NOT npm packages.
# The CLI, core, and plugins are installed from local .tgz files. Project
# templates are bundled inside core and extracted once by the wizard.
#
# Usage:
#   ./setup.sh [OPTIONS]
#
# Options:
#   --teams <mode>      Team mode: multi-tenant, single-tenant, single-user (default: the wizard's, multi-tenant)
#   --billing <model>   Billing model: free, freemium, paid (default: the wizard's, free)
#   --template <name>   Project template to extract (default: starter)
#   --help              Show this help message
#
# Examples:
#   ./setup.sh                          # Full setup with defaults
#   ./setup.sh --teams single-user      # Single-user project
#   ./setup.sh --billing paid --template productivity
# =============================================================================

set -e

# -----------------------------------------------------------------------------
# Color definitions
# -----------------------------------------------------------------------------
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

# -----------------------------------------------------------------------------
# Path definitions
# -----------------------------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
PROJECTS_DIR="$(dirname "$REPO_ROOT")/projects"
PROJECT_NAME="test-local-packages"
PROJECT_PATH="$PROJECTS_DIR/$PROJECT_NAME"

# -----------------------------------------------------------------------------
# Default values
# -----------------------------------------------------------------------------
TEAMS=""
BILLING=""
TEMPLATE="starter"

# -----------------------------------------------------------------------------
# Functions
# -----------------------------------------------------------------------------
print_header() {
  echo ""
  echo -e "${CYAN}========================================${NC}"
  echo -e "${CYAN}  NextSpark - Local Package Test Setup${NC}"
  echo -e "${CYAN}========================================${NC}"
  echo ""
}

print_step() {
  echo -e "${BLUE}[$1]${NC} $2"
}

print_success() {
  echo -e "${GREEN}    [OK]${NC} $1"
}

print_warning() {
  echo -e "${YELLOW}    [WARN]${NC} $1"
}

print_error() {
  echo -e "${RED}    [ERROR]${NC} $1"
}

show_help() {
  head -n 21 "$0" | tail -n 19 | sed 's/^# //' | sed 's/^#//'
  exit 0
}

# -----------------------------------------------------------------------------
# Parse arguments
# -----------------------------------------------------------------------------
while [[ $# -gt 0 ]]; do
  case $1 in
    --teams)
      TEAMS="$2"
      shift 2
      ;;
    --billing)
      BILLING="$2"
      shift 2
      ;;
    --template)
      TEMPLATE="$2"
      shift 2
      ;;
    --help|-h)
      show_help
      ;;
    *)
      print_error "Unknown option: $1"
      echo "Use --help to see available options"
      exit 1
      ;;
  esac
done

# -----------------------------------------------------------------------------
# Main script
# -----------------------------------------------------------------------------
print_header

echo "Configuration:"
echo "  Repo root:      $REPO_ROOT"
echo "  Projects dir:   $PROJECTS_DIR"
echo "  Project path:   $PROJECT_PATH"
echo "  Teams:         ${TEAMS:-default}"
echo "  Billing:         ${BILLING:-default}"
echo "  Template:       $TEMPLATE"
echo ""

# Step 1: Clean existing project (always)
print_step "1" "Cleaning existing test project..."
if [ -d "$PROJECT_PATH" ]; then
  rm -rf "$PROJECT_PATH"
  print_success "Removed $PROJECT_PATH"
else
  print_success "No existing project to remove"
fi

# Step 2: Create project directory with .packages
print_step "2" "Creating project directory..."
mkdir -p "$PROJECT_PATH/.packages"
print_success "Created $PROJECT_PATH/.packages/"

# Step 3: Run pack.sh directly to project's .packages folder
print_step "3" "Building and packaging all packages..."

if [ ! -f "$REPO_ROOT/scripts/packages/pack.sh" ]; then
  print_error "pack.sh not found at $REPO_ROOT/scripts/packages/pack.sh"
  exit 1
fi

# Run pack with output directly to project's .packages folder
bash "$REPO_ROOT/scripts/packages/pack.sh" --all --clean --output "$PROJECT_PATH/.packages"
print_success "Packages created in $PROJECT_PATH/.packages/"

# Step 4: Verify packages exist
print_step "4" "Verifying package files..."

CORE_TGZ=$(ls -1 "$PROJECT_PATH/.packages"/nextsparkjs-core-*.tgz 2>/dev/null | head -1)
if [ -z "$CORE_TGZ" ]; then
  print_error "Core package .tgz not found"
  exit 1
fi
print_success "Found: $(basename "$CORE_TGZ")"

CLI_TGZ=$(ls -1 "$PROJECT_PATH/.packages"/nextsparkjs-cli-*.tgz 2>/dev/null | head -1)
if [ -z "$CLI_TGZ" ]; then
  print_error "CLI package .tgz not found"
  exit 1
fi
print_success "Found: $(basename "$CLI_TGZ")"

# Count plugins
PLUGIN_COUNT=$(ls -1 "$PROJECT_PATH/.packages"/nextsparkjs-plugin-*.tgz 2>/dev/null | wc -l | tr -d ' ')
print_success "Found: $PLUGIN_COUNT plugins"

# Step 5: Create package.json with LOCAL package references
print_step "5" "Creating package.json with local package references..."
cd "$PROJECT_PATH"

# Create package.json using node to handle all local packages
node -e "
const fs = require('fs');
const path = require('path');

// Get all .tgz files
const packagesDir = './.packages';
const tgzFiles = fs.readdirSync(packagesDir).filter(f => f.endsWith('.tgz'));

// Map package names to local file references
const packageMap = {};
tgzFiles.forEach(tgz => {
  let pkgName;
  if (tgz.startsWith('create-nextspark-app-')) {
    pkgName = 'create-nextspark-app';
  } else if (tgz.startsWith('nextsparkjs-')) {
    // nextsparkjs-core-1.0.0.tgz -> @nextsparkjs/core
    // nextsparkjs-theme-default-1.0.0.tgz -> @nextsparkjs/theme-default
    const base = tgz.replace(/-\\d+\\.\\d+\\.\\d+.*\\.tgz\$/, '');
    pkgName = '@' + base.replace('nextsparkjs-', 'nextsparkjs/');
  }
  if (pkgName) {
    packageMap[pkgName] = 'file:' + packagesDir + '/' + tgz;
  }
});

// Create package.json
const pkg = {
  name: '$PROJECT_NAME',
  version: '0.1.0',
  private: true,
  scripts: {
    dev: 'next dev',
    build: 'nextspark build',
    start: 'next start',
    lint: 'eslint .',
    test: 'echo \"No tests configured\"'
  },
  dependencies: {
    '@nextsparkjs/core': packageMap['@nextsparkjs/core'],
    '@nextsparkjs/cli': packageMap['@nextsparkjs/cli'],
    'next': '^15.1.0',
    'react': '^19.0.0',
    'react-dom': '^19.0.0'
  },
  devDependencies: {
    '@nextsparkjs/testing': packageMap['@nextsparkjs/testing'],
    'typescript': '^5.6.3',
    '@types/node': '^22.9.0',
    '@types/react': '^19.0.0'
  }
};

fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\\n');
console.log('Created package.json with local packages:');
console.log('  - @nextsparkjs/core: file:./.packages/...');
console.log('  - @nextsparkjs/cli: file:./.packages/...');
"
print_success "package.json created with local package references"

# Step 6: Install dependencies (now uses LOCAL packages)
print_step "6" "Installing dependencies with pnpm (using LOCAL packages)..."
pnpm install
print_success "Dependencies installed from local .tgz files"

# Step 7: Run the wizard using LOCAL CLI
print_step "7" "Running NextSpark wizard (using LOCAL CLI)..."
echo ""

# The CLI is now installed from local .tgz, so it has all our new flags
pnpm exec nextspark init \
  ${TEAMS:+--teams "$TEAMS"} \
  ${BILLING:+--billing "$BILLING"} \
  --name "Test Local Packages" \
  --slug "test-local" \
  --description "Testing with local .tgz packages before npm publish" \
  --theme "$TEMPLATE" \
  --yes

print_success "Wizard completed successfully"

# Step 8: Create .env file with required variables
print_step "8" "Creating .env file..."
# Use the project slug from wizard (test-local) as the theme name
cat > .env << EOF
# Environment variables for local package testing
# ==============================================

# Database (SQLite for local testing)
DATABASE_URL="file:./data.db"

# Authentication
BETTER_AUTH_SECRET="test-secret-for-local-development-only-32chars"


# App URLs
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Email provider (using console provider for local testing)
EMAIL_PROVIDER=console

# Disable email verification for testing
SKIP_EMAIL_VERIFICATION=true

# Node environment for build
NODE_ENV=development
EOF
print_success ".env file created for the root-first apps/dev project"

# Step 9: Re-install to pick up any new dependencies from wizard
print_step "9" "Re-installing dependencies after wizard..."
pnpm install --force
print_success "Dependencies updated"

# Step 10: Build the project
print_step "10" "Building the project..."
pnpm build
print_success "Project built successfully"

# -----------------------------------------------------------------------------
# Summary
# -----------------------------------------------------------------------------
echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Setup Complete!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo "Test project created at: $PROJECT_PATH"
echo ""
echo -e "${CYAN}All packages are LOCAL .tgz files:${NC}"
echo "  - @nextsparkjs/core (local)"
echo "  - @nextsparkjs/cli (local)"
echo ""
echo "Next steps:"
echo "  cd $PROJECT_PATH"
echo "  pnpm dev              # Start development server"
echo "  pnpm build            # Build for production"
echo ""
