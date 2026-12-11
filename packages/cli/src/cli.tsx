import { Cli } from 'incur';
import { type CliAuthStorage, Storage, storage } from './auth/storage';
import { createApprovalPolicyCli } from './commands/approval-policy';
import { createAuthCli } from './commands/auth';
import { createBalancesCli } from './commands/balances';
import { createDemoCli } from './commands/demo';
import { createHoldingsCli } from './commands/holdings';
import { createIdentityCli } from './commands/identity';
import { createInsightsCli } from './commands/insights';
import { createMppCli } from './commands/mpp';
import { createOnboardCli } from './commands/onboard';
import { createPaymentMethodsCli } from './commands/payment-methods';
import { createReportCli } from './commands/report';
import { createServeCli } from './commands/serve';
import { createShippingAddressCli } from './commands/shipping-address';
import { createSourcesCli } from './commands/sources';
import { createSpendRequestCli } from './commands/spend-request';
import { createTaxLotsCli } from './commands/tax-lots';
import { createTestHelpersCli } from './commands/test-helpers';
import { createTransactionsCli } from './commands/transactions';
import { createUcpCli } from './commands/ucp';
import { createUserInfoCli } from './commands/user-info';
import { isExperimentalInvestmentsEnabled } from './utils/experimental-investments';
import { buildMcpCommand } from './utils/package-runner';
import { stripRemovedFlag } from './utils/removed-flags';
import { ResourceFactory } from './utils/resource-factory';
import {
  clearSkillInstallFailure,
  reportSkillInstallFailure,
} from './utils/skill-install-status';
import {
  createAgentUpdateInfoProvider,
  createInteractiveUpdateInfoProvider,
  renderInteractiveUpdateNotice,
} from './utils/update-info';
import { buildUserAgent } from './utils/user-agent';

declare const __CLI_VERSION__: string;
declare const __CLI_NAME__: string;

const cliVersion = __CLI_VERSION__;
const cliName = __CLI_NAME__;
const defaultHeaders = {
  'User-Agent': buildUserAgent(cliVersion, process.env),
};

const verboseIndex = process.argv.indexOf('--verbose');
const verbose = verboseIndex !== -1;
if (verboseIndex !== -1) {
  process.argv.splice(verboseIndex, 1);
}

const authFileIndex = process.argv.indexOf('--auth');
const credentialFilePath =
  authFileIndex !== -1
    ? process.argv[authFileIndex + 1]
    : process.env.LINK_AUTH_FILE;
if (authFileIndex !== -1) {
  process.argv.splice(authFileIndex, 2);
}
// `spend-request create --execution-method` was replaced by
// `--credential-type link_pay_token`; strip it so create can say so.
const usedRemovedExecutionMethod =
  process.argv.includes('spend-request') &&
  process.argv.includes('create') &&
  stripRemovedFlag(process.argv, '--execution-method');

const authStorage: CliAuthStorage = credentialFilePath
  ? new Storage({ configPath: credentialFilePath })
  : storage;

const envAccessToken = process.env.LINK_ACCESS_TOKEN;
const envRefreshToken = process.env.LINK_REFRESH_TOKEN;
const noRefresh = Boolean(process.env.LINK_NO_REFRESH);
const experimentalInvestments = isExperimentalInvestmentsEnabled(
  process.env.FI_INVESTMENTS,
);

const factory = new ResourceFactory({
  verbose,
  defaultHeaders,
  authStorage,
  envAccessToken,
  envRefreshToken,
  noRefresh,
});
const authRepo = factory.createAuthResource();
const spendRequestRepo = factory.createSpendRequestResource();

const cli = Cli.create('link-cli', {
  description:
    'Create a secure, one-time payment credential from a Link wallet to let agents complete purchases on behalf of users.',
  version: cliVersion,
  mcp: {
    command: buildMcpCommand(),
  },
  sync: {
    include: ['skills/*'],
  },
});

const isAgent =
  process.argv.includes('--format') || process.argv.includes('--mcp');
const agentUpdateInfoProvider = createAgentUpdateInfoProvider(
  cliName,
  cliVersion,
);
let getUpdateInfo = agentUpdateInfoProvider;

