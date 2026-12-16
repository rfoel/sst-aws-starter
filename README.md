# sst-aws-starter

A full-stack app on AWS that costs cents a month while nobody's using it. This is the setup I use for all my side projects, cut down to a notes app with email login:

| Piece    | AWS service                | Idle cost   |
| -------- | -------------------------- | ----------- |
| React site | S3 + CloudFront          | ~$0         |
| API      | API Gateway (HTTP) + Lambda | $0         |
| Database | DynamoDB, on-demand        | $0          |
| Email    | SES (login codes)          | $0, then $0.10 per 1,000 |
| Domain   | Route 53 hosted zone       | $0.50/month |
| Deploys  | GitHub Actions + OIDC      | $0          |

Nothing runs between requests, so you pay per request, and at side-project traffic that's cents. All my side projects together cost about $6 in November, not counting domain registrations. I posted the full bill: [English on dev.to](https://dev.to/rfoel/all-my-side-projects-run-on-aws-for-6-a-month-heres-the-bill-465n), [Portuguese on my blog](https://rfoel.dev/blog/aws-quase-de-graca/).

Everything is defined in code with [SST](https://sst.dev) (in [`sst.config.ts`](sst.config.ts)), so one command creates it and another deletes it.

## What's in it

```
sst.config.ts      all the infrastructure, with comments
api/index.ts       the API (Hono on one Lambda): email login codes, sessions, notes
api/db.ts          DynamoDB helpers and the key layout (single table)
api/email.ts       sends the login code through SES
src/               React + Vite site
.github/workflows/ deploy on every push to main
```

It comes with ceilings, so a bot hammering your API gets errors instead of a bill:

- **API Gateway throttling:** 50 requests/second for all clients together, with bursts up to 100. Past that, clients get a 429.
- **Lambda reserved concurrency:** at most 20 copies running at once.
- **DynamoDB maximum throughput:** 500 reads and 100 writes per second.
- **AWS Budget:** an email when the month's bill is forecast to pass $10 (set `BUDGET_EMAIL`).

Raise them when real traffic gets close. They cost nothing.

## Run it

You need Node 24, pnpm and AWS credentials on your machine (`aws configure`).

```sh
pnpm install
pnpm sst dev
```

`sst dev` deploys a personal copy (a "stage" named after you) and runs the Lambda locally, so code changes show up immediately. It also starts Vite with the API URL already set. Without a domain no email is sent: the login code shows up in the `sst dev` terminal.

`pnpm sst remove` deletes the stage when you're done.

## Deploy to production

1. Edit the constants at the top of `sst.config.ts`:
   - `DOMAIN`: a domain with a hosted zone in Route 53. Leave it empty to use the AWS URLs.
   - `REGION`: the AWS region.
   - `GITHUB_REPO`: `owner/repo`.
   - `BUDGET_EMAIL`: where the budget alerts go.

   If you change `REGION`, change it in `.github/workflows/deploy.yml` too.
2. If the account doesn't have GitHub's OIDC provider yet, create it once:
   ```sh
   aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com
   ```
3. Deploy once from your machine:
   ```sh
   pnpm sst deploy --stage production
   ```
   It prints `deployRole`, the role's ARN.
4. In the GitHub repo, go to **Settings → Environments** and create `production`. Add a variable `AWS_DEPLOY_ROLE` with that ARN.

From then on, every push to `main` deploys, and no AWS keys are stored in GitHub.

**About email:** new AWS accounts start in the SES sandbox, where you can only send to addresses you've verified. Request production access in the SES console before real users try to log in.

## When this isn't the right setup

- You need a relational database. Aurora Serverless and RDS don't have the same idle price, so use Postgres somewhere else.
- You need a process that stays on: long jobs, a game server, heavy WebSockets.
- Your traffic is steady and high. At that point a server can be cheaper than paying per request.

## License

MIT
