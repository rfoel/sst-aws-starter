/// <reference path="./.sst/platform/config.d.ts" />

// A small serverless app on AWS that costs cents a month when nobody's using it:
//
//   React site      → S3 + CloudFront          (StaticSite)
//   HTTP API        → API Gateway + Lambda     (ApiGatewayV2, code in api/)
//   Database        → one DynamoDB table, on-demand
//   Email           → Amazon SES (login codes)
//   Deploys         → GitHub Actions, no AWS keys stored (OIDC role below)
//
// Everything is pay-per-use. There's no server running, so idle costs nothing. The limits below
// (API throttling, Lambda concurrency, DynamoDB throughput) cap the bill if someone hammers the API.

// ---- Edit these ----

/** Your domain, with a Route 53 hosted zone in this account ($0.50/month). Empty = AWS URLs and no
 * email (the login code goes to the Lambda logs). */
const DOMAIN = '';
/** Region for everything except CloudFront, which is global. */
const REGION = 'us-east-1';
/** "owner/repo" on GitHub. Creates the role that .github/workflows/deploy.yml deploys with. */
const GITHUB_REPO = '';
/** Your email gets a warning when the month's bill is forecast to pass BUDGET_USD. */
const BUDGET_EMAIL = '';
const BUDGET_USD = 10;

export default $config({
  app(input) {
    return {
      name: 'starter',
      // dev stages are deleted with `sst remove`; production keeps its data even if you remove the app
      removal: input?.stage === 'production' ? 'retain' : 'remove',
      protect: input?.stage === 'production',
      home: 'aws',
      providers: { aws: { region: REGION } },
    };
  },
  async run() {
    const isProd = $app.stage === 'production';
    const domain = isProd ? DOMAIN : '';

    // One table for everything (single-table design). Keys are documented in api/db.ts.
    const table = new sst.aws.Dynamo('Table', {
      fields: { pk: 'string', sk: 'string' },
      primaryIndex: { hashKey: 'pk', rangeKey: 'sk' },
      // items with an `expiresAt` (unix seconds) are deleted for free: login codes, sessions
      ttl: 'expiresAt',
      transform: {
        table: (args) => {
          // On-demand capacity with a ceiling: past this, requests fail instead of billing you
          args.onDemandThroughput = { maxReadRequestUnits: 500, maxWriteRequestUnits: 100 };
        },
      },
    });

    // Verifies the domain in SES (DKIM records go into Route 53 automatically). New accounts start in the
    // SES sandbox: request production access in the console before emailing strangers.
    const email = domain ? new sst.aws.Email('Email', { sender: domain }) : undefined;

    const api = new sst.aws.ApiGatewayV2('Api', {
      domain: domain ? `api.${domain}` : undefined,
      transform: {
        // Requests per second for all clients together (not per IP). Past this, API Gateway answers 429.
        stage: (args) => {
          args.defaultRouteSettings = { throttlingRateLimit: 50, throttlingBurstLimit: 100 };
        },
      },
    });
    api.route('$default', {
      handler: 'api/index.handler',
      runtime: 'nodejs22.x',
      architecture: 'arm64',
      memory: '512 MB',
      timeout: '10 seconds',
      // At most this many running at once: another ceiling on the bill
      concurrency: { reserved: 20 },
      link: email ? [table, email] : [table],
      environment: domain ? { MAIL_FROM: `Starter <noreply@${domain}>` } : {},
    });

    const site = new sst.aws.StaticSite('Web', {
      build: { command: 'pnpm build', output: 'dist' },
      domain: domain ? { name: domain, redirects: [`www.${domain}`] } : undefined,
      environment: { VITE_API_URL: api.url },
    });

    // Role that GitHub Actions assumes to deploy (OIDC: no access keys in GitHub). Only jobs in the
    // "production" environment of GITHUB_REPO can use it. Needs the GitHub OIDC provider in the account,
    // see the README.
    let deployRole: aws.iam.Role | undefined;
    if (isProd && GITHUB_REPO) {
      const github = aws.iam.getOpenIdConnectProviderOutput({ url: 'https://token.actions.githubusercontent.com' });
      deployRole = new aws.iam.Role('DeployRole', {
        assumeRolePolicy: github.arn.apply((arn) =>
          JSON.stringify({
            Version: '2012-10-17',
            Statement: [
              {
                Effect: 'Allow',
                Principal: { Federated: arn },
                Action: 'sts:AssumeRoleWithWebIdentity',
                Condition: {
                  StringEquals: {
                    'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
                    'token.actions.githubusercontent.com:sub': `repo:${GITHUB_REPO}:environment:production`,
                  },
                },
              },
            ],
          }),
        ),
      });
      // Broad on purpose (SST touches many services). Tighten it if this account holds anything important.
      new aws.iam.RolePolicyAttachment('DeployAdmin', { role: deployRole.name, policyArn: 'arn:aws:iam::aws:policy/AdministratorAccess' });
    }

    // Monthly budget for the whole account (the first two budgets are free). Emails when the forecast
    // passes the limit, and again when the actual spend does.
    if (isProd && BUDGET_EMAIL) {
      new aws.budgets.Budget('Budget', {
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        limitAmount: String(BUDGET_USD),
        limitUnit: 'USD',
        notifications: (['FORECASTED', 'ACTUAL'] as const).map((notificationType) => ({
          notificationType,
          comparisonOperator: 'GREATER_THAN',
          threshold: 100,
          thresholdType: 'PERCENTAGE',
          subscriberEmailAddresses: [BUDGET_EMAIL],
        })),
      });
    }

    return { site: site.url, api: api.url, deployRole: deployRole?.arn };
  },
});