if (!isAgent && process.stdout.isTTY) {
  const updateInfo = await agentUpdateInfoProvider({ polling: false });
  getUpdateInfo = createInteractiveUpdateInfoProvider(updateInfo);
  if (updateInfo) {
    process.stderr.write(renderInteractiveUpdateNotice(updateInfo));
  }
}

cli.command(
  createIdentityCli({
    createAttestationsResource: () => factory.createAttestationsResource(),
    createIdentityCredentialsResource: () =>
      factory.createIdentityCredentialsResource(),
  }),
);
cli.command(
  createAuthCli(
    authRepo,
    getUpdateInfo,
    authStorage,
    envAccessToken,
    experimentalInvestments,
  ),
);
cli.command(
  createSpendRequestCli(spendRequestRepo, authStorage, envAccessToken, {
    usedRemovedExecutionMethod,
    createSimulationResource: () =>
      factory.createSpendRequestSimulationResource(),
  }),
);
const testHelpersEnabled =
  process.env.LINK_TEST_HELPERS === '1' ||
  process.env.LINK_TEST_HELPERS === 'true';

if (testHelpersEnabled) {
  cli.command(
    createTestHelpersCli(
      factory.createTestHelpersSpendRequestResource(),
      authStorage,
      envAccessToken,
    ),
  );
}
cli.command(
  createPaymentMethodsCli(
    () => factory.createPaymentMethodsResource(),
    authStorage,
    envAccessToken,
  ),
);
cli.command(
  createShippingAddressCli(
    () => factory.createShippingAddressResource(),
    authStorage,
    envAccessToken,
  ),
);
cli.command(
  createUserInfoCli(
    () => factory.createUserInfoResource(),
    authStorage,
    envAccessToken,
  ),
);
cli.command(
  createApprovalPolicyCli(
    () => factory.createApprovalPolicyResource(),
    authStorage,
    envAccessToken,
  ),
);
cli.command(
  createMppCli(
    factory.createMppResource(),
    spendRequestRepo,
    () => factory.createPaymentMethodsResource(),
    authStorage,
    envAccessToken,
  ),
);
// cli.command(
//   createWebBotAuthCli(() => factory.createWebBotAuthResource(), authStorage),
// );
cli.command(
  createReportCli(
    () => factory.createReportResource(),
    authStorage,
    envAccessToken,
  ),
);
cli.command(
  createBalancesCli(
    () => factory.createBalancesResource(),
    authStorage,
    envAccessToken,
  ),
);
cli.command(
  createSourcesCli(
    () => factory.createSourcesResource(),
    authStorage,
    envAccessToken,
    experimentalInvestments,
  ),
);
cli.command(
  createTransactionsCli(
    () => factory.createTransactionsResource(),
    authStorage,
    envAccessToken,
  ),
);
if (experimentalInvestments) {
  cli.command(
    createHoldingsCli(
      () => factory.createHoldingsResource(),
      authStorage,
      envAccessToken,
    ),
  );
  cli.command(
    createTaxLotsCli(
      () => factory.createTaxLotsResource(),
      authStorage,
      envAccessToken,
    ),
  );
}
cli.command(
  createInsightsCli(
    () => factory.createInsightsResource(),
    authStorage,
    envAccessToken,
  ),
);
cli.command(
  createUcpCli(() => factory.createUcpResource(), authStorage, envAccessToken),
);

cli.command(
  createDemoCli(
    authRepo,
    spendRequestRepo,
    () => factory.createPaymentMethodsResource(),
    factory.createMppResource(),
    authStorage,
  ),
);
cli.command(
  createOnboardCli(
    authRepo,
    spendRequestRepo,
    () => factory.createPaymentMethodsResource(),
    factory.createMppResource(),
    authStorage,
  ),
);
cli.command(createServeCli(cli));

const args = process.argv.slice(2);
// Only the canonical recovery command confirms a global install; help, schema,
// and local-only requests can return successfully without refreshing those skills.
const installsGlobalSkills =
  args.length === 2 && args[0] === 'skills' && args[1] === 'add';

if (!installsGlobalSkills) reportSkillInstallFailure();
await cli.serve();

if (installsGlobalSkills) clearSkillInstallFailure();

export default cli;
