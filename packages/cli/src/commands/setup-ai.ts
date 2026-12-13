import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import chalk from '../utils/colors.js';
import ora from 'ora';
import { printExperimentalNotice } from '../utils/experimental.js';
import { getAIWorkflowDir } from '../utils/paths.js';

interface SetupAIOptions {
  editor?: string;
}

const VALID_EDITORS = ['claude', 'all']; // all: the editors available today, which is claude
const PLANNED_EDITORS = ['cursor', 'antigravity'];

export async function setupAICommand(options: SetupAIOptions): Promise<void> {
  const editor = options.editor || 'claude';

  if (PLANNED_EDITORS.includes(editor)) {
    console.log(chalk.red(`  Editor "${editor}" is not supported yet. Only claude is available.`));
    console.log(chalk.gray('  Run: nextspark setup:ai --editor claude'));
    process.exit(1);
  }

  if (!VALID_EDITORS.includes(editor)) {
    console.log(chalk.red(`  Unknown editor: ${editor}`));
    console.log(chalk.gray(`  Available: ${VALID_EDITORS.join(', ')}`));
    process.exit(1);
  }

  console.log('');
  console.log(chalk.cyan('  AI Workflow Setup'));
  printExperimentalNotice('setup:ai');
  console.log(chalk.gray('  ' + '-'.repeat(40)));
  console.log('');

  // 1. Find ai-workflow package
  const pkgPath = getAIWorkflowDir();

  if (!pkgPath) {
    console.log(chalk.red('  @nextsparkjs/ai-workflow package not found.'));
    console.log('');
    console.log(chalk.gray('  Install it first:'));
    console.log(chalk.cyan('    pnpm add -D -w @nextsparkjs/ai-workflow'));
    console.log('');
    process.exit(1);
  }

  // 2. Verify setup script exists
  const setupScript = join(pkgPath, 'scripts', 'setup.mjs');
  if (!existsSync(setupScript)) {
    console.log(chalk.red('  Setup script not found in ai-workflow package.'));
    console.log(chalk.gray(`  Expected: ${setupScript}`));
    process.exit(1);
  }

  // 3. Run setup script
  const spinner = ora({
    text: `Setting up AI workflow for ${editor}...`,
    prefixText: '  ',
  }).start();

  try {
    spinner.stop();
    execSync(`node "${setupScript}" ${editor}`, {
      cwd: process.cwd(),
      stdio: 'inherit',
    });
  } catch (error) {
    console.log('');
    console.log(chalk.red('  AI workflow setup failed.'));
    if (error instanceof Error) {
      console.log(chalk.gray(`  ${error.message}`));
    }
    process.exit(1);
  }
}
